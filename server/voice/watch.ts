// GPT Live for the Apple Watch (WebSocket /api/voice/watch). The watch has no WebRTC and no way to this server of
// its own: it streams its microphone to the iPhone over WatchConnectivity, the iPhone opens this socket and relays
// the frames (watchWire.ts) both ways. Here each call gets its own GPT-Live session over OpenAI's WebSocket
// (wss://api.openai.com/v1/live/sessions, 16 kHz PCM), so the key stays on mini1. Instructions, voice and model
// are the iPhone's (/api/voice/live); the voice model's delegations go to the iPhone, which asks Jeff in the same
// session as the Jeff chat and sends his answer back (`answer`).
//
// A call never outlives its reason: it ends (and the OpenAI session is closed, it costs by the second) when the
// iPhone's socket closes, when no frame came from it for IDLE_MS (the watch pings every 2 s, also while muted),
// after MAX_MS in any case, and when a new call starts (one at a time).
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { refuse } from "../core/guard.ts";
import { FRAME_SAMPLES, Kind, RATE, Reorder, State, coder, decodeAudio, encodeAudio, frame, json, parse, peak, readJson, silenceAudio } from "./watchWire.ts";

export const MAX_MS = 15 * 60_000;
export const IDLE_MS = 10_000;
/** No answer from Jeff (through the iPhone) by then: the voice says so; his answer still comes as a push. */
export const ASK_MS = 120_000;
/** Below this the voice model's stream is silence (it streams continuously): not sent to the watch. */
const QUIET = 48;
/** Silence inside Jeff's turn (between words and sentences) still goes out, up to this many frames after his last
 *  sound: the watch keeps playing in time instead of running dry and starting over. Longer silence is left out. */
const HANGOVER = 8;
/** An input frame this loud has speech in it (only for the latency in the log). */
const SPOKEN = 1000;

export type CallSetup = {
  key: () => string;
  instructions: () => string;
  model: string;
  voice?: string;
  url?: string;
  maxMs?: number;
  idleMs?: number;
  askMs?: number;
  log?: (line: string) => void;
};

/** OpenAI's refusal (handshake status or error event) in words Alex can act on. */
export function liveProblem(status: number | null, code?: string, message?: string) {
  if (status === 401 || code === "invalid_api_key" || code === "expired_secret_key") return "Der OpenAI-Schlüssel für GPT Live ist abgelaufen oder ungültig.";
  if (code === "insufficient_quota" || code === "credit_balance_exhausted") return "Das OpenAI-Konto hat kein Guthaben mehr.";
  if (status === 429) return "OpenAI sagt: zu viele Anfragen oder kein Guthaben mehr.";
  return message ? `GPT Live: ${message}` : status ? `GPT Live antwortet nicht (HTTP ${status}).` : "GPT Live ist nicht erreichbar.";
}

const live = new Set<WatchCall>();

export class WatchCall {
  private ai: WebSocket | null = null;
  private started = false;
  private done = false;
  private lastPhone = Date.now();
  private heard = "";
  private lastHeard = "";
  private asks = new Map<string, NodeJS.Timeout>();
  private out = new Int16Array(0);
  private seq = 0;
  private enc = coder();
  private quietFrames = HANGOVER;
  /** The watch's frames back in order; how the link held up goes in the end log. */
  private order = new Reorder<Int16Array>(3);
  private orderTimer: NodeJS.Timeout | null = null;
  private frames = 0;
  private sent = 0;
  private listenedAt = 0;
  /** How the WatchConnectivity link held up (counts the watch and the iPhone report at the hang-up). */
  private links: string[] = [];
  private timers: NodeJS.Timeout[] = [];
  private t0 = Date.now();
  private usage = 0;
  /** For the latency in the log: the phone's last audio frame and the first voice frame after it. */
  private lastIn = 0;
  private answered = true;

  private phone: WebSocket;
  private call: number;
  private s: CallSetup;

  constructor(phone: WebSocket, call: number, s: CallSetup) {
    this.phone = phone;
    this.call = call;
    this.s = s;
  }

  private log(m: string) {
    (this.s.log ?? console.log)(`[watch-call ${this.call}] ${m}`);
  }

  private toPhone(b: Buffer) {
    if (this.phone.readyState === WebSocket.OPEN) this.phone.send(b, { binary: true });
  }
  private toAi(o: object) {
    if (this.ai?.readyState === WebSocket.OPEN) this.ai.send(JSON.stringify(o));
  }
  private state(st: number) {
    this.toPhone(frame(Kind.state, this.call, Buffer.from([st])));
  }

