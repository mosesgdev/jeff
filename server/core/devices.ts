// The tailnet door: the iPhone reaches Jeff through Tailscale Serve on mini1 (tailnet only, never Funnel).
// Serve proxies to 127.0.0.1 with the tailnet Host and the caller's identity (Tailscale-User-Login), which
// it sets itself. A request through that door needs both: an allowed login (the owner's, or one of
// server.tailnet.logins) and a paired device token
// (Authorization: Bearer, or the jeff_device cookie so plain image loads carry it too).
// Pairing: the Mac app asks for a short code (only over loopback), the phone trades it once for a token.
// Only the token's hash is stored (data/devices.json).
import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { config, dataPath } from "./config.ts";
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

/** true = the request came in through Tailscale Serve's tailnet name. */
export function viaTailnet(req: IncomingMessage): boolean {
  const t = config().server.tailnet;
  if (!t) return false;
  const local = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress ?? "");
  return local && hostname(String(req.headers.host ?? "")) === t.host.toLowerCase();
}

function token(req: IncomingMessage): string | null {
  const auth = String(req.headers.authorization ?? "");
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim() || null;
  const m = String(req.headers.cookie ?? "").match(/(?:^|;\s*)jeff_device=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

const PAIR_PATH = "/api/devices/pair";

/** The owner, or one of the further logins in the config. Whole address, case ignored; no owner = nobody. */
function allowedLogin(login: string): boolean {
  const t = config().server.tailnet;
  if (!login || !t?.owner) return false;
  const more = Array.isArray(t.logins) ? t.logins : [];
  return [t.owner, ...more].some((x) => typeof x === "string" && x.toLowerCase() === login.toLowerCase());
}

/** For a tailnet request: null = allowed, otherwise the reason. */
export function refuseTailnet(req: IncomingMessage): string | null {
  if (!allowedLogin(String(req.headers["tailscale-user-login"] ?? ""))) return "tailnet-user";
  if (req.method === "POST" && (req.url ?? "").split("?")[0] === PAIR_PATH) return null;
  const t = token(req);
  if (!t) return "device";
  const hash = sha(t);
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
