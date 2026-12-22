// WhatsApp: Alex's own number through the WhatsApp service on this machine (a linked device with a
// bearer token, default http://127.0.0.1:4320). Jeff never talks to WhatsApp itself and the token never
// reaches the page. The server holds one connection to the service's event stream, keeps the chat list,
// and passes changes on through Jeff's one live stream (wa.chats, wa.chat). Pins are Jeff's own
// (data/wa-pins.json), not WhatsApp's. A send leaves only by Alex' own act: the page's composer, or his click on
// an agent's Freigabe card (outbox.ts); "seen" only when Alex opens a chat that has unread messages.
// Files go by path: only files under whatsapp.sendDirs (default ~/.hermes/cache, where /api/uploads puts what Alex
// attaches) are streamed to the service's /upload and sent from there, as a document with their own name unless
// they are a picture or a video.
import type { ServerResponse } from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { config } from "../core/config.ts";
import { route, need, HttpError } from "../core/http.ts";
import { onHello, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { kindOf, localFile, type LocalFile } from "../../services/whatsapp/src/sendfile.ts";

export type WaLast = { body: string; fromMe: boolean; type: string; author: string | null };
/** The newest unread message in a group that @-mentions Alex (the Eingang shows a group only then). */
export type WaMention = { id: string; at: number; author: string | null; body: string };
export type WaChat = { id: string; name: string; group: boolean; pinned: boolean; archived?: boolean; muted?: boolean; unread: number; markedUnread?: boolean; at: number; last: WaLast | null; mention?: WaMention | null; /** Jeff's reply draft (server/eingang/replies.ts). */ draft?: string; reply?: { key: string; state: string; error?: string } };
type State = "ready" | "starting" | "needs_link" | "disconnected" | "down" | "off";

const cfg = () => config().whatsapp;
const base = () => cfg()?.url ?? "http://127.0.0.1:4320";
const token = () => {
  const file = (cfg()?.tokenFile ?? "~/.local/share/jeff-whatsapp/token").replace(/^~(?=\/)/, homedir());
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
};
const hdr = () => ({ Authorization: `Bearer ${token()}` });

let state: State = "starting";
let me: { id: string; name: string } | null = null;
let chats: WaChat[] = [];
const pins = new JsonFile<{ pins: string[] | null }>("wa-pins.json", { pins: null });

/** The Eingang adds Jeff's reply draft to the chats that wait for an answer (server/eingang/replies.ts). */
let decorate: (c: WaChat) => WaChat = (c) => c;
export const decorateWaChats = (fn: (c: WaChat) => WaChat) => void (decorate = fn);
/** The chats as the service last reported them (no drafts added). */
export const waChatsNow = () => chats;
const view = () => ({ state, me, chats: chats.map((c) => decorate(c)), pins: pins.value.pins ?? [] });
/** A chat's draft changed: every window gets the list again. */
export const republishWa = () => state !== "off" && publish({ t: "wa.chats", ...view() });
function setState(s: State) {
  if (s === state) return;
  state = s;
  publish({ t: "wa.chats", ...view() });
}

async function call(path: string, init?: RequestInit & { ms?: number }) {
  const r = await fetch(base() + path, { ...init, headers: { ...hdr(), ...(init?.body ? { "Content-Type": "application/json" } : {}) }, signal: AbortSignal.timeout(init?.ms ?? 30_000) }).catch(() => null);
  if (!r) throw new HttpError(503, "Der WhatsApp-Dienst läuft auf diesem Rechner nicht.");
  const body = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw new HttpError(r.status, body.error ?? `WhatsApp ${r.status}`);
  return body;
}
const send = (path: string, body: unknown, ms = 60_000) => call(path, { method: "POST", body: JSON.stringify(body), ms });

/** Unread group messages that @-mention Alex. The service writes a mention as "@Name" when it knows the
 *  name (the user's WhatsApp profile name) and as "@<number>" otherwise. Cached per chat and newest message. */
const mentionCache = new Map<string, WaMention | null>();
function mentionsMe(body: string): boolean {
  const name = me?.name?.trim().toLowerCase();
  const num = me?.id?.split("@")[0];
  const low = body.toLowerCase();
  if (name && low.includes("@" + name)) return true;
  if (num && low.includes("@" + num)) return true;
  const first = name?.split(/\s+/)[0];
  return !!first && new RegExp(`@${first.replace(/[^\p{L}]/gu, "")}(?![\\p{L}])`, "iu").test(body);
}
async function mentionOf(c: WaChat): Promise<WaMention | null> {
  const key = `${c.id}:${c.at}:${c.unread}`;
  if (mentionCache.has(key)) return mentionCache.get(key)!;
  let found: WaMention | null = null;
  try {
    const d = await call(`/messages?id=${encodeURIComponent(c.id)}&limit=${Math.min(100, Math.max(c.unread, 1) + 5)}`);
    const msgs: { id: string; at: number; fromMe: boolean; body: string; author: string | null }[] = d.messages ?? [];
    // The unread ones are the newest messages after Alex's own last one.
    let i = msgs.length;
    while (i > 0 && !msgs[i - 1].fromMe && msgs.length - i < Math.max(c.unread, 1)) i--;
    for (const m of msgs.slice(i).reverse()) if (m.body && mentionsMe(m.body)) {
      found = { id: m.id, at: m.at, author: m.author, body: m.body };
      break;
    }
  } catch {
    return null;
  }
  for (const k of mentionCache.keys()) if (k.startsWith(c.id + ":")) mentionCache.delete(k);
  mentionCache.set(key, found);
  return found;
}

async function loadChats() {
  try {
    const d = await call("/chats");
    chats = d.chats ?? [];
    me = d.me ?? me;
    await Promise.all(chats.filter((c) => c.group && (c.unread > 0 || c.markedUnread) && !c.archived && !c.muted).map(async (c) => (c.mention = await mentionOf(c))));
    // First run: start from WhatsApp's own pins, after that the list is Jeff's.
    if (pins.value.pins === null) pins.update((v) => (v.pins = chats.filter((c) => c.pinned).map((c) => c.id)));
    state = "ready";
  } catch (e) {
    state = e instanceof HttpError && e.status === 503 ? "down" : state === "ready" ? "disconnected" : state;
  }
  publish({ t: "wa.chats", ...view() });
}

let reload: ReturnType<typeof setTimeout> | null = null;
const soon = (ms = 300) => {
  if (reload) clearTimeout(reload);
  reload = setTimeout(() => ((reload = null), void loadChats()), ms);
};

/** One upstream event stream; on a break it waits and tries again. */
async function follow() {
  for (;;) {
    try {
      const r = await fetch(base() + "/events", { headers: hdr() });
      if (!r.ok || !r.body) throw new Error(String(r.status));
      soon(0);
      let buf = "";
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        buf += Buffer.from(chunk).toString("utf8");
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
          if (!data) continue;
          try {
            const ev = JSON.parse(data) as { type: string; id?: string; chat?: string; state?: State; ack?: number };
            if (ev.type === "state" && ev.state) setState(ev.state);
            if (ev.type === "ack" && ev.id && typeof ev.ack === "number") onAck(ev.id, ev.ack);
            const chat = ev.type === "chat" ? ev.id : ev.type === "ack" ? ev.chat : undefined;
            if (chat) publish({ t: "wa.chat", id: chat });
            soon(ev.type === "state" ? 0 : 300);
          } catch {
            /* not JSON */
          }
        }
      }
    } catch {
      /* service away */
    }
    setState("down");
    await new Promise((ok) => setTimeout(ok, 15_000).unref());
  }
}