  start() {
    for (const c of live) c.end("Ein neues Gespräch hat begonnen.");
    live.add(this);
    let key: string;
    try {
      key = this.s.key();
    } catch (e) {
      return this.fail((e as Error).message);
    }
    this.state(State.connecting);
    const ai = new WebSocket(this.s.url ?? "wss://api.openai.com/v1/live/sessions", { headers: { Authorization: `Bearer ${key}` }, perMessageDeflate: false });
    this.ai = ai;
    ai.on("open", () =>
      this.toAi({
        type: "session.start",
        event_id: "start",
        session: {
          model: this.s.model,
          instructions: this.s.instructions(),
          delegation: { type: "client", acknowledgement_delay_ms: 800 },
          audio: { format: { type: "audio/pcm", rate: RATE }, output: { voice: this.s.voice ?? "marin" } },
        },
      }),
    );
    ai.on("unexpected-response", (_req, res) => {
      this.fail(liveProblem(res.statusCode ?? null));
      ai.terminate();
    });
    ai.on("message", (d) => this.fromAi(d as Buffer));
    ai.on("error", (e) => this.fail(this.started ? "Die Verbindung zu GPT Live ist abgerissen." : liveProblem(null, undefined, e.message)));
    ai.on("close", () => this.end(this.started ? "GPT Live hat aufgelegt." : null));

    const max = this.s.maxMs ?? MAX_MS;
    const idle = this.s.idleMs ?? IDLE_MS;
    this.timers.push(setTimeout(() => this.end(`Nach ${Math.round(max / 60_000)} Minuten beendet.`), max));
    this.timers.push(
      setInterval(() => {
        if (Date.now() - this.lastPhone > idle) return this.end("Die Uhr ist nicht mehr verbunden.");
        // Also the watch's sign of life from this end: silence sends nothing else.
        this.state(this.asks.size ? State.thinking : this.started ? State.listening : State.connecting);
      }, Math.min(3000, idle / 2)),
    );
  }

  /** A frame from the iPhone. */
  take(b: Buffer) {
    const f = parse(b);
    if (!f || f.call !== this.call || this.done) return;
    this.lastPhone = Date.now();
    switch (f.kind) {
      case Kind.audio: {
        if (!this.started) return;
        const a = decodeAudio(f.payload);
        if (!a) return;
        this.frames++;
        this.mic(this.order.push(a.seq, a.pcm));
        // A frame that waits for one missing does not wait long (Alex may have stopped talking).
        if (this.orderTimer) clearTimeout(this.orderTimer);
        this.orderTimer = this.order.waiting ? setTimeout(() => this.mic(this.order.flush()), 250) : null;
        return;
      }
      case Kind.ping:
        if (f.payload.length) this.links.push(`iphone→watch ${f.payload.toString("utf8").slice(0, 200)}`);
        return;
      case Kind.mute:
        return this.toAi({ type: f.payload[0] ? "session.input_audio.mute" : "session.input_audio.unmute", event_id: `mute_${Date.now()}` });
      case Kind.answer: {
        const a = readJson<{ id?: string; text?: string }>(f);
        if (a?.id && typeof a.text === "string") this.answer(a.id, a.text);
        return;
      }
      case Kind.hangup:
        if (f.payload.length) this.links.push(`watch→iphone ${f.payload.toString("utf8").slice(0, 200)}`);
        return this.end(null);
    }
  }

