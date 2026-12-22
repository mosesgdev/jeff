// A server-side gateway client: the same JSON-RPC the page speaks through the bridge, used when the
// server itself runs a session (a Ding handed to a session, a session started from Buzz). One
// connection per profile, reconnecting with backoff; listeners hear every event.
import { WebSocket } from "ws";
import { DEFAULT_PROFILE, gatewayTarget } from "./runtime.ts";
import { withNote, type NoteExtra } from "./note.ts";

export type GwEvent = { type: string; session_id?: string; payload?: any };
type Pending = { ok: (v: any) => void; bad: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class GatewayClient {
  readonly profile: string;
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private ready: Promise<void> | null = null;
  private retry = 0;
  private listeners = new Set<(e: GwEvent) => void>();
  private reconnectFns = new Set<() => void>();
  online = false;

  constructor(profile = DEFAULT_PROFILE) {
    this.profile = profile;
  }

  connect(): Promise<void> {
    return (this.ready ??= new Promise<void>((resolve, reject) => {
      let opened = false;
      gatewayTarget(this.profile)
        .then((t) => {
          const ws = new WebSocket(t.url, t.protocols, { maxPayload: 64 * 1024 * 1024, perMessageDeflate: false });
          this.ws = ws;
          ws.on("open", () => {
            opened = true;
            this.online = true;
            this.retry = 0;
            resolve();
          });
          ws.on("message", (d) => this.frame(d.toString()));
          ws.on("error", () => {});
          ws.on("close", () => this.dropped(opened, reject));
        })
        .catch((e) => this.dropped(false, reject, e));
    }));
  }

  private dropped(opened: boolean, reject: (e: Error) => void, cause?: Error) {
    for (const p of this.pending.values()) clearTimeout(p.timer), p.bad(new Error("Hermes gateway disconnected"));
    this.pending.clear();
    this.ws = null;
    this.ready = null;
    this.online = false;
    if (!opened) reject(cause ?? new Error("cannot reach the Hermes gateway"));
    const wait = Math.min(30_000, 1000 * 2 ** this.retry++);
    setTimeout(() => this.connect().then(() => this.reconnectFns.forEach((f) => f())).catch(() => {}), wait).unref();
  }

  private frame(raw: string) {
    let f: any;
    try {
      f = JSON.parse(raw);
    } catch {
      return;
    }
    if (f.id != null && !f.method) {
      const p = this.pending.get(f.id);
      if (!p) return;
      this.pending.delete(f.id);
      clearTimeout(p.timer);
      return f.error ? p.bad(new Error(f.error.message ?? String(f.error))) : p.ok(f.result);
    }
    if (f.method === "event") for (const fn of this.listeners) fn(f.params as GwEvent);
    // Server-initiated requests (old-style questions) are left to the page, which declared
    // server_requests; this client never does, so the gateway does not send them here.
  }

  async rpc<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
    await this.connect();
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("Hermes gateway not connected");
    const id = ++this.seq;
    return new Promise<T>((ok, bad) => {
      const timer = setTimeout(() => (this.pending.delete(id), bad(new Error(`${method} timed out`))), timeoutMs);
      this.pending.set(id, { ok, bad, timer });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  /** prompt.submit with Jeff's display note for the Bereich (and, once, the project's context after it). */
  submit(runtimeId: string, text: string, area?: string, extra?: NoteExtra) {
    const frame = withNote(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "prompt.submit", params: { session_id: runtimeId, submission_id: crypto.randomUUID(), text } }), area, extra);
    return this.rpc("prompt.submit", JSON.parse(frame).params);
  }

  onEvent(fn: (e: GwEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onReconnect(fn: () => void) {
    this.reconnectFns.add(fn);
    return () => this.reconnectFns.delete(fn);
  }
}

const clients = new Map<string, GatewayClient>();
export function gatewayClient(profile = DEFAULT_PROFILE) {
  let c = clients.get(profile);
  if (!c) clients.set(profile, (c = new GatewayClient(profile)));
  return c;
}
