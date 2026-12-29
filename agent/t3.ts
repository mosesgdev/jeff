// T3 Code adapter for Sessions (Jeff fork, 03.12.). Runs on the machine where T3 runs.
//
// How it talks to T3 (verified against T3 Code 0.1.14-nightly, orchestration protocol 2):
//   - Port: ~/.t3/userdata/server-runtime.json ({ origin }), written by the running server.
//   - Auth: a bearer session from T3's own CLI (`t3 auth session issue`, scopes orchestration:read +
//     orchestration:operate, 12 h). It lives only in this process' memory and is issued again when it ends.
//   - Live: the WebSocket the T3 web client uses, ws://<origin>/ws?orchestrationProtocol=2. Frames are JSON:
//     {_tag:"Request", id, tag, payload, headers} out; {_tag:"Chunk", requestId, values} (answer each with
//     {_tag:"Ack"}), {_tag:"Exit", requestId, exit} and a {_tag:"Pong"} heartbeat in.
//       orchestration.subscribeShell   every thread and project, then each change
//       orchestration.subscribeThread  one thread: a snapshot, then its events (messages, tool calls, subagents, requests)
//       orchestration.dispatchCommand  runtime-request.respond (approval), thread.stop
//       secrets.answerRequest          a secret card: { threadId, turnItemId, answer: save | decline }
//     subscribeThread's snapshot is bounded (about the last 70 items, `hasMoreHistory`): the whole transcript comes from
//     GET /api/orchestration/threads/<id>/transcript (read-only, T3 refuses more than 50 MB).
//   - Send: `t3 thread send <id> -` (queues as the next turn), the documented way and what the bridges use.
//   - Fallback while the socket is down: `t3 thread list` / `t3 thread show`, polled.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { sessionId, type SessionAdapter, type SessionEvent, type SessionItem, type SessionState, type SessionSummary } from "./types.ts";

export interface T3Options {
  id?: string;
  /** Label of the machine for the UI. */
  host?: string;
  /** T3's data directory (default ~/.t3). */
  home?: string;
  bin?: string;
}

type Json = any;
type Stream = { tag: string; payload: Json; onValue: (v: Json) => void; rid?: string };

const LIVE = new Set(["queued", "preparing", "starting", "running", "waiting"]);
const POLL_MS = 5000;
const ms = (iso: unknown) => (typeof iso === "string" ? Date.parse(iso) || 0 : 0);
const short = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** T3's questions as Jeff shows them. Each keeps T3's own id (since T3 0.0.45 answers are keyed by it,
 *  e.g. "0"); a question without one gets its position, as T3 numbers them. */
export function questionPrompts(qs: Json[]) {
  return (qs ?? []).map((q: Json, index: number) => ({
    id: String(q?.id ?? index),
    question: String(q?.question ?? q?.text ?? q?.header ?? ""),
    header: q?.header ? String(q.header) : undefined,
    multi: !!q?.multiSelect,
    options: ((q?.options ?? []) as Json[]).map((o) => ({ label: String(o?.label ?? o), description: o?.description ? String(o.description) : undefined })),
  }));
}

/** Answers keyed the way T3 wants them: by question id. A key that is a question's text (older Jeff clients,
 *  installed iPhone builds) becomes that question's id. Questions unknown: keys go by position ("0", "1", …). */
export function keyAnswers(qs: Json[] | null | undefined, answers: Record<string, string>): Record<string, string> {
  const ps = questionPrompts(qs ?? []);
  const out: Record<string, string> = {};
  Object.entries(answers).forEach(([k, v], i) => {
    const hit = ps.find((p) => p.id === k) ?? ps.find((p) => p.question === k) ?? ps.find((p) => p.question.trim() === k.trim() || p.header === k);
    out[hit ? hit.id : ps.length ? k : /^\d+$/.test(k) ? k : String(i)] = v;
  });
  return out;
}

/** T3's refusals in Jeff's words. */
export function t3Error(e: unknown): Error {
  const m = (e as Error)?.message ?? String(e);
  if (/answer each question/i.test(m)) return new Error("Bitte jede Frage beantworten");
  return e instanceof Error ? e : new Error(m);
}