let started = false;
export function startWhatsApp() {
  if (started || cfg()?.enabled === false || process.env.JEFF_NO_WA) {
    if (!started) state = "off";
    return;
  }
  started = true;
  void follow();
  // The stream says when something changes; this only catches a missed event.
  setInterval(() => void loadChats(), 120_000).unref();
}
export const whatsappStatus = () => ({ state, chats: chats.length });

/** Delivery receipts (1 sent, 2 delivered, 3 read) for messages someone waits on (outbox.ts). */
let onAck: (msg: string, ack: number) => void = () => {};
export const onWaAck = (fn: typeof onAck) => void (onAck = fn);

const home = (d: string) => d.trim().replace(/^~(?=\/|$)/, homedir());
export const sendDirs = () => (cfg()?.sendDirs ?? ["~/.hermes/cache"]).map(home).filter((d) => d.startsWith("/"));

/** A file that may be sent: under sendDirs (real path), regular, not empty, at most 2 GB. */
export async function checkFile(path: string): Promise<LocalFile> {
  try {
    return await localFile(home(path), sendDirs());
  } catch (e: any) {
    throw new HttpError(typeof e?.status === "number" ? e.status : 400, String(e?.message ?? e));
  }
}

export type WaSent = { id: string; at: number; chat: string; type: string; filename: string | null; ack: number; body: string };
export type WaOutgoing = { chat: string; text: string; quoted?: string; file?: { path: string; name?: string; mimetype?: string } };

