// The page's live line to Hermes (through /api/gw) and a small chat store per session.
//
// Same protocol Hermes Desktop speaks (JSON-RPC over WebSocket): session.resume loads a session and
// returns its runtime id; prompt.submit starts a turn; events stream the turn (message.*, tool.*,
// reasoning.*, clarify/approval.*). Each chat is a little state machine:
//   idle → running (a turn streams) → idle | needs-you (a question waits) | error
// The predecessor kept a 1,300-line store with named chats, snapshots and watchdogs; Jeff's sessions are created
// by the server, so the page only resumes, follows and answers.
import { reportSpoken } from "./voice.ts";
import { useCallback, useSyncExternalStore } from "react";
import { fileRef, isImageName, splitFileRefs } from "./fileref.ts";
import { isSlash, plainOutput, runSlash, withNotes, type SlashCommand, type SlashNote } from "./slash.ts";
import { steerTurn, stopTurn, type LiveTurn } from "./liveTurn.ts";
import { upload } from "./attach.ts";
import { argsContext, detail } from "./toolText.ts";
import { sentParts } from "./appNote.ts";
import { withOrigin } from "./voiceOrigin.ts";
import { liveText, ownRows, ownText } from "./compaction.ts";
import { stillSending, type Sent } from "./sentNow.ts";

const stripNote = (t: string) => sentParts(t).join("\n\n");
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
/** A tool call: `args` and `out` are what opens under its row (indented JSON or text, capped by `detail`). */
export type ToolPart = { t: "tool"; id: string; name: string; ctx?: string; done?: boolean; failed?: boolean; start?: number; dur?: number; args?: string; out?: string };
/** Reasoning; `start`/`end` (first and last delta, live only) give its "N s nachgedacht". */
export type ThinkPart = { t: "think"; text: string; start?: number; end?: number };
/** `at`: when the agent said it (ms), only where the source knows. */
export type Part = { t: "text"; text: string; at?: number } | ThinkPart | ToolPart;
/** What Hermes did with a message sent while a turn ran. */
export type Steer = "sending" | "steered" | "redirected" | "queued" | "sent" | "failed" | "unclear";
export type ChatFile = { name: string; url?: string; size?: number; path?: string };
export type ChatMsg = {
  role: "user" | "assistant" | "note";
  text: string;
  parts?: Part[];
  /** User turn: attached pictures (URLs) and files (a chip; `url` opens it). */
  images?: string[];
  files?: ChatFile[];
  /** Seconds the turn took; missing when its start is not known. */
  took?: number;
  /** The turn's beginning is not in the loaded history (T3 sends a long thread's last items only). */
  cut?: boolean;
  steer?: Steer;
  /** note: a background process that failed, or a command that was refused or failed. */
  bad?: boolean;
  /** note: the slash command it answers (`/usage`); `pending` while it runs. */
  cmd?: string;
  pending?: boolean;
};
export type Question = { kind: "clarify" | "approval"; id: string; gen: number; text: string; choices?: string[]; multi?: boolean; command?: string; description?: string };
/** A subagent this session spawned, as the live events tell it (the stored list comes from /api/sessions/:id/agents). */
export type LiveAgent = { id: string; goal: string; status: "running" | "done" | "failed"; tool?: string; child?: string; took?: number; files?: string[] };
export type Chat = { profile: string; msgs: ChatMsg[]; state: "loading" | "idle" | "running" | "needs-you" | "error"; status: string | null; error: string | null; questions: Question[]; startedAt: number | null; agents: LiveAgent[] };

const chats = new Map<string, Chat>();
const runtimeOf = new Map<string, string>(); // stored id → runtime id
const storedOf = new Map<string, string>(); // runtime id → stored id
const generation = new Map<string, number>(); // stored id → execution generation of the running turn
const usersBefore = new Map<string, number>(); // stored id → Alex's turns older than the shown transcript
// Who hears a change. `watchers` hear every change at once (askAndWait follows the turn's states). Views
// subscribe per session and render at most once per frame: a stream of deltas is one render per frame for
// the open chat only, not one per delta for every chat on the page (docs/perf.md).
const watchers = new Set<() => void>();
const viewers = new Map<string, Set<() => void>>();
const dirty = new Set<string>();
let frame = 0;
function flush() {
  frame = 0;
  const ids = [...dirty];
  dirty.clear();
  for (const id of ids) viewers.get(id)?.forEach((f) => f());
}
function notify(sid: string) {
  watchers.forEach((f) => f());
  if (!viewers.has(sid)) return;
  dirty.add(sid);
  // A hidden window paints nothing: its views catch up on the first frame after it shows again.
  frame ||= requestAnimationFrame(flush);
}

