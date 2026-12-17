// The one live stream (GET /api/live, server-sent events). Every module publishes typed events here
// (buzz.*, mail.*, session.*, browser.*); the page holds one connection and reconnects once.
import type { ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.ts";

export type LiveEvent = { t: string; [k: string]: unknown };

const clients = new Set<ServerResponse>();
const helloFns: (() => LiveEvent | null)[] = [];

/** A module that has a "current state" line for a fresh connection (status, counts). */
export function onHello(fn: () => LiveEvent | null) {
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
  for (const c of clients) c.write(line);
}

// The web app's build (a hash of web/dist/index.html, which names the hashed bundles). Every page gets it
// in "hello"; a new build is announced as app.build, so open windows reload by themselves after a deploy.
const DIST = join(ROOT, "web", "dist");
const buildOf = () => {
  const f = join(DIST, "index.html");
  return existsSync(f) ? createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 12) : null;
};
let build = buildOf();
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

export function attachLive(res: ServerResponse) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  res.write(`data: ${JSON.stringify({ t: "hello", build })}\n\n`);
  for (const fn of helloFns) {
    const ev = fn();
    if (ev) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  }
  // A window holds one stream; keep a bound so a leaking tab can't pile them up.
  if (clients.size >= 16) {
    const oldest = clients.values().next().value;
    if (oldest) (clients.delete(oldest), oldest.end());
  }
  clients.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
  res.on("close", () => {
    clearInterval(ping);
    clients.delete(res);
  });
}

export const liveClients = () => clients.size;