/** Sends a message (text, or a file with caption) and reads it back from the service: id, type, file name, ack. */
export async function deliver(o: WaOutgoing): Promise<WaSent> {
  let media: Record<string, unknown> | undefined;
  if (o.file) {
    const f = await checkFile(o.file.path);
    const name = (o.file.name?.trim() || f.name).replace(/[\r\n/\\]+/g, "_").slice(0, 255);
    const mimetype = o.file.mimetype && /^[\w.+-]+\/[\w.+-]+$/.test(o.file.mimetype) && o.file.mimetype !== "application/octet-stream" ? o.file.mimetype : f.mimetype;
    // Streamed to the service's /upload (any service version takes it), then sent by its token.
    const r = await fetch(base() + `/upload?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { ...hdr(), "Content-Type": "application/octet-stream", "X-Mimetype": mimetype },
      body: Readable.toWeb(createReadStream(f.path)) as any,
      duplex: "half",
      signal: AbortSignal.timeout(15 * 60_000),
    } as RequestInit).catch(() => null);
    if (!r) throw new HttpError(503, "Der WhatsApp-Dienst läuft auf diesem Rechner nicht.");
    const up = await r.json().catch(() => ({ error: r.statusText }));
    if (!r.ok || !up.file) throw new HttpError(r.status >= 400 ? r.status : 502, up.error ?? `Upload ${r.status}`);
    media = { mimetype, file: up.file, filename: name, asDocument: kindOf(mimetype) === "document" };
  }
  if (!media && !o.text.trim()) throw new HttpError(400, "Nichts zu senden: Text oder Datei fehlt.");
  const out = (await send("/send", { id: o.chat, text: o.text, quoted: o.quoted, media }, 15 * 60_000)) as { id: string; at: number };
  soon();
  // Readback: the message as the service stored it.
  let m: { id: string; type: string; filename: string | null; ack?: number; body: string } | undefined;
  try {
    const d = await call(`/messages?id=${encodeURIComponent(o.chat)}&limit=50`);
    m = (d.messages ?? []).find((x: { id: string }) => x.id === out.id);
  } catch {
    /* the send stands; the readback is best effort */
  }
  return { id: out.id, at: out.at, chat: o.chat, type: m?.type ?? (media ? "document" : "chat"), filename: m?.filename ?? (media ? String(media.filename) : null), ack: m?.ack ?? 1, body: m?.body ?? o.text };
}

/** The chat's name as the list knows it (the number otherwise). */
export const waChatName = (id: string) => chats.find((c) => c.id === id)?.name ?? "+" + id.split("@")[0];

async function pipe(path: string, res: ServerResponse) {
  const r = await fetch(base() + path, { headers: hdr(), signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!r?.ok || !r.body) {
    res.writeHead(404, { "Cache-Control": "max-age=3600" });
    return void res.end();
  }
  res.writeHead(200, { "Content-Type": r.headers.get("content-type") ?? "application/octet-stream", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
  Readable.fromWeb(r.body as any).pipe(res);
}

/** Read-only access for Jeff's agents (server/sessions/agent.ts): find chats, read one. Sending stays Alex's
 *  own act from the composer. */
export async function agentChats(q: string, limit = 20) {
  if (state !== "ready") await loadChats();
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const hit = (c: WaChat) => !needle || c.name.toLowerCase().includes(needle) || (digits.length >= 4 && c.id.includes(digits));
  return { state, chats: chats.filter((c) => !c.archived && hit(c)).slice(0, Math.min(50, limit)).map(({ id, name, group, unread, at, last }) => ({ id, name, group, unread, at, last })) };
}
export const agentMessages = (id: string, limit = 30) => call(`/messages?id=${encodeURIComponent(id)}&limit=${Math.min(200, limit)}`);

export function whatsappRoutes() {
  onHello(() => (state === "off" ? null : { t: "wa.chats", ...view() }));
  route("GET", "/api/wa/chats", async () => {
    if (state !== "ready" && state !== "off") await loadChats();
    return view();
  });
  route("POST", "/api/wa/pin", async (req) => {
    const b = await req.body();
    const id = need(b.id, "id");
    pins.update((v) => (v.pins = b.pinned === false ? (v.pins ?? []).filter((x) => x !== id) : [...new Set([...(v.pins ?? []), id])]));
    publish({ t: "wa.chats", ...view() });
    return { pins: pins.value.pins };
  });
  route("GET", "/api/wa/messages", (req) => call(`/messages?id=${encodeURIComponent(need(req.query.get("id"), "id"))}&limit=${Math.min(200, Number(req.query.get("limit") ?? 60) || 60)}`));
  route("GET", "/api/wa/search", (req) => call(`/search?q=${encodeURIComponent(req.query.get("q") ?? "")}`));
  route("GET", "/api/wa/avatar", (req, res) => pipe(`/avatar?id=${encodeURIComponent(req.query.get("id") ?? "")}`, res));
  route("GET", "/api/wa/media", (req, res) => pipe(`/media?id=${encodeURIComponent(req.query.get("id") ?? "")}`, res));
  route("POST", "/api/wa/send", async (req) => {
    const b = await req.body();
    const out = await send("/send", { id: need(b.id, "id"), text: need(b.text, "text"), quoted: typeof b.quoted === "string" ? b.quoted : undefined });
    soon();
    return out;
  });
  /** A file with an optional caption, from the composer: `path` is what /api/uploads answered (or any file under
   *  whatsapp.sendDirs), `name` the original file name. */
  route("POST", "/api/wa/send-file", async (req) => {
    const b = await req.body();
    return deliver({ chat: need(b.id, "id"), text: typeof b.text === "string" ? b.text : "", quoted: typeof b.quoted === "string" ? b.quoted : undefined, file: { path: need(b.path, "path"), name: typeof b.name === "string" ? b.name : undefined, mimetype: typeof b.mimetype === "string" ? b.mimetype : undefined } });
  });
  route("POST", "/api/wa/react", async (req) => {
    const b = await req.body();
    return send("/react", { id: need(b.id, "id"), emoji: String(b.emoji ?? "") });
  });
  route("POST", "/api/wa/seen", async (req) => {
    const b = await req.body();
    const out = await send("/seen", { id: need(b.id, "id") });
    soon(0);
    return out;
  });
}