export function t3Adapter(opts: T3Options = {}): SessionAdapter {
  const id = opts.id ?? "t3";
  const host = opts.host ?? hostname().replace(/\.local$/, "");
  const home = opts.home ?? process.env.T3CODE_HOME ?? join(homedir(), ".t3");
  const bin = opts.bin ?? process.env.T3_BIN ?? join(home, "bin", "t3");
  const log = (...a: unknown[]) => console.log(new Date().toISOString(), `sessions[${id}]`, ...a);

  // ---- T3's CLI ----
  function cli(args: string[], input?: string, timeout = 120_000): Promise<string> {
    return new Promise((ok, no) => {
      const p = execFile(bin, args, { maxBuffer: 32 * 1024 * 1024, timeout }, (err, stdout, stderr) =>
        // Never put stdout into an error: for `auth session issue` it is the token.
        err ? no(new Error(`t3 ${args.slice(0, 2).join(" ")}: ${stderr.trim().split("\n").filter((l) => !/trust settings|codesign/.test(l)).slice(-2).join(" ") || `exit ${err.code ?? "?"}`}`)) : ok(stdout),
      );
      if (input != null) p.stdin?.end(input);
    });
  }
  const cliJson = async (args: string[], input?: string) => JSON.parse(await cli([...args, "--json"], input));

  // ---- live connection ----
  let ws: WebSocket | null = null;
  let open = false;
  let closed = false;
  let token: { value: string; until: number } | null = null;
  let nextRid = 1;
  let retry = 0;
  let timer: NodeJS.Timeout | null = null;
  const calls = new Map<string, { ok: (v: Json) => void; no: (e: Error) => void }>();
  const streams = new Set<Stream>();
  const listeners = new Set<() => void>();
  const liveSubs = new Set<(live: boolean) => void>();
  let changeTimer: NodeJS.Timeout | null = null;
  const changed = () => {
    changeTimer ??= setTimeout(() => {
      changeTimer = null;
      for (const f of listeners) f();
    }, 250);
  };

  const origin = (): string | null => {
    try {
      return JSON.parse(readFileSync(join(home, "userdata", "server-runtime.json"), "utf8")).origin ?? null;
    } catch {
      return null;
    }
  };
  let envId: string | null = null;
  const environment = () => {
    if (envId == null) {
      const f = join(home, "userdata", "environment-id");
      envId = existsSync(f) ? readFileSync(f, "utf8").trim() : "";
    }
    return envId;
  };

  async function bearer(): Promise<string> {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const out = await cli(["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--ttl", "12h", "--label", "Jeff app sessions", "--token-only"], undefined, 60_000);
    const value = out.trim().split("\n").pop() ?? "";
    if (value.length < 20) throw new Error("t3 auth session issue gave no token");
    token = { value, until: Date.now() + 12 * 3600_000 };
    return value;
  }

  function setOpen(v: boolean) {
    if (open === v) return;
    open = v;
    for (const f of liveSubs) f(v);
    changed();
  }

  function startStream(s: Stream) {
    if (!ws || !open) return;
    s.rid = String(nextRid++);
    ws.send(JSON.stringify({ _tag: "Request", id: s.rid, tag: s.tag, payload: s.payload, headers: [] }));
  }

  async function connect() {
    if (closed || ws) return;
    const at = origin();
    if (!at) return again("T3 is not running");
    let auth: string;
    try {
      auth = await bearer();
    } catch (e) {
      return again((e as Error).message);
    }
    if (closed || ws) return;
    const sock = new WebSocket(`${at.replace(/^http/, "ws")}/ws?orchestrationProtocol=2`, { headers: { Authorization: `Bearer ${auth}` }, maxPayload: 256 * 1024 * 1024 });
    ws = sock;
    sock.on("open", () => {
      retry = 0;
      log("live", at);
      setOpen(true);
      for (const s of streams) startStream(s);
    });
    sock.on("message", (raw) => {
      let m: Json;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      for (const x of Array.isArray(m) ? m : [m]) onFrame(x);
    });
    sock.on("unexpected-response", (_req, res) => {
      if (res.statusCode === 401 || res.statusCode === 403) token = null; // revoked or expired: issue a new one
      res.resume();
      sock.terminate();
    });
    sock.on("error", () => {});
    sock.on("close", () => {
      if (ws !== sock) return;
      ws = null;
      setOpen(false);
      for (const c of calls.values()) c.no(new Error("T3 connection lost"));
      calls.clear();
      again("socket closed");
    });
  }
  function again(why: string) {
    if (closed || timer) return;
    const wait = Math.min(30_000, 1000 * 2 ** Math.min(retry++, 5));
    if (retry === 1 || retry % 10 === 0) log(`not live (${why}); retry in ${wait / 1000}s`);
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, wait);
  }

  function onFrame(x: Json) {
    if (x?._tag === "Chunk") {
      ws?.send(JSON.stringify({ _tag: "Ack", requestId: x.requestId }));
      for (const s of streams) if (s.rid === x.requestId) for (const v of x.values ?? []) s.onValue(v);
    } else if (x?._tag === "Exit") {
      const c = calls.get(x.requestId);
      if (c) {
        calls.delete(x.requestId);
        if (x.exit?._tag === "Success") c.ok(x.exit.value);
        else c.no(new Error(failureText(x.exit)));
      }
      // A stream that ends (thread deleted, server restarting) starts again with the next connect.
      for (const s of streams) if (s.rid === x.requestId) s.rid = undefined;
    } else if (x?._tag === "Defect" || x?._tag === "ClientProtocolError") {
      log("protocol error", JSON.stringify(x).slice(0, 300));
    }
  }
  function failureText(exit: Json): string {
    const first = Array.isArray(exit?.cause) ? exit.cause[0] : exit?.cause;
    const e = first?.error ?? first?.defect ?? first;
    return String(e?.message ?? e?.detail ?? e?._tag ?? "T3 refused the request");
  }

  function call(tag: string, payload: Json): Promise<Json> {
    return new Promise((ok, no) => {
      if (!ws || !open) return no(new Error("T3 ist gerade nicht live verbunden"));
      const rid = String(nextRid++);
      const t = setTimeout(() => calls.delete(rid) && no(new Error("T3 antwortet nicht")), 30_000);
      calls.set(rid, { ok: (v) => (clearTimeout(t), ok(v)), no: (e) => (clearTimeout(t), no(e)) });
      ws.send(JSON.stringify({ _tag: "Request", id: rid, tag, payload, headers: [] }));
    });
  }
  function stream(tag: string, payload: Json, onValue: (v: Json) => void): () => void {
    const s: Stream = { tag, payload, onValue };
    streams.add(s);
    startStream(s);
    return () => {
      streams.delete(s);
      if (s.rid && ws && open) ws.send(JSON.stringify({ _tag: "Interrupt", requestId: s.rid }));
    };
  }

  // ---- the list: T3's "shell" (all threads and projects), kept current by the stream ----
  const threads = new Map<string, Json>();
  const projects = new Map<string, Json>();
  stream("orchestration.subscribeShell", {}, (v) => {
    if (v.kind === "snapshot") {
      if (v.resolvedRepositoryIdentityRoots) {
        // A refresh after T3 resolved repository identities: only the changed projects, no threads. Merge.
        for (const p of v.snapshot.projects) projects.set(p.id, p);
      } else {
        // The authoritative snapshot (first frame, and again after each reconnect): replaces what we hold.
        projects.clear();
        threads.clear();
        for (const p of v.snapshot.projects) projects.set(p.id, p);
        for (const t of v.snapshot.threads) threads.set(t.id, t);
      }
    } else if (v.kind === "thread.updated") {
      if (v.location === "active") threads.set(v.thread.id, v.thread);
      else threads.delete(v.thread.id);
    } else if (v.kind === "thread.removed") threads.delete(v.threadId);
    else if (v.kind === "project.updated") projects.set(v.project.id, v.project);
    else if (v.kind === "project.removed") projects.delete(v.projectId);
    else return;
    changed();
  });

  const isSub = (t: Json) => t.lineage?.relationshipToParent === "subagent";
  const stateOf = (t: Json): SessionState => {
    if (t.pendingRuntimeRequest && t.pendingRuntimeRequest.blocking !== false) return "waiting";
    if (t.activeRunId || t.activityRunStatus || LIVE.has(t.status)) return "running";
    // Between turns T3 still works when it awaits something that will wake it: a PR watch until merge, a
    // monitor, another thread. The shell then says "completed", but T3's own status is "waiting" (on that,
    // not on Alex). Only a pendingRuntimeRequest (above) needs him.
    if (t.blockedOnThreadWait || (t.pendingBackgroundTasks ?? []).some((b: Json) => b?.awaited)) return "running";
    if (t.status === "failed") return "failed";
    return t.status === "idle" ? "idle" : "done";
  };
  // A secret (or link) card is "userOnly": only Alex can answer it, in its own card, never as an approval.
  const pendingKind = (r: Json) => (r.userOnly ? "secret" : r.kind === "user_input" ? "question" : "approval") as "question" | "approval" | "secret";

  function summary(t: Json): SessionSummary {
    const p = projects.get(t.projectId);
    let state = stateOf(t);
    let pending = t.pendingRuntimeRequest ? { session: sessionId(id, t.id), request: t.pendingRuntimeRequest.id, kind: pendingKind(t.pendingRuntimeRequest) } : null;
    let children = 0;
    // A sub-session that works or waits for an answer shows on the session that started it.
    for (const c of threads.values()) {
      if (!isSub(c) || c.lineage.rootThreadId !== t.id || c.deletedAt) continue;
      const cs = stateOf(c);
      if (cs === "running" || cs === "waiting") children++;
      if (cs === "waiting" && !pending) {
        pending = { session: sessionId(id, c.id), request: c.pendingRuntimeRequest.id, kind: pendingKind(c.pendingRuntimeRequest) };
        state = "waiting";
      }
    }
    const env = environment();
    return {
      id: sessionId(id, t.id),
      harness: "t3",
      host,
      title: t.title || "Ohne Titel",
      state,
      project: p ? { name: p.title, path: p.workspaceRoot } : null,
      cwd: t.worktreePath ?? p?.workspaceRoot ?? null,
      branch: t.branch ?? null,
      model: t.modelSelection?.model,
      link: env ? `t3-thread://v2/${env}/${t.id}` : undefined,
      updatedAt: Math.max(ms(t.updatedAt), ms(t.latestUserMessageAt)),
      preview: t.latestVisibleMessage?.text ? short(String(t.latestVisibleMessage.text).replace(/\s+/g, " ")) : t.lastError ? short(String(t.lastError)) : undefined,
      pending,
      ...(t.lineage?.sideChat && t.lineage.parentThreadId ? { parent: sessionId(id, t.lineage.parentThreadId), side: true } : {}),
      ...(t.settledOverride === "settled" || (t.settledOverride !== "active" && t.settledAt) ? { settled: true } : {}),
      children: children || undefined,
      ...(state === "failed"
        ? {
            failure: {
              error: t.lastError ? short(String(t.lastError)) : undefined,
              cls: t.lastErrorClass ?? undefined,
              code: t.lastErrorCode ?? undefined,
              run: t.latestRunId ?? undefined,
              runStartedAt: ms(t.latestRunStartedAt) || undefined,
              at: ms(t.latestRunCompletedAt) || ms(t.updatedAt),
              provider: t.modelSelection?.instanceId ?? t.providerInstanceId ?? undefined,
            },
          }
        : {}),
    };
  }

  // Fallback list: T3's CLI, per project we saw last (or the project folders the caller knows).
  let polled: { at: number; rows: SessionSummary[] } | null = null;
  async function listByCli(): Promise<SessionSummary[]> {
    if (polled && Date.now() - polled.at < POLL_MS) return polled.rows;
    const rows: SessionSummary[] = [];
    for (const p of projects.values()) {
      const list: Json[] = await cliJson(["thread", "list", "--project", p.id]).catch(() => []);
      for (const t of Array.isArray(list) ? list : []) {
        rows.push({
          id: sessionId(id, t.threadId),
          harness: "t3",
          host,
          title: t.title || "Ohne Titel",
          state: t.pendingRequestCount ? "waiting" : LIVE.has(t.status) ? "running" : t.status === "failed" ? "failed" : t.status === "idle" ? "idle" : "done",
          project: { name: p.title, path: p.workspaceRoot },
          cwd: t.worktreePath ?? p.workspaceRoot,
          branch: t.branch ?? null,
          model: t.model,
          link: t.link,
          updatedAt: ms(t.updatedAt),
        });
      }
    }
    polled = { at: Date.now(), rows };
    return rows;
  }

  // ---- the questions behind each request (to key answers by T3's question ids) ----
  const asked = new Map<string, Json[]>();
  function remember(request: string, qs: Json[]) {
    asked.delete(request);
    asked.set(request, qs);
    if (asked.size > 200) asked.delete(asked.keys().next().value!);
  }
  /** One look at the thread for a request's questions, when no follow has seen them yet. */
  function questionsOf(native: string, request: string): Promise<Json[] | null> {
    if (!open) return Promise.resolve(null);
    return new Promise((ok) => {
      let off: (() => void) | null = null;
      let fin = false;
      const done = (v: Json[] | null) => {
        if (fin) return;
        fin = true;
        clearTimeout(t);
        queueMicrotask(() => off?.());
        ok(v);
      };
      const t = setTimeout(() => done(null), 5000);
      off = stream("orchestration.subscribeThread", { threadId: native, acceptBoundedSnapshot: true }, (v) => {
        if (v.kind !== "snapshot") return;
        const p = v.projection;
        const it = (p.visibleTurnItems ?? []).map((r: Json) => r.item).find((i: Json) => i?.type === "user_input_request" && i.requestId === request);
        const qs = (it?.questions ?? (p.runtimeRequests ?? []).find((r: Json) => r.id === request)?.questions ?? null) as Json[] | null;
        if (qs?.length) remember(request, qs);
        done(qs?.length ? qs : null);
      });
    });
  }

  // ---- one thread's transcript ----
  function toItem(i: Json, requests: Map<string, Json>): SessionItem | null {
    const at = ms(i.startedAt) || ms(i.updatedAt);
    const status = i.status === "failed" ? "failed" : i.status === "completed" || i.completedAt ? "done" : "running";
    switch (i.type) {
      case "user_message":
        return { id: i.id, kind: "user", text: i.text ?? "", at };
      case "assistant_message":
        return { id: i.id, kind: "assistant", text: i.text ?? "", streaming: !!i.streaming, at };
      case "reasoning":
        return { id: i.id, kind: "thinking", text: i.text ?? "", streaming: !!i.streaming, at };
      case "proposed_plan":
        return { id: i.id, kind: "assistant", text: i.markdown ?? "", streaming: !!i.streaming, at };
      case "command_execution":
        return { id: i.id, kind: "tool", name: "Befehl", input: i.input, output: i.output, status: i.outputIndicatesFailure || (i.exitCode ?? 0) !== 0 ? "failed" : status, at };
      case "file_change":
        return { id: i.id, kind: "tool", name: "Datei", input: `${i.fileName}${i.additions != null || i.deletions != null ? `  +${i.additions ?? 0} −${i.deletions ?? 0}` : ""}`, status, at };
      case "file_search":
        return { id: i.id, kind: "tool", name: "Suche", input: i.pattern ?? "", status, at };
      case "web_search":
        return { id: i.id, kind: "tool", name: "Websuche", input: (i.patterns ?? []).join(", "), status, at };
      case "dynamic_tool":
        return { id: i.id, kind: "tool", name: i.toolName ?? i.title ?? "Werkzeug", input: typeof i.input === "string" ? i.input : i.input == null ? undefined : short(JSON.stringify(i.input), 2000), status, at };
      case "todo_list":
        return { id: i.id, kind: "tool", name: "Plan", input: (i.steps ?? []).map((s: Json) => `${s.status === "completed" ? "✓" : s.status === "in_progress" || s.status === "inProgress" ? "›" : "·"} ${s.step ?? s.text ?? s.title ?? ""}`).join("\n"), status, at };
      case "subagent":
        return { id: i.id, kind: "subagent", title: i.title ?? short(i.prompt ?? "Subagent", 90), status, session: i.childThreadId ? sessionId(id, i.childThreadId) : undefined, result: i.result ?? i.progress ?? undefined, at };
      case "approval_request": {
        const r = requests.get(i.requestId);
        const st = !r || r.status === "pending" ? (r ? "pending" : status === "running" ? "pending" : "closed") : r.decision === "decline" || r.decision === "cancel" ? "denied" : r.decision ? "allowed" : "closed";
        return { id: i.id, kind: "approval", request: i.requestId, prompt: i.prompt ?? i.title ?? i.requestKind ?? "Freigabe", reason: i.reason, status: st, at };
      }
      case "user_input_request": {
        const r = requests.get(i.requestId);
        const qs = (i.questions ?? []) as Json[];
        if (i.requestId && qs.length) remember(i.requestId, qs);
        const prompts = questionPrompts(qs);
        return { id: i.id, kind: "question", request: i.requestId, questions: prompts.map((p) => p.question), prompts, answers: r?.answers ?? undefined, status: r?.status === "pending" || (!r && status === "running") ? "pending" : "closed", at };
      }
      case "secret_request": {
        const fields = Array.isArray(i.fields) ? (i.fields as Json[]).map((f) => ({ name: String(f.name), label: String(f.label ?? f.name), placeholder: f.placeholder ? String(f.placeholder) : undefined, secret: f.secret === false ? false : undefined })) : undefined;
        const st = ["pending", "saved", "declined", "cancelled"].includes(i.secretStatus) ? i.secretStatus : "cancelled";
        return { id: i.id, kind: "secret", label: String(i.label ?? "Secret"), reason: String(i.reason ?? ""), url: typeof i.url === "string" ? i.url : undefined, placeholder: i.placeholder ? String(i.placeholder) : undefined, fields, status: st, at };
      }
      case "error":
        return { id: i.id, kind: "notice", level: "error", text: i.failure?.message ?? i.failure?.detail ?? "Fehler", at };
      case "system_notice":
      case "run_interrupt_result":
        return { id: i.id, kind: "notice", level: i.level === "error" ? "error" : "info", text: i.message ?? "", at };
      case "compaction":
        return { id: i.id, kind: "notice", level: "info", text: "Kontext zusammengefasst", at };
      default:
        return null; // checkpoints, handoffs, the stop request (its result shows) and cards T3 only answers itself
    }
  }

  function followLive(native: string, emit: (e: SessionEvent) => void): () => void {
    const requests = new Map<string, Json>();
    const raw = new Map<string, Json>(); // turn items by id, to rebuild one when its request changes
    // Queued messages: a run waiting its turn (status "queued"), its text in the user message it names.
    const runs = new Map<string, Json>();
    const texts = new Map<string, string>();
    const shown = new Set<string>();
    const queued = (r: Json): SessionItem | null => {
      const text = texts.get(r.userMessageId);
      return r.status === "queued" && text != null ? { id: `queued:${r.id}`, kind: "queued", run: r.id, text, position: r.queuePosition ?? r.ordinal ?? 0, status: "queued", at: ms(r.requestedAt) } : null;
    };
    const runChanged = (r: Json) => {
      const it = queued(r);
      if (it) (shown.add(r.id), emit({ type: "item", item: it }));
      else if (shown.delete(r.id)) emit({ type: "item", item: { id: `queued:${r.id}`, kind: "queued", run: r.id, text: "", position: 0, status: "gone", at: 0 } });
    };
    const self = () => {
      const t = threads.get(native);
      return t ? summary(t) : null;
    };
    const stop = stream("orchestration.subscribeThread", { threadId: native, acceptBoundedSnapshot: true }, (v) => {
      if (v.kind === "snapshot") {
        const p = v.projection;
        requests.clear();
        raw.clear();
        runs.clear();
        texts.clear();
        shown.clear();
        for (const m of p.messages ?? []) if (m.role === "user") texts.set(m.id, String(m.text ?? ""));
        for (const r of p.runs ?? []) runs.set(r.id, r);
        for (const r of p.runtimeRequests ?? []) requests.set(r.id, r);
        const rows = [...(p.visibleTurnItems ?? [])].sort((a: Json, b: Json) => a.position - b.position);
        const items: SessionItem[] = [];
        for (const row of rows) {
          if (!row.item) continue;
          raw.set(row.item.id, row.item);
          const it = toItem(row.item, requests);
          if (it) items.push(it);
        }
        for (const r of runs.values()) {
          const it = queued(r);
          if (it) (shown.add(r.id), items.push(it));
        }
        emit({ type: "snapshot", session: self(), items, live: true, more: !!v.hasMoreHistory });
      } else if (v.kind === "event") {
        const e = v.event;
        if (e.type === "turn-item.updated" && e.payload?.threadId === native) {
          raw.set(e.payload.id, e.payload);
          const it = toItem(e.payload, requests);
          if (it) emit({ type: "item", item: it });
        } else if ((e.type === "run.created" || e.type === "run.updated") && e.payload?.threadId === native) {
          runs.set(e.payload.id, e.payload);
          runChanged(e.payload);
        } else if (e.type === "message.updated" && e.payload?.threadId === native && e.payload.role === "user") {
          texts.set(e.payload.id, String(e.payload.text ?? ""));
          for (const r of runs.values()) if (r.userMessageId === e.payload.id) runChanged(r);
        } else if (e.type === "runtime-request.updated") {
          requests.set(e.payload.id, e.payload);
          for (const i of raw.values()) {
            if (i.requestId !== e.payload.id) continue;
            const it = toItem(i, requests);
            if (it) emit({ type: "item", item: it });
          }
        }
      }
    });
    // Title, state and pending request come from the list stream.
    let last = "";
    const onList = () => {
      const s = self();
      const key = JSON.stringify(s);
      if (s && key !== last) emit({ type: "session", session: s });
      last = key;
    };
    listeners.add(onList);
    return () => {
      stop();
      listeners.delete(onList);
    };
  }

  /** `t3 thread show`, every 5 s: messages only, no tool calls. */
  function followPolled(native: string, emit: (e: SessionEvent) => void): () => void {
    let on = true;
    let last = "";
    const tick = async () => {
      if (!on) return;
      try {
        const d = await cliJson(["thread", "show", native, "--messages", "40"]);
        const items: SessionItem[] = (d.messages ?? []).map((m: Json, n: number) => ({ id: `poll-${n}`, kind: m.role === "assistant" ? "assistant" : "user", text: m.text ?? "", at: 0 }));
        if (d.error) items.push({ id: "poll-error", kind: "notice", level: "error", text: String(d.error), at: 0 });
        const key = JSON.stringify([d.thread?.status, d.thread?.pendingRequestCount, items]);
        if (key !== last) {
          last = key;
          const t = threads.get(native);
          emit({ type: "snapshot", session: t ? summary(t) : null, items, live: false, more: true });
        }
      } catch (e) {
        if (!last) emit({ type: "snapshot", session: null, items: [{ id: "poll-error", kind: "notice", level: "error", text: (e as Error).message, at: 0 }], live: false });
        last = "error";
      }
      if (on) setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      on = false;
    };
  }

  /** The whole thread through T3's transcript endpoint; a T3 without it: the bounded snapshot, `complete: false`. */
  async function transcript(native: string): Promise<{ items: SessionItem[]; complete: boolean }> {
    const at = origin();
    if (!at || !open) throw new Error("T3 läuft nicht");
    for (let i = 0; ; i++) {
      const r = await fetch(`${at}/api/orchestration/threads/${encodeURIComponent(native)}/transcript`, { headers: { Authorization: `Bearer ${await bearer()}`, "x-t3-orchestration-protocol": "2" }, signal: AbortSignal.timeout(15_000) });
      if (r.ok) {
        const d = (await r.json()) as Json;
        const items = ((d.items ?? []) as Json[]).map((row) => row?.item && toItem(row.item, new Map())).filter((x): x is SessionItem => !!x);
        return { items, complete: true };
      }
      if (r.status === 401 && i === 0) {
        token = null;
        continue;
      }
      const why = await r.text().catch(() => "");
      if (/thread_not_found/.test(why)) throw new Error("T3 kennt den Thread nicht mehr");
      if (r.status !== 404 && !/thread_transcript_too_large/.test(why)) throw new Error(`T3-Verlauf: HTTP ${r.status}`);
      return new Promise((ok, no) => {
        let off: (() => void) | null = null;
        const t = setTimeout(() => (off?.(), no(new Error("T3 hat den Verlauf nicht rechtzeitig gegeben"))), 15_000);
        off = followLive(native, (e) => {
          if (e.type !== "snapshot") return;
          clearTimeout(t);
          queueMicrotask(() => off?.());
          ok({ items: e.items, complete: !e.more });
        });
      });
    }
  }

  void connect();

  return {
    id,
    transcript,
    harness: "t3",
    live: () => open,
    async list() {
      // Socket down: ask the CLI, for the projects seen while it was up. Never connected: nothing to show yet.
      if (!open && projects.size) return listByCli();
      return [...threads.values()]
        .filter((t) => !isSub(t) && !t.lineage?.workflowStep && !t.deletedAt && !t.archivedAt)
        .map(summary)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    watch(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    follow(native, onEvent) {
      // Live while the socket is up; polled while it is down. Switches both ways on its own.
      let stop = open ? followLive(native, onEvent) : followPolled(native, onEvent);
      const flip = (live: boolean) => {
        stop();
        onEvent({ type: "live", live });
        stop = live ? followLive(native, onEvent) : followPolled(native, onEvent);
      };
      liveSubs.add(flip);
      return () => {
        liveSubs.delete(flip);
        stop();
      };
    },
    async send(native, text) {
      if (!text.trim()) throw new Error("Die Nachricht ist leer");
      await cli(["thread", "send", native, "-", "--json"], text);
    },
    async approve(native, request, decision) {
      await call("orchestration.dispatchCommand", { type: "runtime-request.respond", commandId: randomUUID(), threadId: native, requestId: request, decision: decision === "allow" ? "accept" : "decline" });
    },
    async respond(native, request, answers) {
      const qs = asked.get(request) ?? (await questionsOf(native, request));
      await call("orchestration.dispatchCommand", { type: "runtime-request.respond", commandId: randomUUID(), threadId: native, requestId: request, answers: keyAnswers(qs, answers) }).catch((e) => {
        throw t3Error(e);
      });
    },
    async act(native, a) {
      const base = { commandId: randomUUID(), threadId: native };
      const cmd =
        a.type === "settle" ? { type: "thread.settle", ...base }
        : a.type === "unsettle" ? { type: "thread.unsettle", ...base, reason: "user" }
        : a.type === "archive" ? { type: "thread.archive", ...base }
        : a.type === "unarchive" ? { type: "thread.unarchive", ...base }
        : a.type === "visit" ? { type: "thread.visit", ...base, visitedAt: new Date().toISOString(), opened: true }
        : "until" in a ? { type: "thread.snooze", ...base, snoozedUntil: new Date(a.until).toISOString() }
        : null;
      if (!cmd) throw new Error("unbekannte Aktion");
      await call("orchestration.dispatchCommand", cmd);
    },
    async fork(native, o) {
      // As T3's own "Side chat" button (EnvironmentCommands.forkSideChat) and "Fork": a new thread id, copied
      // from the source's latest stable point.
      const target = randomUUID();
      await call("orchestration.dispatchCommand", { type: "thread.fork", commandId: randomUUID(), createdBy: "user", creationSource: "web", sourceThreadId: native, targetThreadId: target, sourcePoint: { type: "latest_stable" }, ...(o.side ? { sideChat: true } : {}), ...(o.title ? { title: o.title.slice(0, 120) } : {}) });
      return target;
    },
    async unqueue(native, run) {
      await call("orchestration.dispatchCommand", { type: "queued-run.cancel", commandId: randomUUID(), threadId: native, runId: run });
    },
    async secret(native, item, answer) {
      // T3 keeps the value in its own secret store and hands the agent only a one-use reference.
      const a = "decline" in answer ? { type: "decline" } : "values" in answer ? { type: "save", values: answer.values } : { type: "save", secret: answer.secret };
      await call("secrets.answerRequest", { threadId: native, turnItemId: item, answer: a });
    },
    async stop(native) {
      await call("orchestration.dispatchCommand", { type: "thread.stop", commandId: randomUUID(), threadId: native });
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    },
  };
}