const chat = (sid: string): Chat => chats.get(sid) ?? { profile: "default", msgs: [], state: "loading", status: null, error: null, questions: [], startedAt: null, agents: [] };
function set(sid: string, patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) {
  const c = chat(sid);
  const next = { ...c, ...(typeof patch === "function" ? patch(c) : patch) };
  chats.set(sid, next);
  // Turns sent from this page never pass the server: tell it when one starts or ends, so every status
  // in Jeff (header, lists, counts, Eingang, rail) comes from the one session state right away.
  if ((next.state === "running") !== (c.state === "running") && !(c.state === "loading" && next.state !== "running")) tellTurn(sid, { running: next.state === "running" });
  notify(sid);
}
/** Tells the server about this page's own turn: Alex wrote or answered here (`wrote`: what was there counts as read
 *  at once, server/sessions alexWrote), or stopped the turn (`stopped`). */
function tellTurn(sid: string, o: { running?: boolean; wrote?: boolean; stopped?: boolean; text?: string }) {
  void fetch("/api/sessions/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ native: storedOf.get(sid) ?? sid, running: !!o.running, ...o }) }).catch(() => {});
}
/** Messages this page sent that Hermes may not have stored yet (sid → text, when): a history read in that time
 *  must not end the turn the page shows running (it would read the answer before as the latest). */
const sentNow = new Map<string, Sent<ChatMsg>>();
/** Stored user messages per chat at its last read (lib/sentNow.ts). */
const storedUsers = new Map<string, number>();
/** A message Alex wrote mid-turn that the running turn took in: what Jeff says after it reads it. */
const joined = (m: ChatMsg) => m.role === "user" && (!m.steer || m.steer === "steered" || m.steer === "redirected");
/** The running answer: the last assistant message. Once a mid-turn message has joined the turn, the answer
 *  continues below it, so Jeff's reply to it sits under it and not in the block above. */
function lastAssistant(sid: string, fn: (m: ChatMsg) => ChatMsg) {
  set(sid, (c) => {
    const msgs = c.msgs.slice();
    const i = msgs.map((m) => m.role).lastIndexOf("assistant");
    const tail = msgs.slice(i + 1);
    if (i < 0 || tail.some(joined)) msgs.push(fn({ role: "assistant", text: "", parts: [] }));
    else msgs[i] = fn(msgs[i]);
    return { msgs };
  });
}

/** Hermes' gateway reasons, in words Alex can act on. */
export function plainError(raw: string): string {
  const r = raw.toLowerCase();
  if (/invalid_params/.test(r)) return "Hermes hat die Anfrage nicht angenommen (falsches Format). Bitte nochmal senden.";
  if (/stale_generation/.test(r)) return "Die Frage ist schon beantwortet oder abgelaufen.";
  if (/permission_denied/.test(r)) return "Diese Session gehört gerade einem anderen Fenster. Lade die Seite neu.";
  if (/runtime_draining|runtime_retired|restarting/.test(r)) return "Hermes startet gerade neu. Gleich nochmal versuchen.";
  if (/busy|turn_active/.test(r)) return "Jeff arbeitet noch. Die Nachricht kam nicht an.";
  return raw;
}

/** Files served by the server's /api/media (things Hermes stored or made). With the session, also a file
 *  outside Hermes' cache that this session's answer names (MEDIA: or a Markdown image; see server/hermes/media.ts). */
export const mediaUrl = (path: string, download = false, session?: string) =>
  `/api/media?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}${session ? `&session=${encodeURIComponent(session)}` : ""}`;
const unquote = (s: string) => s.trim().replace(/^[`"']|[`"']$/g, "");
const ATTACHMENT_ONLY = "(siehe Anhang)";

/** A stored user turn: the note stripped, `@image:` lines as pictures, trailing `@file:` refs as file names,
 *  `[Angehängte Datei: … → path]` lines (uploads, for the model only) as pictures or file chips. */
export function userMsg(raw: string): ChatMsg {
  const lines = stripNote(raw).split(/\n+--- Attached Context ---/)[0].trimEnd().split("\n");
  const images: string[] = [];
  while (lines.length && /^@image:/.test(lines[0].trim())) images.push(mediaUrl(unquote(lines.shift()!.trim().slice(7))));
  const files: ChatFile[] = [];
  while (lines.length && /^@file:/.test(lines[lines.length - 1].trim())) {
    const ref = unquote(lines.pop()!.trim().slice(6));
    files.unshift({ name: ref.split("/").pop() || ref });
  }
  const up = splitFileRefs(lines.join("\n"));
  for (const f of up.files) {
    if (f.image && f.url) images.push(f.url);
    else files.push({ name: f.name, url: f.url, size: f.size, path: f.path });
  }
  const text = up.text.trim();
  return { role: "user", text: text === ATTACHMENT_ONLY ? "" : text, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
}

/** Stored history → messages. Everything Jeff did between two user turns (thoughts, texts, tool calls)
 *  becomes one assistant message with its steps, like a live turn. */
export function toMsgs(list: any[]): ChatMsg[] {
  const out: ChatMsg[] = [];
  let cur: ChatMsg | null = null;
  let userAt = 0;
  for (const m of ownRows(list)) {
    if (m.display_kind === "hidden") continue;
    if (m.display_kind && m.display_metadata?.display_text) {
      const t = String(m.display_metadata.display_text);
      out.push({ role: "note", text: t, bad: /fail|lost|terminated/i.test(t) });
      cur = null;
      continue;
    }
    const text = textOf(m.content);
    if (m.role === "user") {
      if (text.trim()) out.push(userMsg(text));
      cur = null;
      userAt = Number(m.timestamp) || 0;
      continue;
    }
    // A tool's result: under its call's row (opened on click), not a message of its own.
    if (m.role === "tool") {
      const call = cur?.parts?.find((x): x is ToolPart => x.t === "tool" && x.id === m.tool_call_id);
      if (call) call.out = detail(textOf(m.content));
      continue;
    }
    if (m.role !== "assistant") continue;
    const calls: any[] = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const think = typeof m.reasoning === "string" ? m.reasoning.trim() : typeof m.reasoning_content === "string" ? m.reasoning_content.trim() : "";
    const said = stripNote(text);
    if (!said.trim() && !calls.length && !think) continue;
    if (!cur) out.push((cur = { role: "assistant", text: "", parts: [] }));
    if (think) cur.parts!.push({ t: "think", text: think });
    if (said.trim()) {
      cur.parts!.push({ t: "text", text: said, ...(Number(m.timestamp) > 0 ? { at: Number(m.timestamp) * 1000 } : {}) });
      cur.text = cur.text ? `${cur.text}\n\n${said}` : said;
    }
    if (userAt && Number(m.timestamp) > userAt) cur.took = Number(m.timestamp) - userAt;
    for (const tc of calls) {
      const name = tc.function?.name ?? tc.name;
      if (name) cur.parts!.push({ t: "tool", id: tc.id ?? crypto.randomUUID(), name, ctx: argsContext(tc.function?.arguments ?? tc.arguments), args: detail(tc.function?.arguments ?? tc.arguments), done: true });
    }
  }
  return out;
}

const toQuestion = (kind: "clarify" | "approval", p: any): Question => ({
  kind,
  id: p.prompt_id,
  gen: Number(p.execution_generation ?? 0),
  text: p.question ?? p.description ?? p.command ?? "",
  choices: p.choices,
  multi: !!p.multi_select,
  command: p.command,
  description: p.description,
});

async function load(sid: string, profile: string) {
  const r = await gatewayFor(profile).rpc<any>("session.resume", { session_id: sid });
  const rt = String(r.session_id ?? sid);
  runtimeOf.set(sid, rt);
  storedOf.set(rt, sid);
  if (typeof r.execution_generation === "number") generation.set(sid, r.execution_generation);
  const questions: Question[] = (r.prompts ?? []).map((p: any) => toQuestion(p.kind === "approval" ? "approval" : "clarify", p)).filter((q: Question) => q.id);
  void gatewayFor(profile)
    .rpc<any>("subagent.list", { session_id: rt }, 15_000)
    .then((l) => {
      const live: LiveAgent[] = ((l?.subagents ?? []) as any[]).filter((a) => a.subagent_id).map((a) => ({ id: String(a.subagent_id), goal: String(a.goal ?? ""), status: "running", tool: a.last_tool ?? undefined, child: a.child_session_id ?? undefined }));
      if (live.length) set(sid, (c) => ({ agents: [...c.agents.filter((x) => !live.some((y) => y.id === x.id)), ...live] }));
    })
    .catch(() => {});
  const notesP = fetch(`/api/hermes/notes?session=${encodeURIComponent(sid)}`)
    .then((x) => (x.ok ? x.json() : { notes: [] }))
    .catch(() => ({ notes: [] }));
  let all = toMsgs(r.messages);
  // A message sent from here a moment ago and not stored yet: the turn has not started in Hermes, but it will. It
  // stays at the end of the chat and the turn stays running (lib/sentNow.ts).
  const users = all.filter((m) => m.role === "user");
  const sent = sentNow.get(sid);
  const pendingSend = stillSending(sent, { users: users.length, texts: users.map((m) => m.text) });
  if (sent && !pendingSend) sentNow.delete(sid);
  storedUsers.set(sid, users.length);
  const got = (await notesP) as { notes?: SlashNote[]; opener?: string };
  // Just started: Hermes may not have stored the first message yet. The server's copy (server/hermes/openers.ts),
  // else the one this page sent, stands in until it has; it never shows twice.
  const stored = all.some((m) => m.role === "user");
  if (stored) seeds.delete(sid);
  const opener = stored ? null : (got.opener ?? seeds.get(sid) ?? null);
  if (opener) all = [userMsg(opener), ...all];
  if (pendingSend) all = [...all, sent!.msg];
  const shown = all.slice(-80);
  const hidden = all.length - shown.length ? all.slice(0, -80).filter((m) => m.role === "user").length : 0;
  usersBefore.set(sid, hidden);
  const notes = got.notes ?? [];
  const running = !!r.running || !!opener || pendingSend;
  set(sid, (c) => ({ profile, msgs: withNotes(shown, notes, hidden) as ChatMsg[], state: questions.length ? "needs-you" : running ? "running" : "idle", status: running ? (c.status ?? "denkt nach") : null, error: null, questions, startedAt: running ? (c.startedAt ?? Date.now()) : null }));
  // Still not stored: read again shortly, so the stored turn (and Jeff's answer so far) replaces the stand-in.
  if (opener || pendingSend) setTimeout(() => chats.has(sid) && viewers.has(sid) && void load(sid, profile).catch(() => {}), 2500);
}

/** First messages of sessions this page just started (native id → text), until Hermes has stored them. */
const seeds = new Map<string, string>();
const seeded = new Set<string>();
/** A session this page just started: its transcript shows the first message and Jeff working at once,
 *  before the gateway's history has it (lib/sessions.ts startSession). */
export function seedChat(sid: string, text: string, profile = "default") {
  if (!text.trim() || chats.has(sid)) return;
  seeds.set(sid, text);
  seeded.add(sid);
  chats.set(sid, { ...chat(sid), profile, msgs: [userMsg(text)], state: "running", status: "denkt nach", startedAt: Date.now() });
}

/** Reads every open chat again (the window came to the front, the live stream reconnected). */
export function reloadOpenChats() {
  for (const sid of viewers.keys()) {
    const c = chats.get(sid);
    if (c && c.state !== "loading") void load(sid, c.profile).catch(() => {});
  }
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && reloadOpenChats());

/** Reads a chat that no view shows, so its turn's state is the real one before something is sent to it (phone.ts). */
export const readChat = (sid: string, profile = "default") => load(sid, chats.get(sid)?.profile ?? profile);

/** Reads an open chat's stored turns again (a side question whose first turn was not stored yet when it opened). */
export function reloadChat(sid: string) {
  const c = chats.get(sid);
  if (c) load(sid, c.profile).catch(() => {});
}

/** Opens a session's chat (once); the hook re-renders on every change. */
export function useChat(sid: string | null, profile = "default"): Chat | null {
  const sub = useCallback(
    (f: () => void) => {
      if (!sid) return () => {};
      let subs = viewers.get(sid);
      if (!subs) viewers.set(sid, (subs = new Set()));
      subs.add(f);
      return () => {
        subs.delete(f);
        if (!subs.size && viewers.get(sid) === subs) viewers.delete(sid);
      };
    },
    [sid],
  );
  useSyncExternalStore(sub, () => (sid ? (chats.get(sid) ?? null) : null));
  if (!sid) return null;
  if (!chats.has(sid) || seeded.has(sid)) {
    seeded.delete(sid);
    if (!chats.has(sid)) chats.set(sid, { ...chat(sid), profile });
    load(sid, profile).catch((e) => set(sid, { state: "error", error: e.message === "not_found" ? "Hermes hat den Verlauf dieser Session nicht mehr." : plainError(String(e.message ?? e)) }));
  }
  return chat(sid);
}

/** A file for the next message, read in the page: data URL (with its name) plus what to show. */
/** A file Alex attaches: small pictures go inline (data URL); anything else is uploaded to mini1 first
 *  (/api/uploads, any size) and Jeff gets its path there. */
export type Attachment = { name: string; url: string; image: boolean; path?: string; size?: number; /** The message goes out without it when attaching fails (GPT Live's still). */ optional?: boolean };

async function runtime(sid: string) {
  return runtimeOf.get(sid) ?? (await load(sid, chat(sid).profile), runtimeOf.get(sid)!);
}

/** Stages attachments in the session: pictures as `@image:` lines first, other files as `@file:` refs after. */
async function stage(sid: string, rt: string, atts: Attachment[]) {
  const g = gatewayFor(chat(sid).profile);
  const imgs: string[] = [];
  const refs: string[] = [];
  for (const [i, a] of atts.entries()) {
    if (atts.length > 1) set(sid, { status: `lädt Anhang ${i + 1} von ${atts.length}` });
    const wait = a.optional ? 15_000 : 120_000;
    try {
      const m = a.image && a.url.match(/^data:image\/(\w+)[^,]*;base64,(.+)$/);
      if (a.path) {
        refs.push(fileRef(a));
      } else if (m) {
        const r = await g.rpc<any>("image.attach_bytes", { session_id: rt, content_base64: m[2], filename: a.name }, wait);
        if (r?.path) imgs.push(`@image:${/\s/.test(r.path) ? "`" + r.path + "`" : r.path}`);
      } else {
        const r = await g.rpc<any>("file.attach", { session_id: rt, data_url: a.url, name: a.name }, wait);
        if (r?.ref_text) refs.push(r.ref_text);
      }
    } catch (e) {
      if (!a.optional) throw e;
    }
  }
  return { imgs, refs };
}

/** Sends what Alex typed. A slash command (`/usage`, `/goal …`, a skill) runs as a command, never as text for
 *  the model. Returns text for the composer when a command hands one back (/undo). */
export async function sendChat(sid: string, text: string, atts: Attachment[] = []): Promise<string | void> {
  if (!atts.length && isSlash(text.trim())) return runCommand(sid, text.trim());
  return submit(sid, text, atts);
}

/** A note for the transcript, kept on the server too (the page's notes are not in Hermes' history). */
function keepNote(sid: string, n: { text: string; bad?: boolean; cmd: string }) {
  const turns = (usersBefore.get(sid) ?? 0) + chat(sid).msgs.filter((m) => m.role === "user").length;
  void fetch("/api/hermes/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session: sid, ...n, turns }) }).catch(() => {});
}

/** Hermes Desktop's route (lib/slash.ts): slash.exec, command.dispatch, or the command's own RPC. A turn-starting
 *  command runs like a message (its expanded text to the model, the typed line in the transcript); any other
 *  answer is a calm note; an unknown command is a note and nothing is sent. */
async function runCommand(sid: string, typed: string): Promise<string | void> {
  const cmd = typed.split("\n")[0].slice(0, 120);
  const pending: ChatMsg = { role: "note", text: "", cmd, pending: true };
  set(sid, (x) => ({ msgs: [...x.msgs, pending], error: null }));
  const put = (m: ChatMsg | null) => set(sid, (x) => ({ msgs: m ? x.msgs.map((y) => (y === pending ? m : y)) : x.msgs.filter((y) => y !== pending) }));
  let r;
  try {
    const rt = await runtime(sid);
    const g = gatewayFor(chat(sid).profile);
    r = await runSlash((m, p, t) => g.rpc(m, p, t), rt, typed);
  } catch (e: any) {
    r = { kind: "note" as const, text: plainError(String(e.message ?? e)), bad: true };
  }
  if (r.kind === "send") {
    put(r.notice ? { role: "note", text: plainOutput(r.notice), cmd } : null);
    if (r.notice) keepNote(sid, { text: plainOutput(r.notice), cmd });
    return submit(sid, r.display, [], r.message);
  }
  const text = r.kind === "note" ? plainOutput(r.text) : [r.notice, "Der Text liegt im Eingabefeld."].filter(Boolean).join("\n");
  const bad = r.kind === "note" && !!r.bad;
  put({ role: "note", text, cmd, ...(bad ? { bad } : {}) });
  keepNote(sid, { text, cmd, ...(bad ? { bad } : {}) });
  // /compact rewrote the history: show what Hermes keeps now.
  if (r.kind === "note" && r.refresh) void load(sid, chat(sid).profile).catch(() => {});
  if (r.kind === "prefill") return r.message;
}

/** The session as just read (lib/liveTurn.ts): the ids its events and the next call use. */
function sawTurn(sid: string, t: LiveTurn) {
  runtimeOf.set(sid, t.rt);
  storedOf.set(t.rt, sid);
  if (t.gen !== null) generation.set(sid, t.gen);
}

/** An inline picture as a file on the server (lib/attach.ts); one that is there already stays. */
async function asFile(a: Attachment): Promise<Attachment> {
  if (a.path) return a;
  const [head, data] = a.url.split(",", 2);
  return upload(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: head.slice(5).split(";")[0] }), a.name);
}

/** `model`: what Hermes gets instead of `text` (a command's expanded message); the transcript shows `text`. */
async function submit(sid: string, text: string, atts: Attachment[] = [], model?: string, context?: string) {
  const c = chat(sid);
  reportSpoken(sid, text);
  const busy = c.state === "running";
  // For Jeff's server only (server/hermes/note.ts pageLine takes it off): a command's message carries nothing hidden.
  const command = model === undefined ? {} : { jeff_command: true };
  const pic = (a: Attachment) => a.image || (!!a.path && isImageName(a.name));
  const shown: ChatMsg = { role: "user", text, ...(atts.length ? { images: atts.filter(pic).map((a) => a.url), files: atts.filter((a) => !pic(a)).map((a) => ({ name: a.name, url: a.path ? a.url : undefined, size: a.size, path: a.path })) } : {}), ...(busy ? { steer: "sending" as const } : {}) };
  if (!busy) sentNow.set(sid, { msg: shown, text, at: Date.now(), users: storedUsers.get(sid) });
  // First "wrote" (the answer on screen is read), then the turn runs.
  tellTurn(sid, { running: true, wrote: true, text });
  set(sid, (x) => ({ msgs: [...x.msgs, shown], ...(busy ? {} : { state: "running", status: "denkt nach", startedAt: Date.now() }), error: null }));
  const mark = (steer: Steer) => set(sid, (x) => ({ msgs: x.msgs.map((m) => (m === shown || (m.role === "user" && m.steer === "sending" && m.text === text) ? { ...m, steer } : m)) }));
  try {
    const rt = await runtime(sid);
    const g = gatewayFor(c.profile);
    // What Alex writes while Jeff works goes into the running turn (lib/liveTurn.ts), files by their path; only when
    // nothing took it does it go as a message of its own (Hermes queues that behind the turn).
    const gen = generation.get(sid);
    if (busy) {
      const words = async () => {
        const refs = (await Promise.all(atts.map((a) => asFile(a).catch((e) => (a.optional ? null : Promise.reject(e)))))).filter((a) => a !== null).map(fileRef);
        return withOrigin(refs.length ? `${(model ?? text).trim() || ATTACHMENT_ONLY}\n\n${refs.join("\n")}` : (model ?? text), context);
      };
      const first = typeof gen === "number" ? { rt, running: true, gen, asking: false } : undefined;
      const r = await steerTurn((m, p, t) => g.rpc(m, p, t), sid, words, { first, extra: command, seen: (t) => sawTurn(sid, t) });
      if (r.status === "steered") return mark("steered");
      if (r.status === "unclear") return mark("unclear");
    }
    const { imgs, refs } = atts.length ? await stage(sid, rt, atts) : { imgs: [], refs: [] };
    const words = (model ?? text).trim() || ATTACHMENT_ONLY;
    const body = withOrigin([imgs.join("\n"), refs.length ? `${words}\n\n${refs.join("\n")}` : words].filter(Boolean).join("\n\n"), context);
    const r = await g.rpc<any>("prompt.submit", { session_id: rt, submission_id: crypto.randomUUID(), text: body, ...command });
    if (busy) mark(r?.status === "steered" || r?.status === "redirected" || r?.status === "queued" ? r.status : "sent");
    else if (atts.length) set(sid, { status: "denkt nach" });
  } catch (e: any) {
    sentNow.delete(sid);
    if (busy) mark("failed");
    set(sid, { ...(busy ? {} : { state: "idle" as const, status: null, startedAt: null }), error: plainError(String(e.message ?? e)) });
  }
}

export async function stopChat(sid: string) {
  const g = gatewayFor(chat(sid).profile);
  let r: "stopped" | "idle";
  try {
    r = await stopTurn((m, p, t) => g.rpc(m, p, t), sid, (t) => sawTurn(sid, t));
  } catch (e: any) {
    return set(sid, { error: `Nicht gestoppt: ${plainError(String(e.message ?? e))}` });
  }
  sentNow.delete(sid);
  tellTurn(sid, { stopped: true });
  // Nothing was running: show what Hermes has.
  if (r === "idle") await load(sid, chat(sid).profile).catch(() => {});
}

/** Answers a question (text; "" skips it) or an approval (once / session / deny). */
export async function answer(sid: string, q: Question, value: string) {
  const rt = await runtime(sid);
  const g = gatewayFor(chat(sid).profile);
  try {
    if (q.kind === "clarify") await g.rpc("clarify.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, answer: value });
    else await g.rpc("approval.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, choice: value });
  } catch (e: any) {
    throw new Error(plainError(String(e.message ?? e)));
  }
  tellTurn(sid, { running: true, wrote: true });
  set(sid, (c) => ({ questions: c.questions.filter((x) => x.id !== q.id), state: "running" }));
}

/** subagent.* events on the parent: who runs, on what, and how it ended. */
function onAgent(sid: string, type: string, p: any) {
  const id = String(p.subagent_id ?? p.child_session_id ?? `${p.goal ?? ""}#${p.task_index ?? 0}`);
  set(sid, (c) => {
    const old = c.agents.find((a) => a.id === id);
    const a: LiveAgent = { ...(old ?? { id, goal: "", status: "running" }) };
    if (p.goal) a.goal = String(p.goal);
    if (p.child_session_id) a.child = String(p.child_session_id);
    if (type === "subagent.tool" && p.tool_name) a.tool = String(p.tool_name);
    if (Array.isArray(p.files_written) && p.files_written.length) a.files = p.files_written.map(String);
    if (type === "subagent.complete") {
      a.status = /fail|error|interrupt|cancel|timeout/i.test(String(p.status ?? "")) ? "failed" : "done";
      a.tool = undefined;
      if (typeof p.duration_seconds === "number") a.took = p.duration_seconds;
    } else a.status = "running";
    return { agents: old ? c.agents.map((x) => (x.id === id ? a : x)) : [...c.agents, a] };
  });
}

/** What an answer has streamed so far while part of it is held back (lib/compaction.ts liveText). */
const held = new Map<string, string>();

function onEvent(e: GwEvent) {
  const sid = e.session_id && storedOf.get(e.session_id);
  if (!sid) return;
  const p = e.payload ?? {};
  if (typeof p.execution_generation === "number") generation.set(sid, p.execution_generation);
  if (e.type.startsWith("subagent.") && e.type !== "subagent.text" && e.type !== "subagent.thinking") return onAgent(sid, e.type, p);
  switch (e.type) {
    case "message.start":
      set(sid, (c) => {
        const last = c.msgs.at(-1);
        const fresh = last?.role === "assistant" && !last.text && !last.parts?.length;
        return { state: "running", status: "denkt nach", startedAt: c.startedAt ?? Date.now(), msgs: fresh ? c.msgs : [...c.msgs, { role: "assistant", text: "", parts: [] }] };
      });
      break;
    case "message.delta":
      if (typeof p.text === "string" && p.text)
        lastAssistant(sid, (m) => {
          const parts = (m.parts ?? []).slice();
          const last = parts.at(-1);
          const was = last?.t === "text" ? last.text : "";
          const raw = (last?.t === "text" ? (held.get(sid) ?? was) : "") + p.text;
          const text = liveText(raw);
          if (text === raw) held.delete(sid);
          else held.set(sid, raw);
          if (last?.t === "text") parts[parts.length - 1] = { ...last, text };
          else parts.push({ t: "text", text, at: Date.now() });
          return { ...m, text: m.text.slice(0, m.text.length - was.length) + text, parts };
        });
      if (chat(sid).status !== "schreibt") set(sid, { status: "schreibt" });
      break;
    // Commentary beside tool calls from providers that don't stream: only here we see it.
    case "message.interim":
      if (!p.already_streamed && typeof p.text === "string" && ownText(p.text).trim())
        lastAssistant(sid, (m) => {
          const text = ownText(p.text);
          const parts = (m.parts ?? []).slice();
          const last = parts.at(-1);
          return last?.t === "text" && last.text.trim() === text.trim() ? m : { ...m, parts: [...parts, { t: "text", text, at: Date.now() }] };
        });
      break;
    case "reasoning.delta":
      if (typeof p.text === "string" && p.text)
        lastAssistant(sid, (m) => {
          const parts = (m.parts ?? []).slice();
          const last = parts.at(-1);
          if (last?.t === "think") parts[parts.length - 1] = { ...last, text: last.text + p.text, end: Date.now() };
          else parts.push({ t: "think", text: p.text, start: Date.now(), end: Date.now() });
          return { ...m, parts };
        });
      break;
    case "reasoning.available":
      if (typeof p.text === "string" && p.text.trim())
        lastAssistant(sid, (m) => {
          const parts = m.parts ?? [];
          const lastStep = parts.map((x) => x.t).lastIndexOf("tool");
          return parts.slice(lastStep + 1).some((x) => x.t === "think") ? m : { ...m, parts: [...parts, { t: "think", text: p.text }] };
        });
      break;
    case "tool.start": {
      const name = p.name ?? p.tool_name ?? "tool";
      set(sid, { status: name });
      lastAssistant(sid, (m) => ({ ...m, parts: [...(m.parts ?? []), { t: "tool", id: p.tool_id ?? crypto.randomUUID(), name, ctx: p.context || p.preview || argsContext(p.args ?? p.args_text), args: detail(p.args ?? p.args_text), start: Date.now() }] }));
      break;
    }
    case "tool.complete": {
      const summary = String(p.summary ?? "");
      set(sid, { status: "denkt nach" });
      lastAssistant(sid, (m) => ({
        ...m,
        parts: (m.parts ?? []).map((x) =>
          x.t === "tool" && !x.done && (x.id === p.tool_id || (!p.tool_id && x.name === (p.name ?? x.name))) ? { ...x, args: x.args ?? detail(p.args), out: detail(p.result ?? p.result_text ?? p.summary), done: true, dur: typeof p.duration_s === "number" ? p.duration_s : x.start ? (Date.now() - x.start) / 1000 : undefined, failed: /error|fail/i.test(summary) && !/no error/i.test(summary) } : x,
        ),
      }));
      break;
    }
    case "message.complete": {
      const final = stripNote(ownText(textOf(p.text ?? p.content)));
      const why = typeof p.reasoning === "string" ? p.reasoning.trim() : "";
      const started = chat(sid).startedAt;
      lastAssistant(sid, (m) => {
        const parts = (m.parts ?? []).map((x) => (x.t === "tool" && !x.done ? { ...x, done: true } : x));
        // The answer is the text after the last step; providers that don't stream deliver it only here.
        const lastStep = parts.map((x) => x.t).lastIndexOf("tool");
        const shown = parts
          .slice(lastStep + 1)
          .map((x) => (x.t === "text" ? x.text : ""))
          .join("")
          .trim();
        if (final.trim() && !shown) parts.push({ t: "text", text: final });
        if (why && !parts.slice(lastStep + 1).some((x) => x.t === "think")) parts.splice(lastStep + 1, 0, { t: "think", text: why });
        return { ...m, text: final || m.text, parts, took: started ? (Date.now() - started) / 1000 : m.took };
      });
      set(sid, (c) => ({ state: c.questions.length ? "needs-you" : "idle", status: null, startedAt: null }));
      break;
    }
    case "clarify.request":
    case "approval.request": {
      const q = toQuestion(e.type.startsWith("clarify") ? "clarify" : "approval", p);
      if (q.id) set(sid, (c) => ({ questions: [...c.questions.filter((x) => x.id !== q.id), q], state: "needs-you" }));
      break;
    }
    case "clarify.settled":
    case "approval.settled":
      set(sid, (c) => ({ questions: c.questions.filter((x) => x.id !== p.prompt_id) }));
      break;
    case "session.info":
      if (p.running === false) set(sid, (c) => ({ state: c.questions.length ? "needs-you" : c.state === "error" ? "error" : "idle", status: null, startedAt: null }));
      break;
    case "status.update":
      // A background process this session started finished: a note in the transcript.
      if (p.kind === "process" && typeof p.text === "string" && p.text.trim()) set(sid, (c) => ({ msgs: [...c.msgs, { role: "note", text: p.text.trim(), bad: /fail|lost|terminated/i.test(p.text) }] }));
      // Hermes' diagnostics while a turn waits (provider down, retrying, gave up) instead of "denkt nach".
      else if ((p.kind === "lifecycle" || p.kind === "warn") && typeof p.text === "string" && p.text.trim()) set(sid, { status: p.text.trim().replace(/;?\s*press esc to stop\.?/i, "").replace(/^[⏳⚠️\s]+/u, "").slice(0, 140) });
      break;
    case "error":
    case "turn.error":
      set(sid, { state: "error", status: null, startedAt: null, error: plainError(String(p.message ?? p.error ?? "Fehler")) });
      break;
  }
}

/** A turn of this chat runs right now (as this page follows it, after readChat). */
export const chatRunning = (sid: string) => chat(sid).state === "running";

/** Sends a message and waits for Jeff's whole answer (GPT Live hands its questions to Jeff this way). If Jeff
 *  stops to ask something, that question is the answer. */
export function askAndWait(sid: string, text: string, atts: Attachment[] = [], context?: string, timeoutMs = 15 * 60_000): Promise<string> {
  const before = chat(sid).msgs.length;
  return new Promise((ok, bad) => {
    let started = false;
    const done = () => (watchers.delete(check), clearTimeout(t));
    const check = () => {
      const c = chat(sid);
      if (c.state === "running") started = true;
      if (c.state === "needs-you" && c.questions[0]) return done(), ok(`Jeff fragt: ${c.questions[0].text}${c.questions[0].choices?.length ? ` (Optionen: ${c.questions[0].choices.join(", ")})` : ""}`);
      const mine = c.msgs.slice(before).find((m) => m.role === "user" && m.text === text);
      if (mine?.steer === "failed") return done(), bad(new Error("Es ist unklar, ob der Nachtrag bei Jeff angekommen ist."));
      if (!started || c.state === "running" || c.state === "loading") return;
      // It waits behind the turn that has just ended: its own turn is still to come.
      if ((mine?.steer === "sending" || mine?.steer === "queued" || mine?.steer === "sent") && !c.error && !c.msgs.slice(c.msgs.indexOf(mine)).some((m) => m.role === "assistant" && m.text)) return;
      done();
      if (c.error) return bad(new Error(c.error));
      const a = c.msgs.slice(before).filter((m) => m.role === "assistant").map((m) => m.text).join("\n\n").trim();
      ok(a || "Jeff hat nichts geantwortet.");
    };
    const t = setTimeout(() => (done(), bad(new Error("Jeff braucht zu lange."))), timeoutMs);
    watchers.add(check);
    submit(sid, text, atts, undefined, context).catch((e) => (done(), bad(e)));
  });
}

// ---- slash commands: the menu -------------------------------------------------------------------
const menus = new Map<string, { list: SlashCommand[] | null; at: number; loading?: Promise<void> }>();
const menuFns = new Set<() => void>();
let menuVersion = 0;

/** The slash menu of a Hermes profile (`/api/hermes/commands`, from the gateway's commands.catalog). null while
 *  it loads, when Hermes cannot be reached, or when `profile` is null (no menu: T3, Buzz, mail …). */
export function useCommands(profile: string | null): SlashCommand[] | null {
  useSyncExternalStore(
    (f) => (menuFns.add(f), () => void menuFns.delete(f)),
    () => menuVersion,
  );
  if (!profile) return null;
  const m = menus.get(profile);
  if (!m || (!m.loading && Date.now() - m.at > 5 * 60_000)) {
    const entry = { list: m?.list ?? null, at: Date.now(), loading: undefined as Promise<void> | undefined };
    menus.set(profile, entry);
    entry.loading = fetch(`/api/hermes/commands?profile=${encodeURIComponent(profile)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.commands)) entry.list = j.commands;
      })
      .catch(() => {})
      .finally(() => {
        entry.loading = undefined;
        entry.at = Date.now();
        menuVersion++;
        menuFns.forEach((f) => f());
      });
  }
  return menus.get(profile)?.list ?? null;
}
