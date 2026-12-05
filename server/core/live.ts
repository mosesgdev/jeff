// The one live stream (GET /api/live, server-sent events). Every module publishes typed events here
// (buzz.*, mail.*, session.*, browser.*); the page holds one connection and reconnects once.
import type { ServerResponse } from "node:http";

export type LiveEvent = { t: string; [k: string]: unknown };

const clients = new Set<ServerResponse>();
const helloFns: (() => LiveEvent | null)[] = [];

/** A module that has a "current state" line for a fresh connection (status, counts). */
export function onHello(fn: () => LiveEvent | null) {
  helloFns.push(fn);
}

export function publish(ev: LiveEvent) {
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(line);
}

export function attachLive(res: ServerResponse) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  res.write(`data: ${JSON.stringify({ t: "hello" })}\n\n`);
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
