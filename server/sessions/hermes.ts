// Hermes as a session harness, through the server's own gateway client. Turns' events become the
// session's state: a question or approval = waiting, the end of a turn = done, an error = failed.
// The page can still open the same session live through /api/gw (same gateway, same session id).
import { setOpener } from "../hermes/openers.ts";
import { stateTurn, type RawMsg } from "./final.ts";
import { progressIn } from "./workers.ts";
import { gatewayClient, type GwEvent } from "../hermes/client.ts";
import { DEFAULT_PROFILE } from "../hermes/runtime.ts";
import { stripNote } from "../hermes/note.ts";
import { ownRows, ownText } from "../../web/src/lib/compaction.ts";
import { fileRef } from "../../web/src/lib/fileref.ts";
import { btwFrame } from "../../web/src/lib/btw.ts";
import { isPlaceholder } from "./titles.ts";
import { sessionKey, type Harness, type SessionRecord, type StartRequest, type Upload } from "./types.ts";
import { publish } from "../core/live.ts";
import { steerTurn, stopTurn, type LiveTurn } from "../../web/src/lib/liveTurn.ts";
import { isSlash, plainOutput, runSlash, type SlashResult } from "../../web/src/lib/slash.ts";
import { addNote } from "../hermes/commands.ts";
import { approvalText } from "./approval.ts";

/** One line of at most n characters, cut at a word (with an ellipsis), never mid-word. */
export const oneLine = (s: string, n = 200) => {
  const t = stripNote(s).replace(/\s+/g, " ").trim();
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, "") + " …";
};
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");

/** The text Hermes gets for a message with attachments, as the page builds it (web/src/lib/hermes.ts):
 *  pictures staged as `@image:` lines first, other files as `@file:` refs after the words. */
export const ATTACHMENT_ONLY = "(siehe Anhang)";
export async function withFiles(profile: string, rt: string, text: string, files: Upload[] = [], gw: Pick<ReturnType<typeof gatewayClient>, "rpc"> = gatewayClient(profile)) {
  if (!files.length) return text;
  const imgs: string[] = [];
  const refs: string[] = [];
  for (const f of files) {
    const wait = f.optional ? 15_000 : 120_000;
    const skip = (e: unknown) => {
      if (!f.optional) throw e;
      return null;
    };
    if (f.path) refs.push(fileRef(f));
    else if (/^image\//.test(f.mime)) {
      const r = await gw.rpc<any>("image.attach_bytes", { session_id: rt, content_base64: f.data, filename: f.name }, wait).catch(skip);
      if (r?.path) imgs.push(`@image:${/\s/.test(r.path) ? "`" + r.path + "`" : r.path}`);
    } else {
      const r = await gw.rpc<any>("file.attach", { session_id: rt, data_url: `data:${f.mime || "application/octet-stream"};base64,${f.data}`, name: f.name }, wait).catch(skip);
      if (r?.ref_text) refs.push(r.ref_text);
    }
  }
  const words = text.trim() || ATTACHMENT_ONLY;
  return [imgs.join("\n"), refs.length ? `${words}\n\n${refs.join("\n")}` : words].filter(Boolean).join("\n\n");
}

/** The first message of a side question that could not be branched (the original was mid-turn): the
 *  visible history so far (newest kept when it is long), then the question. The page shows only the question
 *  (BTW_MARK, web/src/ui/views/Session.tsx). */
export { BTW_MARK, BTW_ASK } from "../../web/src/lib/btw.ts";
export function historyPrompt(msgs: { role: "user" | "assistant"; text: string }[], title: string, question: string, max = 60_000) {
  const lines: string[] = [];
  let size = 0;
  for (let i = msgs.length - 1; i >= 0 && size < max; i--) {
    const t = `${msgs[i].role === "user" ? "Alex" : "Jeff"}: ${stripNote(msgs[i].text).trim()}`;
    if (!msgs[i].text.trim()) continue;
    lines.unshift(t.length > max - size ? "… " + t.slice(-(max - size)) : t);
    size += t.length;
  }
  return btwFrame(title, question, lines.join("\n\n"));
}

