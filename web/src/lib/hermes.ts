// The page's live line to Hermes (through /api/gw) and a small chat store per session.
//
// Same protocol Hermes Desktop speaks (JSON-RPC over WebSocket): session.resume loads a session and
// returns its runtime id; prompt.submit starts a turn; events stream the turn (message.*, tool.*,
// reasoning.*, clarify/approval.*). Each chat is a little state machine:
//   idle → running (a turn streams) → idle | needs-you (a question waits) | error
// the predecessor kept a 1,300-line store with named chats, snapshots and watchdogs; Jeff's sessions are created
// by the server, so the page only resumes, follows and answers.
import { useSyncExternalStore } from "react";

const NOTE_MARKER = "\n\n[Jeff · App]\n";
const stripNote = (t: string) => t.split(NOTE_MARKER)[0];
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => (p?.type === "text" ? p.text : "")).join("") : "");

type Pending = { ok: (v: any) => void; bad: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
type GwEvent = { type: string; session_id?: string; payload?: any };

class Gateway {
  private url: string;
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private ready: Promise<void> | null = null;
  private retry = 0;
  events = new Set<(e: GwEvent) => void>();
  reconnects = new Set<() => void>();
  online = false;

  constructor(profile: string) {
    this.url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/gw?profile=${encodeURIComponent(profile)}`;
  }

  connect(): Promise<void> {
    return (this.ready ??= new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        this.online = true;
        this.retry = 0;
        resolve();
      };
      ws.onmessage = (m) => this.frame(String(m.data));
      ws.onclose = () => {
        for (const p of this.pending.values()) clearTimeout(p.timer), p.bad(new Error("Verbindung zu Jeff getrennt"));
        this.pending.clear();
        this.ws = null;
        this.ready = null;
        this.online = false;
        if (!opened) reject(new Error("Jeff ist gerade nicht erreichbar"));
        const wait = Math.min(15_000, 1000 * 2 ** this.retry++);
        setTimeout(() => this.connect().then(() => this.reconnects.forEach((f) => f())).catch(() => {}), wait);
      };
    }));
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
      return f.error ? p.bad(new Error(f.error.data?.reason ? `${f.error.message} (${f.error.data.reason})` : f.error.message)) : p.ok(f.result);
    }
    if (f.method === "event") this.events.forEach((fn) => fn(f.params));
    else if (f.method && f.id != null) this.ws?.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, error: { code: -32601, message: `${f.method} is not supported in Jeff` } }));
  }

  async rpc<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
    await this.connect();
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("Jeff ist gerade nicht erreichbar");
    const id = ++this.seq;
    return new Promise<T>((ok, bad) => {
      const timer = setTimeout(() => (this.pending.delete(id), bad(new Error(`${method}: keine Antwort`))), timeoutMs);
      this.pending.set(id, { ok, bad, timer });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }
}

const gateways = new Map<string, Gateway>();
function gatewayFor(profile = "default") {
  let g = gateways.get(profile);
  if (!g) {
    gateways.set(profile, (g = new Gateway(profile)));
    g.events.add(onEvent);
    g.reconnects.add(() => {
      for (const [sid, c] of chats) if (c.profile === profile) (runtimeOf.delete(sid), void load(sid, profile));
    });
  }
  return g;
}

// ---- chats ---------------------------------------------------------------------------------
export type Part = { t: "text"; text: string } | { t: "think"; text: string } | { t: "tool"; id: string; name: string; ctx?: string; done?: boolean; failed?: boolean };
export type ChatMsg = { role: "user" | "assistant"; text: string; parts?: Part[] };
export type Question = { kind: "clarify" | "approval"; id: string; gen: number; text: string; choices?: string[] };
export type Chat = { profile: string; msgs: ChatMsg[]; state: "loading" | "idle" | "running" | "needs-you" | "error"; status: string | null; error: string | null; questions: Question[] };

const chats = new Map<string, Chat>();
const runtimeOf = new Map<string, string>(); // stored id → runtime id
const storedOf = new Map<string, string>(); // runtime id → stored id
const fns = new Set<() => void>();
let version = 0;

const chat = (sid: string): Chat => chats.get(sid) ?? { profile: "default", msgs: [], state: "loading", status: null, error: null, questions: [] };
function set(sid: string, patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) {
  const c = chat(sid);
  chats.set(sid, { ...c, ...(typeof patch === "function" ? patch(c) : patch) });
  version++;
  fns.forEach((f) => f());
}
function lastAssistant(sid: string, fn: (m: ChatMsg) => ChatMsg) {
  set(sid, (c) => {
    const msgs = c.msgs.slice();
    const i = msgs.length - 1;
    if (msgs[i]?.role !== "assistant") msgs.push(fn({ role: "assistant", text: "", parts: [] }));
    else msgs[i] = fn(msgs[i]);
    return { msgs };
  });
}

function toMsgs(list: any[]): ChatMsg[] {
  return (list ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && textOf(m.content).trim())
    .map((m) => ({ role: m.role, text: stripNote(textOf(m.content)).trimEnd() }));
}

async function load(sid: string, profile: string) {
  const r = await gatewayFor(profile).rpc<any>("session.resume", { session_id: sid });
  const rt = String(r.session_id ?? sid);
  runtimeOf.set(sid, rt);
  storedOf.set(rt, sid);
  const questions: Question[] = (r.prompts ?? []).map((p: any) => ({ kind: p.kind, id: p.prompt_id, gen: Number(p.execution_generation ?? 0), text: p.question ?? p.description ?? p.command ?? "", choices: p.choices })).filter((q: Question) => q.id);
  set(sid, { profile, msgs: toMsgs(r.messages).slice(-80), state: questions.length ? "needs-you" : r.running ? "running" : "idle", status: r.running ? "denkt nach" : null, error: null, questions });
}

/** Opens a session's chat (once); the hook re-renders on every change. */
export function useChat(sid: string | null, profile = "default"): Chat | null {
  const v = useSyncExternalStore(
    (f) => (fns.add(f), () => void fns.delete(f)),
    () => version,
  );
  void v;
  if (!sid) return null;
  if (!chats.has(sid)) {
    chats.set(sid, { ...chat(sid), profile });
    load(sid, profile).catch((e) => set(sid, { state: "error", error: String(e.message ?? e) }));
  }
  return chat(sid);
}

export async function sendChat(sid: string, text: string) {
  const c = chat(sid);
  const rt = runtimeOf.get(sid) ?? (await load(sid, c.profile), runtimeOf.get(sid)!);
  set(sid, (x) => ({ msgs: [...x.msgs, { role: "user", text }], state: "running", status: "denkt nach", error: null }));
  try {
    // Mid-turn text steers the running turn; otherwise it starts a new one.
    if (c.state === "running") await gatewayFor(c.profile).rpc("session.steer", { session_id: rt, text });
    else await gatewayFor(c.profile).rpc("prompt.submit", { session_id: rt, submission_id: crypto.randomUUID(), text });
  } catch (e: any) {
    set(sid, { state: "error", error: String(e.message ?? e) });
  }
}

export async function stopChat(sid: string) {
  const rt = runtimeOf.get(sid);
  if (rt) await gatewayFor(chat(sid).profile).rpc("session.interrupt", { session_id: rt }).catch(() => {});
}

export async function answer(sid: string, q: Question, value: string) {
  const rt = runtimeOf.get(sid);
  if (!rt) return;
  const g = gatewayFor(chat(sid).profile);
  if (q.kind === "clarify") await g.rpc("clarify.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, answer: value });
  else await g.rpc("approval.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, choice: value });
  set(sid, (c) => ({ questions: c.questions.filter((x) => x.id !== q.id), state: "running" }));
}

function onEvent(e: GwEvent) {
  const sid = e.session_id && storedOf.get(e.session_id);
  if (!sid) return;
  const p = e.payload ?? {};
  switch (e.type) {
    case "message.start":
      set(sid, (c) => ({ state: "running", status: "denkt nach", msgs: c.msgs.at(-1)?.role === "assistant" && !c.msgs.at(-1)!.text ? c.msgs : [...c.msgs, { role: "assistant", text: "", parts: [] }] }));
      break;
    case "message.delta":
      if (typeof p.text === "string" && p.text)
        lastAssistant(sid, (m) => {
          const parts = (m.parts ?? []).slice();
          const last = parts.at(-1);
          if (last?.t === "text") parts[parts.length - 1] = { t: "text", text: last.text + p.text };
          else parts.push({ t: "text", text: p.text });
          return { ...m, text: m.text + p.text, parts };
        });
      set(sid, { status: "schreibt" });
      break;
    case "reasoning.delta":
      if (typeof p.text === "string" && p.text)
        lastAssistant(sid, (m) => {
          const parts = (m.parts ?? []).slice();
          const last = parts.at(-1);
          if (last?.t === "think") parts[parts.length - 1] = { t: "think", text: last.text + p.text };
          else parts.push({ t: "think", text: p.text });
          return { ...m, parts };
        });
      break;
    case "tool.start":
      set(sid, { status: p.name ?? "arbeitet" });
      lastAssistant(sid, (m) => ({ ...m, parts: [...(m.parts ?? []), { t: "tool", id: p.tool_id ?? String(Math.random()), name: p.name ?? "tool", ctx: p.context ?? p.preview }] }));
      break;
    case "tool.complete":
      lastAssistant(sid, (m) => ({ ...m, parts: (m.parts ?? []).map((x) => (x.t === "tool" && (x.id === p.tool_id || (!p.tool_id && !x.done)) ? { ...x, done: true, failed: /error|fail/i.test(String(p.summary ?? "")) } : x)) }));
      break;
    case "message.complete": {
      const final = stripNote(textOf(p.text ?? p.content));
      lastAssistant(sid, (m) => ({ ...m, text: final || m.text, parts: (m.parts ?? []).some((x) => x.t === "text") ? m.parts : [...(m.parts ?? []), { t: "text", text: final }] }));
      set(sid, (c) => ({ state: c.questions.length ? "needs-you" : "idle", status: null }));
      break;
    }
    case "clarify.request":
    case "approval.request": {
      const q: Question = { kind: e.type.startsWith("clarify") ? "clarify" : "approval", id: p.prompt_id, gen: Number(p.execution_generation ?? 0), text: p.question ?? p.description ?? p.command ?? "", choices: p.choices };
      if (q.id) set(sid, (c) => ({ questions: [...c.questions.filter((x) => x.id !== q.id), q], state: "needs-you" }));
      break;
    }
    case "clarify.settled":
    case "approval.settled":
      set(sid, (c) => ({ questions: c.questions.filter((x) => x.id !== p.prompt_id) }));
      break;
    case "session.info":
      if (p.running === false) set(sid, (c) => ({ state: c.questions.length ? "needs-you" : c.state === "error" ? "error" : "idle", status: null }));
      break;
    case "status.update":
      // Hermes' diagnostics while a turn waits (provider down, retrying, gave up) instead of "denkt nach".
      if ((p.kind === "lifecycle" || p.kind === "warn") && typeof p.text === "string" && p.text.trim()) set(sid, { status: p.text.trim().replace(/;?\s*press esc to stop\.?/i, "").replace(/^[⏳⚠️\s]+/u, "").slice(0, 140) });
      break;
    case "error":
    case "turn.error":
      set(sid, { state: "error", status: null, error: String(p.message ?? p.error ?? "Fehler") });
      break;
  }
}
