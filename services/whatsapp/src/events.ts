// SSE hub behind GET /events: every connected client (in practice server/wab.ts's one upstream connection)
// gets each event as one `data: <json>` line, plus a comment ping so proxies and the app notice a dead service.
import type { ServerResponse } from "node:http";
import type { WaEvent } from "./types.ts";

export class Hub {
  clients: Set<ServerResponse> = new Set();
  ping: ReturnType<typeof setInterval>;

  constructor(pingMs = 15_000) {
    this.ping = setInterval(() => this.write(": ping\n\n"), pingMs);
    this.ping.unref();
  }

  get size(): number {
    return this.clients.size;
  }

  /** Registers a response as an event stream; `first` is sent at once (the current state). */
  add(res: ServerResponse, first?: WaEvent): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
    if (first) res.write(`data: ${JSON.stringify(first)}\n\n`);
  }

  emit(ev: WaEvent): void {
    this.write(`data: ${JSON.stringify(ev)}\n\n`);
  }

  private write(chunk: string): void {
    for (const c of this.clients) {
      try {
        c.write(chunk);
      } catch {
        this.clients.delete(c);
      }
    }
  }

  close(): void {
    clearInterval(this.ping);
    for (const c of this.clients) c.end();
    this.clients.clear();
  }
}