export class HermesHarness implements Harness {
  readonly id = "hermes";
  private profile: string;
  /** runtime id (what events carry) → stored id (what we keep) */
  private runtime = new Map<string, string>();
  private stored = new Map<string, string>();
  private update: ((native: string, patch: Partial<SessionRecord>) => void) | null = null;
  /** The open question or approval per session (answered through answer()). */
  private open = new Map<string, { kind: "clarify" | "approval"; id: string; gen: number }>();
  /** The first prompt of the sessions this server started, to tell Hermes' instant title (its first words)
   *  from the one its title model wrote: the `session.title` event does not say which it is. */
  private prompts = new Map<string, string>();
  /** The last title Hermes reported per session. */
  private titles = new Map<string, string>();
  /** Sessions whose turn the server is following right now (message.start seen, not yet complete). */
  private turning = new Set<string>();
  /** What a running turn is doing (Hermes' status: a tool name, "denkt nach", "schreibt") and its steps so far. */
  private doing = new Map<string, { status: string; steps: number }>();

  /** The working line under a turn: live only, never stored (session.activity; status null = done). */
  private activity(native: string, status: string | null, step = false) {
    const was = this.doing.get(native);
    if (status === null) {
      if (!was) return;
      this.doing.delete(native);
      return publish({ t: "session.activity", id: sessionKey("hermes", native), status: null, steps: 0 });
    }
    const now = { status, steps: (was?.steps ?? 0) + (step ? 1 : 0) };
    if (was && was.status === now.status && was.steps === now.steps) return;
    this.doing.set(native, now);
    publish({ t: "session.activity", id: sessionKey("hermes", native), ...now });
  }
  /** A session's stored turns (REST or gateway, whichever this server can use); set by the session list. */
  messages: (native: string, profile?: string) => Promise<{ role: "user" | "assistant"; text: string }[]> = async () => [];

  constructor(profile = DEFAULT_PROFILE) {
    this.profile = profile;
    const gw = gatewayClient(profile);
    gw.onEvent((e) => this.onEvent(e));
    // A reconnect forgets runtime ids: the next send resumes the session again.
    gw.onReconnect(() => (this.runtime.clear(), this.stored.clear()));
    // Connect at start, so the app can say whether Jeff is reachable before the first session.
    const tryConnect = () => void gw.connect().catch(() => setTimeout(tryConnect, 15_000).unref());
    tryConnect();
  }

  online() {
    return gatewayClient(this.profile).online;
  }

  private onEvent(e: GwEvent) {
    const native = e.session_id && this.runtime.get(e.session_id);
    if (!native || !this.update) return;
    const p = e.payload ?? {};
    switch (e.type) {
      case "message.start":
        this.turning.add(native);
        this.activity(native, "denkt nach");
        return this.update(native, { state: "running" });
      case "tool.start":
        return this.activity(native, String(p.name ?? p.tool_name ?? "tool"), true);
      case "tool.complete":
        return this.activity(native, "denkt nach");
      case "message.delta":
        return this.activity(native, "schreibt");
      case "clarify.request":
        this.activity(native, null);
        if (p.prompt_id) this.open.set(native, { kind: "clarify", id: p.prompt_id, gen: Number(p.execution_generation ?? 0) });
        return this.update(native, { state: "waiting", preview: oneLine(String(p.question ?? "Frage")) });
      case "approval.request":
        this.activity(native, null);
        if (p.prompt_id) this.open.set(native, { kind: "approval", id: p.prompt_id, gen: Number(p.execution_generation ?? 0) });
        return this.update(native, { state: "waiting", preview: oneLine(`Freigabe: ${p.description ?? p.command ?? ""}`), approval: approvalText(p) });
      case "clarify.settled":
      case "approval.settled":
        this.open.delete(native);
        return this.update(native, { state: "running" });
      case "session.title":
      case "session.info": {
        // Hermes named the session (first its instant title, then its title model's): Jeff takes it, unless
        // Alex named the session himself (the registry checks the source). Older Hermes sends session.title,
        // newer Hermes carries the title in session.info (which comes often: only a changed title counts).
        if (!("title" in p) || this.ownTitle.has(native)) return;
        const title = String(p.title ?? "").trim();
        if (title && this.titles.get(native) !== title) this.titles.set(native, title), this.update(native, this.titled(native, title));
        return;
      }
      case "message.complete": {
        this.turning.delete(native);
        this.activity(native, null);
        void this.readTitle(native, e.session_id!);
        const text = ownText(textOf(p.text ?? p.content));
        return this.update(native, { state: "replied", ...(text.trim() ? { preview: oneLine(text) } : {}), lastAnswer: stripNote(text).trim() } as any);
      }
      case "status.update":
        // Hermes' own diagnostics (provider down, retrying in 32 s, gave up): the card shows them.
        if (p.kind === "lifecycle" || p.kind === "warn") return this.update(native, { preview: oneLine(String(p.text ?? "").replace(/;?\s*press esc to stop\.?/i, "")) });
        return;
      case "error":
      case "turn.error":
        this.turning.delete(native);
        this.activity(native, null);
        return this.update(native, { state: "failed", preview: oneLine(String(p.message ?? p.error ?? "Fehler")) });
    }
  }

