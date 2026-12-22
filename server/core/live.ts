// The one live stream (GET /api/live, server-sent events). Every module publishes typed events here
// (buzz.*, mail.*, session.*, browser.*); the page holds one connection and reconnects once.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { constants, createGzip } from "node:zlib";
import { ROOT } from "./config.ts";

export type LiveEvent = { t: string; [k: string]: unknown };

// Every client is written through `send`: gzip when it takes it (the hello alone carries the session list, ~530 KB
// as text), each event flushed at once so it arrives as it happens.
type Client = { send: (s: string) => void; end: () => void };
const clients = new Map<ServerResponse, Client>();
/** What each open window runs (its bundle, from ?a=) and who it is: GET /api/live/clients shows whether every
 *  window took the last deploy (the Mac app included), without DevTools. */
const info = new Map<ServerResponse, { ua: string; asset: string | null; since: number }>();
const helloFns: ((q: URLSearchParams) => LiveEvent | null)[] = [];

/** A module that has a "current state" line for a fresh connection (status, counts); `q` is the stream's query
 *  (the phone asks with ?lite=1 for a lighter session list). */
export function onHello(fn: (q: URLSearchParams) => LiveEvent | null) {
  helloFns.push(fn);
}

const taps = new Set<(ev: LiveEvent) => void>();
/** Hear every published event (server modules that react to others, e.g. notifications; tests). */
export function onPublish(fn: (ev: LiveEvent) => void) {
  taps.add(fn);
  return () => void taps.delete(fn);
}
export const _tapLive = onPublish;

export function publish(ev: LiveEvent) {
  taps.forEach((f) => f(ev));
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients.values()) c.send(line);
}

// The web app's build (a hash of web/dist/index.html, which names the hashed bundles). Every page gets it
// in "hello"; a new build is announced as app.build, so open windows reload by themselves after a deploy.
const DIST = join(ROOT, "web", "dist");
const buildOf = () => {
  const f = join(DIST, "index.html");
  return existsSync(f) ? createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 12) : null;
};
let build = buildOf();
/** The page's current bundle (web/dist/index.html → /assets/index-….js). */
const assetOf = () => {
  try {
    return /\/assets\/(index-[\w-]+\.js)/.exec(readFileSync(join(DIST, "index.html"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
};
export const currentBuild = () => build;
export function liveClientList() {
  const now = assetOf();
  return { build, asset: now, clients: [...info.values()].map((c) => ({ ...c, current: !!c.asset && c.asset === now })) };
}
export function watchBuild() {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    // Watch web/ (vite empties and recreates dist/, which would end a watch on dist itself).
    watch(join(ROOT, "web"), { recursive: true }, (_e, name) => {
      if (!String(name ?? "").startsWith("dist")) return;
      clearTimeout(t);
      t = setTimeout(() => {
        const b = buildOf();
        if (b && b !== build) publish({ t: "app.build", build: (build = b) });
      }, 800);
    });
  } catch {
    /* no watching: a restart still carries the new build in hello */
  }
}

export function attachLive(res: ServerResponse, req?: IncomingMessage) {
  const q = new URL(req?.url ?? "/", "http://x").searchParams;
  const a = q.get("a");
  info.set(res, { ua: String(req?.headers["user-agent"] ?? ""), asset: a && /^index-[\w-]+\.js$/.test(a) ? a : null, since: Date.now() });
  // Browsers only (EventSource sends Sec-Fetch-*): the iPhone and Mac apps read the stream with URLSession, which is
  // not promised to unpack a gzip stream event by event, so they keep plain text.
  const browser = !!req?.headers["sec-fetch-mode"];
  const gz = browser && /\bgzip\b/.test(String(req?.headers["accept-encoding"] ?? "")) ? createGzip({ level: 6, flush: constants.Z_SYNC_FLUSH }) : null;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", ...(gz ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {}) });
  if (gz) (gz.pipe(res), gz.on("error", () => res.destroy()));
  const client: Client = gz ? { send: (s) => void gz.write(s), end: () => gz.end() } : { send: (s) => void res.write(s), end: () => res.end() };
  client.send(`data: ${JSON.stringify({ t: "hello", build })}\n\n`);
  for (const fn of helloFns) {
    const ev = fn(q);
    if (ev) client.send(`data: ${JSON.stringify(ev)}\n\n`);
  }
  // A window holds one stream; keep a bound so a leaking tab can't pile them up.
  if (clients.size >= 16) {
    const [oldRes, old] = clients.entries().next().value!;
    clients.delete(oldRes);
    old.end();
  }
  clients.set(res, client);
  // A data ping (not an SSE comment), so the page can tell a silent, half-open stream (Mac asleep, tunnel
  // rebuilt) from a quiet one and reconnect: without that it never hears hello/app.build again (web/src/lib/live.ts).
  const ping = setInterval(() => client.send(`data: ${JSON.stringify({ t: "ping", build })}\n\n`), 25_000);
  res.on("close", () => {
    gz?.destroy();
    clearInterval(ping);
    clients.delete(res);
    info.delete(res);
  });
}

export const liveClients = () => clients.size;
