// One authenticated WebSocket to one Buzz relay (a community). Knows Nostr, nothing about Jeff.
//  - NIP-42: the relay sends AUTH <challenge>, we answer with a signed kind 22242.
//  - query(): REQ … EOSE, collects stored events.
//  - follow(): a live REQ that stays open; a relay CLOSED on it restarts the connection, because
//    without it nothing new arrives while the socket still looks healthy.
//  - publish(): EVENT, resolves on the relay's OK.
// Reconnects with exponential backoff (1 s … 30 s) and re-runs onConnect (which re-subscribes).
import { finalizeEvent, type Event, type EventTemplate } from "nostr-tools/pure";

export type Filter = Record<string, unknown>;
type Sub = { events: Event[]; done?: (e: Event[]) => void; live?: (e: Event) => void; optional?: boolean };

export class Relay {
  readonly url: string;
  private sk: Uint8Array;
  private ws: WebSocket | null = null;
  private authed: Promise<void> | null = null;
  private subs = new Map<string, Sub>();
  private oks = new Map<string, (ok: boolean, msg: string) => void>();
  private retry = 0;
  private closed = false;
  online = false;
  lastError: string | null = null;
  /** Runs after every (re)connect: load state and open the live subscription again. */
  onConnect: () => Promise<void> = async () => {};
  onStatus: (online: boolean) => void = () => {};

  constructor(url: string, sk: Uint8Array) {
    this.url = url;
    this.sk = sk;
  }

  sign(t: EventTemplate): Event {
    return finalizeEvent(t, this.sk);
  }

  connect(): Promise<void> {
    return (this.authed ??= new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let ok = false;
      ws.onmessage = (e) => {
        let m: any[];
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        const [kind, a, b, c] = m;
        if (kind === "AUTH") {
          const ev = this.sign({ kind: 22242, created_at: now(), tags: [["relay", this.url], ["challenge", a]], content: "" });
          this.oks.set(ev.id, (good, msg) => {
            if (!good) return (this.lastError = `auth: ${msg}`), reject(new Error(`Buzz auth failed: ${msg}`));
            ok = true;
            this.online = true;
            this.retry = 0;
            this.lastError = null;
            this.onStatus(true);
            resolve();
          });
          ws.send(JSON.stringify(["AUTH", ev]));
        } else if (kind === "OK") {
          this.oks.get(a)?.(!!b, String(c ?? ""));
          this.oks.delete(a);
        } else if (kind === "EVENT") {
          const s = this.subs.get(a);
          if (s?.live) s.live(b);
          else s?.events.push(b);
        } else if (kind === "EOSE") {
          const s = this.subs.get(a);
          if (s && !s.live) this.finish(a);
        } else if (kind === "CLOSED") {
          const s = this.subs.get(a);
          this.subs.delete(a);
          s?.done?.(s.events);
          if (s?.live && s.optional) console.warn(`[buzz] ${this.url}: optional subscription refused (${b ?? ""})`);
          else if (s?.live) {
            console.warn(`[buzz] ${this.url}: live subscription closed (${b ?? ""}), reconnecting`);
            this.restart();
          }
        }
      };
      ws.onclose = () => {
        const was = this.online;
        this.online = false;
        this.authed = null;
        this.ws = null;
        for (const id of [...this.subs.keys()]) this.finish(id, false);
        if (!ok) reject(new Error(this.lastError ?? "cannot reach Buzz relay"));
        if (was) this.onStatus(false);
        if (this.closed) return;
        const wait = Math.min(30_000, 1000 * 2 ** this.retry++);
        setTimeout(() => this.start().catch((e) => (this.lastError = String(e.message))), wait).unref?.();
      };
      ws.onerror = () => {};
    }));
  }

  /** Connect and run onConnect; on failure the close handler schedules the next try. */
  async start() {
    await this.connect();
    await this.onConnect();
  }

  restart() {
    this.ws?.close();
  }

  stop() {
    this.closed = true;
    this.ws?.close();
  }

  private finish(id: string, close = true) {
    const s = this.subs.get(id);
    if (!s) return;
    this.subs.delete(id);
    if (close && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(["CLOSE", id]));
    s.done?.(s.events);
  }

  async query(filters: Filter[], timeoutMs = 15_000): Promise<Event[]> {
    await this.connect();
    const id = "q" + Math.random().toString(36).slice(2, 10);
    return new Promise((resolve) => {
      const t = setTimeout(() => this.finish(id), timeoutMs);
      this.subs.set(id, { events: [], done: (e) => (clearTimeout(t), resolve(e)) });
      this.ws!.send(JSON.stringify(["REQ", id, ...filters]));
    });
  }

  /** A subscription that stays open for this connection. */
  follow(filters: Filter[], fn: (e: Event) => void, o: { optional?: boolean } = {}) {
    const id = "live" + Math.random().toString(36).slice(2, 8);
    // optional: a refusal (CLOSED) only ends this subscription, without restarting the connection.
    this.subs.set(id, { events: [], live: fn, optional: o.optional });
    this.ws!.send(JSON.stringify(["REQ", id, ...filters]));
    return id;
  }

  /** Signs and sends; resolves with the relay's OK message. */
  async publish(t: EventTemplate): Promise<Event> {
    return this.publishSigned(this.sign(t));
  }

  /** Sends an event that is already signed (by the same key as this connection). */
  async publishSigned(ev: Event): Promise<Event> {
    return (await this.publishAnswered(ev)).ev;
  }

  /** Signs and sends; with the relay's OK message (a DM open answers with the DM's id there). */
  async publishAnswered(t: EventTemplate | Event): Promise<{ ev: Event; message: string }> {
    const ev = "sig" in t ? t : this.sign(t);
    await this.connect();
    const message = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => (this.oks.delete(ev.id), reject(new Error("Buzz relay did not answer"))), 15_000);
      this.oks.set(ev.id, (ok, msg) => (clearTimeout(timer), ok ? resolve(msg) : reject(new Error(msg || "rejected by relay"))));
      this.ws!.send(JSON.stringify(["EVENT", ev]));
    });
    return { ev, message };
  }
}

export const now = () => Math.floor(Date.now() / 1000);