  private titled(native: string, title: string): Partial<SessionRecord> {
    const prompt = this.prompts.get(native);
    const derived = prompt !== undefined && isPlaceholder(title, prompt);
    // Named by the model: Hermes does not rename it again, so the prompt is no longer needed.
    if (!derived) this.prompts.delete(native);
    return { title, titleSource: derived ? "derived" : "llm" };
  }

  /** After a turn: the title Hermes holds now, in case its event was missed (a reconnect). */
  private async readTitle(native: string, rt: string) {
    if (!this.prompts.has(native)) return;
    const gw = gatewayClient(this.profile);
    // session.title where Hermes has it; else its session list, which carries each session's title.
    const r = await gw.rpc<any>("session.title", { session_id: rt }, 10_000).catch(() => null);
    const row = r ? null : ((await gw.rpc<any>("session.list", { limit: 50 }, 10_000).catch(() => null))?.sessions ?? []).find((x: any) => x.id === native);
    const title = String(r?.title ?? row?.title ?? "").trim();
    if (title && this.update && this.titles.get(native) !== title) this.titles.set(native, title), this.update(native, this.titled(native, title));
  }

  async rename(native: string, title: string) {
    await gatewayClient(this.profile).rpc("session.title", { session_id: await this.runtimeId(native), title }, 10_000);
  }

  private async runtimeId(native: string): Promise<string> {
    const known = this.stored.get(native);
    if (known) return known;
    const r = await gatewayClient(this.profile).rpc<any>("session.resume", { session_id: native });
    const rt = String(r.session_id ?? native);
    this.runtime.set(rt, native);
    this.stored.set(native, rt);
    return rt;
  }

  async start(req: StartRequest, update: (native: string, patch: Partial<SessionRecord>) => void) {
    this.update = update;
    const gw = gatewayClient(this.profile);
    // Only a title Alex (or an agent) chose goes to Hermes: given one, Hermes stores it as the user's and its
    // title model never names the session. Without one, Hermes names it from the first message.
    const named = req.titleSource === "user" && req.title.trim();
    const r = await gw.rpc<any>("session.create", { source: "gui", ...(named ? { title: req.title.trim() } : {}), request_id: crypto.randomUUID() });
    const native = String(r.stored_session_id ?? r.session_id);
    if (!named) this.prompts.set(native, req.prompt);
    const rt = String(r.session_id ?? native);
    this.runtime.set(rt, native);
    this.stored.set(native, rt);
    if (req.slash && isSlash(req.prompt.trim()) && !req.files?.length) return { native, profile: this.profile, slash: await this.runCommand(native, rt, req.prompt.trim(), req.area ?? null) };
    const text = await withFiles(this.profile, rt, req.prompt, req.files);
    // Shown as the first turn at once, before Hermes has stored it (server/hermes/openers.ts).
    setOpener(native, text);
    await gw.submit(rt, text, req.area ?? undefined, req.context);
    return { native, profile: this.profile };
  }

  async command(native: string, text: string, area: string | null): Promise<SlashResult> {
    return this.runCommand(native, await this.runtimeId(native), text.trim(), area);
  }