  private mic(frames: Int16Array[]) {
    for (const pcm of frames) {
      this.sent++;
      // For the latency in the log: the last frame with speech in it (silence keeps streaming).
      if (peak(pcm) > SPOKEN) {
        this.lastIn = Date.now();
        this.answered = false;
      }
      this.toAi({ type: "session.input_audio.append", audio: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64") });
    }
  }

  private answer(id: string, text: string) {
    const t = this.asks.get(id);
    if (!t) return;
    clearTimeout(t);
    this.asks.delete(id);
    // At most ~500 tokens go back; the voice summarises anyway (as GPTLive.swift).
    this.toAi({ type: "session.commentary.append", event_id: `jeff_${id}`.slice(0, 60), delegation_id: id, content: text.slice(0, 1800) });
    if (!this.asks.size) this.state(State.listening);
  }

  private fromAi(d: Buffer) {
    let e: { type?: string; delta?: string; delegation?: { id?: string }; delegation_id?: string; error?: { message?: string; code?: string }; client_event_id?: string; usage?: { seconds?: number } };
    try {
      e = JSON.parse(d.toString("utf8"));
    } catch {
      return;
    }
    // After the end only OpenAI's confirmation of the close matters (then its socket goes).
    if (this.done) return void (e.type === "session.closed" && this.ai?.close());
    switch (e.type) {
      case "session.started":
        this.started = true;
        this.listenedAt = Date.now();
        this.log(`started after ${Date.now() - this.t0} ms`);
        return this.state(State.listening);
      case "session.output_audio.delta":
        return this.voice(Buffer.from(e.delta ?? "", "base64"));
      case "session.input_transcript.delta":
        this.heard += e.delta ?? "";
        return;
      case "session.output_transcript.delta":
        return this.toPhone(frame(Kind.line, this.call, e.delta ?? ""));
      case "session.delegation.created": {
        const id = e.delegation?.id ?? e.delegation_id ?? "";
        if (!id) return;
        const h = this.heard.trim();
        const text = h || this.lastHeard;
        if (h) this.lastHeard = h;
        this.heard = "";
        this.asks.set(id, setTimeout(() => this.answer(id, "Jeff braucht dafür länger. Seine Antwort kommt als Mitteilung aufs iPhone."), this.s.askMs ?? ASK_MS));
        this.state(State.thinking);
        this.toPhone(json(Kind.delegate, this.call, { id, text }));
        return;
      }
      case "session.usage.updated":
        this.usage = e.usage?.seconds ?? this.usage;
        return;
      case "session.closed":
        this.started = false;
        this.ai?.close();
        return this.end(null);
      case "error":
        // A refused command of ours (it names it) does not end the call; anything else does.
        if (e.client_event_id && this.started) return this.log(`refused ${e.client_event_id}: ${e.error?.message ?? ""}`);
        return this.fail(liveProblem(null, e.error?.code, e.error?.message));
    }
  }

  /** The voice model's audio (the session runs at 16 kHz) in 100 ms frames; silence beyond a short pause left out. */
  private voice(b: Buffer) {
    const add = new Int16Array(b.length >> 1);
    for (let i = 0; i < add.length; i++) add[i] = b.readInt16LE(i * 2);
    const all = new Int16Array(this.out.length + add.length);
    all.set(this.out);
    all.set(add, this.out.length);
    let at = 0;
    while (all.length - at >= FRAME_SAMPLES) {
      const pcm = all.subarray(at, at + FRAME_SAMPLES);
      at += FRAME_SAMPLES;
      if (peak(pcm) < QUIET) {
        if (++this.quietFrames > HANGOVER) continue;
      } else this.quietFrames = 0;
      if (this.quietFrames === 0 && !this.answered && this.lastIn) {
        this.answered = true;
        this.log(`voice ${Date.now() - this.lastIn} ms after Alex stopped speaking`);
      }
      // A pause inside his turn goes as a silence marker (6 bytes instead of 806).
      this.toPhone(frame(Kind.voice, this.call, this.quietFrames ? silenceAudio(this.seq++, this.enc) : encodeAudio(this.seq++, pcm, this.enc)));
    }
    this.out = all.slice(at);
  }

  private fail(msg: string) {
    if (this.done) return;
    this.toPhone(frame(Kind.failed, this.call, msg));
    this.end(null, msg);
  }

  /** Ends the call once: tells the phone (unless it failed, which it already heard), closes both sockets. */
  end(reason: string | null, failed?: string) {
    if (this.done) return;
    this.done = true;
    live.delete(this);
    for (const t of this.timers) clearTimeout(t);
    if (this.orderTimer) clearTimeout(this.orderTimer);
    for (const t of this.asks.values()) clearTimeout(t);
    this.asks.clear();
    if (!failed) this.toPhone(frame(Kind.ended, this.call, reason ?? ""));
    this.log(`ended after ${Math.round((Date.now() - this.t0) / 1000)} s (${failed ?? reason ?? "aufgelegt"}), ${this.usage} s voice, from the watch ${this.frames} of ~${this.listenedAt ? Math.round((Date.now() - this.listenedAt) / 100) : 0} frames, ${this.sent} passed on in order${this.links.length ? `; ${this.links.join("; ")}` : ""}`);
    setTimeout(() => this.phone.readyState <= WebSocket.OPEN && this.phone.close(1000), 200);
    const ai = this.ai;
    if (!ai) return;
    if (this.started && ai.readyState === WebSocket.OPEN) {
      // A clean close bills the voice up to here; if OpenAI does not confirm within 5 s the socket goes anyway.
      this.toAi({ type: "session.close", event_id: "close" });
      const kill = setTimeout(() => ai.terminate(), 5000);
      ai.once("close", () => clearTimeout(kill));
    } else if (ai.readyState <= WebSocket.OPEN) ai.terminate();
  }

  get ended() {
    return this.done;
  }
}

/** Calls running now (tests, and the one-at-a-time rule). */
export const liveCalls = () => live.size;

/** Serves /api/voice/watch: the iPhone app only (no Origin: a browser always sends one), loopback or the tailnet door
 *  with a paired device, like the terminal socket. */
export function attachWatchVoice(server: Server, port: number, setup: () => CallSetup) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== "/api/voice/watch") return;
    if (req.headers.origin !== undefined || refuse(req, port)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      let call: WatchCall | null = null;
      // The first frame must be `start` (and soon): anything else closes the socket.
      const wait = setTimeout(() => ws.close(1008), 5000);
      ws.on("message", (d, binary) => {
        if (!binary) return;
        const b = d as Buffer;
        if (!call) {
          const f = parse(b);
          clearTimeout(wait);
          if (!f || f.kind !== Kind.start) return ws.close(1008);
          call = new WatchCall(ws, f.call, setup());
          call.start();
          return;
        }
        call.take(b);
      });
      ws.on("close", () => {
        clearTimeout(wait);
        call?.end(null);
      });
      ws.on("error", () => call?.end(null));
    });
  });
}
