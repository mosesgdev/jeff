// WhatsApp: Alex's own number through the WhatsApp service on this machine (a linked device with a
// bearer token, default http://127.0.0.1:4320). Jeff never talks to WhatsApp itself and the token never
// reaches the page. The server holds one connection to the service's event stream, keeps the chat list,
// and passes changes on through Jeff's one live stream (wa.chats, wa.chat). Pins are Jeff's own
// (data/wa-pins.json), not WhatsApp's. A send leaves only from the page's composer, after its 8 s hold;
// "seen" only when Alex opens a chat that has unread messages.
import type { ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { config } from "../core/config.ts";
import { route, need, HttpError } from "../core/http.ts";
import { onHello, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";

export type WaLast = { body: string; fromMe: boolean; type: string; author: string | null };
export type WaChat = { id: string; name: string; group: boolean; pinned: boolean; archived?: boolean; muted?: boolean; unread: number; markedUnread?: boolean; at: number; last: WaLast | null };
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

const view = () => ({ state, me, chats, pins: pins.value.pins ?? [] });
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

async function loadChats() {
  try {
    const d = await call("/chats");
    chats = d.chats ?? [];
    me = d.me ?? me;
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
            const ev = JSON.parse(data) as { type: string; id?: string; chat?: string; state?: State };
            if (ev.type === "state" && ev.state) setState(ev.state);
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
    await new Promise((ok) => setTimeout(ok, 15_000));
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

async function pipe(path: string, res: ServerResponse) {
  const r = await fetch(base() + path, { headers: hdr(), signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!r?.ok || !r.body) {
    res.writeHead(404, { "Cache-Control": "max-age=3600" });
    return void res.end();
  }
  res.writeHead(200, { "Content-Type": r.headers.get("content-type") ?? "application/octet-stream", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
  Readable.fromWeb(r.body as any).pipe(res);
}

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