  /** A slash command, the way Hermes Desktop runs it (web/src/lib/slash.ts). A turn-starting one is submitted
   *  with its expanded message; any other answer is kept as a note in the transcript (server/hermes/commands.ts). */
  private async runCommand(native: string, rt: string, text: string, area: string | null): Promise<SlashResult> {
    const gw = gatewayClient(this.profile);
    const r = await runSlash((m, p, t) => gw.rpc(m, p, t), rt, text);
    const turns = async () => (await this.messages(native, this.profile).catch(() => [])).filter((m) => m.role === "user").length;
    const cmd = text.split("\n")[0].slice(0, 120);
    if (r.kind === "send") {
      if (r.notice) addNote(native, { text: plainOutput(r.notice), cmd, turns: await turns() });
      await gw.submit(rt, r.message, area ?? undefined);
    } else if (r.kind === "note") addNote(native, { text: plainOutput(r.text), bad: r.bad, cmd, turns: await turns() });
    else addNote(native, { text: [r.notice, r.message].filter(Boolean).join("\n"), cmd, turns: await turns() });
    return r;
  }

  /** /btw and /branch: a copy of the session through Hermes' own branch (`session.mutate` operation "branch":
   *  the visible history into a new stored session, the original untouched), then `prompt` as its first turn.
   *  Hermes branches only an idle session; while the original still works (session_busy) the new session
   *  starts fresh with the history so far inside its first message, so the side question never waits. */
  async branch(native: string, o: { title: string; prompt?: string; side: boolean; area: string | null; from?: string }, update: (native: string, patch: Partial<SessionRecord>) => void) {
    this.update = update;
    const gw = gatewayClient(this.profile);
    let child: string | null = null;
    let busy = false;
    for (let i = 0; i < 3 && !child && !busy; i++) {
      // The fences (revision, generation) come with resume; a turn in between moves them: read again.
      const r = await gw.rpc<any>("session.resume", { session_id: native });
      const rt = String(r.session_id ?? native);
      this.runtime.set(rt, native);
      this.stored.set(native, rt);
      if (r.running) {
        busy = true;
        break;
      }
      const m = await gw
        .rpc<any>("session.mutate", { session_id: rt, request_id: crypto.randomUUID(), expected_revision: r.revision, expected_generation: r.execution_generation, operation: "branch", payload: { title: o.title } }, 60_000)
        .catch((e: Error) => ({ err: e.message }));
      if (m?.branched_session_id) child = String(m.branched_session_id);
      else if (/session_busy/.test(m?.err ?? "")) busy = true;
      else if (!/revision_conflict|stale_generation/.test(m?.err ?? "")) throw new Error(m?.err || "Hermes hat die Session nicht kopiert");
    }
    if (!child && !busy) throw new Error("Hermes hat die Session nicht kopiert (sie ändert sich gerade)");
    // A /branch is a full copy to keep working in: only Hermes' own copy will do.
    if (busy && !o.side) throw new Error("Die Session arbeitet gerade. Abzweigen geht, sobald sie fertig ist.");
    let rt: string;
    // Branched or not, the first turn says what it is (the agent is not the main session) and marks where the
    // side question's own chat starts (web/src/lib/btw.ts forkSlice).
    let text = o.prompt?.trim() ? (o.side ? btwFrame(o.from ?? o.title, o.prompt.trim()) : o.prompt) : "";
    if (child) {
      const c = await gw.rpc<any>("session.resume", { session_id: child });
      rt = String(c.session_id ?? child);
    } else {
      const c = await gw.rpc<any>("session.create", { source: "gui", request_id: crypto.randomUUID() });
      child = String(c.stored_session_id ?? c.session_id);
      rt = String(c.session_id ?? child);
      text = historyPrompt(await this.messages(native).catch(() => []), o.from ?? o.title, o.prompt ?? "");
    }
    // Jeff names it (from the question): Hermes' own titles for it are not taken over.
    this.ownTitle.add(child);
    this.runtime.set(rt, child);
    this.stored.set(child, rt);
    if (text.trim()) await gw.submit(rt, text, o.area ?? undefined);
    return { native: child, profile: this.profile, copied: !busy };
  }
  /** Sessions whose title Jeff keeps (side questions, branches): Hermes' title events are ignored for them. */
  private ownTitle = new Set<string>();

