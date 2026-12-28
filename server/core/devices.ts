// The tailnet door: the iPhone reaches Jeff through Tailscale Serve on mini1 (tailnet only, never Funnel).
// Serve proxies to 127.0.0.1 with the tailnet Host and the caller's identity (Tailscale-User-Login), which
// it sets itself. A request through that door needs both: the owner's login and a paired device token
// (Authorization: Bearer, or the jeff_device cookie so plain image loads carry it too).
// Serve hands the caller's own Host header on, so "Host: localhost" proves nothing: whatever carries a proxy's
// headers is never loopback.
// Further doors (server.tailnet.doors) belong to a second tailscaled in another tailnet. Each has its own unix
// socket: whatever arrives there came through that door, whatever it claims. A userspace tailscaled also forwards
// plain TCP to 127.0.0.1:<any port>; that looks like loopback here and has to be shut in that tailnet's rules.
// Pairing: the Mac app asks for a short code (only over loopback), the phone trades it once for a token.
// Only the token's hash is stored (data/devices.json).
import { createHash, randomBytes, randomInt } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { createServer, type Socket } from "node:net";
import { isAbsolute } from "node:path";
import { config, dataPath, type Door } from "./config.ts";
import { HttpError, route } from "./http.ts";

type Device = { id: string; name: string; hash: string; createdAt: number; lastSeen?: number };
type Pending = { code: string; expires: number; tries: number };

const CODE_MS = 10 * 60_000;
const MAX_TRIES = 5;
let pending: Pending | null = null;

const file = () => dataPath("devices.json");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function load(): Device[] {
  try {
    return existsSync(file()) ? (JSON.parse(readFileSync(file(), "utf8")) as Device[]) : [];
  } catch {
    return [];
  }
}
function save(list: Device[]) {
  writeFileSync(file(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

const hostname = (h: string) => h.replace(/:\d+$/, "").toLowerCase();

/** The connections that came in through a further door's socket. */
const doorOf = new WeakMap<Socket, Door>();

/** Opens the socket of every further door; its connections go to the one HTTP server (routes, streams, WebSockets). */
export function openDoors(server: Server): ReturnType<typeof createServer>[] {
  const doors = config().server.tailnet?.doors;
  return (Array.isArray(doors) ? doors : []).flatMap((d) => {
    if (![d?.host, d?.login, d?.socket].every((x) => typeof x === "string" && x) || !isAbsolute(d.socket)) {
      console.error("[jeff] server.tailnet.doors: an entry needs host, login and socket (absolute path), skipped");
      return [];
    }
    const s = createServer((sock) => {
      doorOf.set(sock, d);
      server.emit("connection", sock);
    });
    s.on("error", (e) => console.error(`[jeff] door ${d.socket}: ${e.message}`));
    try {
      // Left over from the last run. Anything but a socket stays, and listen reports it.
      if (lstatSync(d.socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(d.socket);
      s.listen(d.socket, () => chmodSync(d.socket, 0o600));
    } catch (e) {
      console.error(`[jeff] door ${d.socket}: ${(e as Error).message}`);
    }
    return [s];
  });
}

const isLocal = (req: IncomingMessage) => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress ?? "");

/** true = the request came in through a tailnet door (or another proxy), so it is not the Mac's loopback. */
export function viaTailnet(req: IncomingMessage): boolean {
  if (doorOf.has(req.socket)) return true;
  // Serve always sets X-Forwarded-*, whatever Host the caller sent.
  if (Object.keys(req.headers).some((h) => h.startsWith("x-forwarded-") || h.startsWith("tailscale-"))) return true;
  const t = config().server.tailnet;
  return !!t && isLocal(req) && hostname(String(req.headers.host ?? "")) === t.host.toLowerCase();
}

function token(req: IncomingMessage): string | null {
  const auth = String(req.headers.authorization ?? "");
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim() || null;
  const m = String(req.headers.cookie ?? "").match(/(?:^|;\s*)jeff_device=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

const PAIR_PATH = "/api/devices/pair";

/** For a tailnet request: null = allowed, otherwise the reason. */
export function refuseTailnet(req: IncomingMessage): string | null {
  const door = doorOf.get(req.socket);
  const t = config().server.tailnet;
  if (!door && !isLocal(req)) return "host";
  // To a unix socket Serve sends "Host: localhost" and the caller's own in X-Forwarded-Host.
  const host = hostname(String(req.headers[door ? "x-forwarded-host" : "host"] ?? ""));
  const want = door?.host ?? t?.host;
  if (!want || host !== want.toLowerCase()) return "host";
  // Each door lets in exactly its own login.
  const login = (door ? door.login : t?.owner)?.toLowerCase();
  if (!login || String(req.headers["tailscale-user-login"] ?? "").toLowerCase() !== login) return "tailnet-user";
  if (req.method === "POST" && (req.url ?? "").split("?")[0] === PAIR_PATH) return null;
  const tok = token(req);
  if (!tok) return "device";
  const hash = sha(tok);
  const list = load();
  const d = list.find((x) => x.hash === hash);
  if (!d) return "device";
  // Last seen, at most once a minute.
  if (!d.lastSeen || Date.now() - d.lastSeen > 60_000) (d.lastSeen = Date.now()), save(list);
  return null;
}

/** Visible for tests. */
export function _reset() {
  pending = null;
}

export function newCode(): Pending {
  pending = { code: String(randomInt(0, 1_000_000)).padStart(6, "0"), expires: Date.now() + CODE_MS, tries: 0 };
  return pending;
}

export function pair(code: string, name: string): { id: string; token: string } {
  const p = pending;
  if (!p || Date.now() > p.expires) throw new HttpError(400, "Kein gültiger Kopplungscode. Am Mac neu erzeugen.");
  if (code.trim() !== p.code) {
    if (++p.tries >= MAX_TRIES) pending = null;
    throw new HttpError(400, "Code stimmt nicht.");
  }
  pending = null;
  const t = randomBytes(32).toString("base64url");
  const d: Device = { id: randomBytes(6).toString("hex"), name: name.slice(0, 80) || "iPhone", hash: sha(t), createdAt: Date.now() };
  save([...load(), d]);
  return { id: d.id, token: t };
}

export function registerDeviceRoutes() {
  // A code only for the Mac app (loopback), never through the tailnet door.
  route("POST", "/api/devices/code", (req) => {
    if (viaTailnet(req)) throw new HttpError(403, "only from the Mac");
    const t = config().server.tailnet;
    if (!t) throw new HttpError(409, "Kein Tailnet-Zugang konfiguriert (server.tailnet).");
    const p = newCode();
    return { code: p.code, expiresAt: p.expires, url: t.url ?? `https://${t.host}` };
  });
  route("POST", PAIR_PATH, async (req) => {
    if (!viaTailnet(req)) throw new HttpError(403, "only through the tailnet");
    const b = await req.body();
    return pair(String(b.code ?? ""), String(b.name ?? ""));
  });
  route("GET", "/api/devices", (req) => {
    if (viaTailnet(req)) throw new HttpError(403, "only from the Mac");
    return load().map(({ hash: _h, ...d }) => d);
  });
  route("DELETE", "/api/devices/:id", (req) => {
    if (viaTailnet(req)) throw new HttpError(403, "only from the Mac");
    const list = load();
    save(list.filter((d) => d.id !== req.params.id));
    return { ok: true };
  });
}