  /** The update callback is shared by every session of this harness. `active` = sessions that were running
   *  or waiting when the server stopped: they are resumed once the gateway is up, so their events reach us
   *  again (events carry runtime ids, and those are lost with a restart or reconnect). */
  bind(update: (native: string, patch: Partial<SessionRecord>) => void, active: () => string[] = () => []) {
    this.update = update;
    const gw = gatewayClient(this.profile);
    const resume = () =>
      active().forEach((n) =>
        this.runtimeId(n).catch((e) => {
          console.warn(`[sessions] hermes ${n} not resumed: ${e.message}`);
          update(n, { state: "failed", preview: "Nach einem Neustart nicht wieder aufgenommen" });
        }),
      );
    if (gw.online) resume();
    else {
      const t = setInterval(() => gw.online && (clearInterval(t), resume()), 2000);
      t.unref?.();
    }
    gw.onReconnect(() => setTimeout(resume, 1000));
  }

  async send(native: string, text: string, area: string | null, files?: Upload[], context?: string | null) {
    const rt = await this.runtimeId(native);
    await gatewayClient(this.profile).submit(rt, await withFiles(this.profile, rt, text, files), area ?? undefined, context);
  }

  /** The session's stored messages as Hermes keeps them (tool calls and tool results included). */
  raw: ((native: string, profile?: string) => Promise<RawMsg[]>) | null = null;

  async lastTurn(native: string, profile?: string) {
    if (this.turning.has(native) || this.open.has(native)) return null;
    if (this.raw) {
      const list = await this.raw(native, profile);
      // A turn that started during the read makes it stale.
      if (this.turning.has(native) || this.open.has(native)) return null;
      const t = stateTurn(list);
      return t && { ...t, users: ownRows(list).filter((m) => m.role === "user" && !m.display_kind).length };
    }
    const msgs = await this.messages(native, profile);
    const last = msgs[msgs.length - 1];
    if (!last) return null;
    const users = msgs.filter((m) => m.role === "user").length;
    // Jeff's answer is everything he said since Alex's last message.
    if (last.role === "user") return { ...last, users };
    let i = msgs.length - 1;
    while (i > 0 && msgs[i - 1].role === "assistant") i--;
    return { role: "assistant" as const, text: msgs.slice(i).map((m) => m.text).join("\n\n"), users };
  }

  async stopWorker(native: string, proc: string) {
    await gatewayClient(this.profile).rpc("process.kill", { session_id: await this.runtimeId(native), process_id: proc }, 5_000);
  }

  async workerOutput(native: string, proc: string) {
    const rt = await this.runtimeId(native);
    const r = await gatewayClient(this.profile).rpc<any>("process.list", { session_id: rt }).catch(() => null);
    const p = ((r?.processes ?? []) as any[]).find((x) => x.session_id === proc);
    const output = String(p?.output_tail ?? p?.output_preview ?? "");
    return { running: !!p && p.status !== "exited", output: output.slice(-4000), progress: progressIn(output) };
  }

  waitingFor(native: string) {
    const q = this.open.get(native);
    return q ? (q.kind === "clarify" ? "question" : "approval") : null;
  }

  /** Answers the open question (text) or approval (choice) of a session. */
  async answer(native: string, a: { choice?: string; text?: string }) {
    const q = this.open.get(native);
    if (!q) throw new Error("Die Session wartet gerade auf nichts");
    const rt = await this.runtimeId(native);
    const gw = gatewayClient(this.profile);
    if (q.kind === "approval") await gw.rpc("approval.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, choice: a.choice ?? "deny" });
    else await gw.rpc("clarify.respond", { session_id: rt, execution_generation: q.gen, prompt_id: q.id, answer: a.text ?? "" });
    this.open.delete(native);
  }

  /** The session as just read: its events come under this runtime id (it changes, e.g. when Hermes compacts). */
  private seen(native: string, t: LiveTurn) {
    this.runtime.set(t.rt, native);
    this.stored.set(native, t.rt);
  }

  async steer(native: string, text: () => string | Promise<string>) {
    const gw = gatewayClient(this.profile);
    return steerTurn((m, p, t) => gw.rpc(m, p, t), native, text, { seen: (t) => this.seen(native, t) });
  }

  async stop(native: string) {
    const gw = gatewayClient(this.profile);
    const r = await stopTurn((m, p, t) => gw.rpc(m, p, t), native, (t) => this.seen(native, t));
    this.open.delete(native);
    if (r === "idle") this.turning.delete(native), this.activity(native, null);
    return r;
  }
}
