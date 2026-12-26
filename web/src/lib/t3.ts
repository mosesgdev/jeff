// A T3 Code session in Jeff: its transcript streams from the MacBook (server: /api/sessions/:id/t3/events,
// the agent's SessionEvents) and is shaped like a Hermes chat, so the session page shows both alike.
// Its work (worktree, changed files, PR) comes from /api/sessions/:id/work.
import { useEffect, useMemo, useState } from "react";
import { get, post } from "./api.ts";
import { type Chat, type ChatMsg, type Part } from "./hermes.ts";
import { detail } from "./toolText.ts";
import { t3ErrorText } from "./t3answer.ts";
import { stripAppNote } from "./appNote.ts";
export { answerKey, answersFor, t3ErrorText } from "./t3answer.ts";

export type T3Prompt = { id?: string; question: string; header?: string; options: { label: string; description?: string }[]; multi?: boolean };
type T3State = "running" | "waiting" | "failed" | "done" | "idle";
export type T3Summary = { id: string; host: string; title: string; state: T3State; project: { name: string; path: string } | null; cwd: string | null; branch: string | null; model?: string; link?: string; updatedAt: number; preview?: string; pending?: { session: string; request: string; kind: "approval" | "question" | "secret" } | null; children?: number; /** Why its last turn failed (agent/types.ts), and the automatic change of the account that carries on. */ failure?: { error?: string; cls?: string; code?: string; at?: number }; fallback?: { at: number; text: string } };
export type T3Item =
  | { id: string; kind: "user" | "assistant" | "thinking"; text: string; streaming?: boolean; at: number }
  | { id: string; kind: "tool"; name: string; input?: string; output?: string; status: "running" | "done" | "failed"; at: number }
  | { id: string; kind: "subagent"; title: string; status: "running" | "done" | "failed"; session?: string; result?: string; at: number }
  | { id: string; kind: "approval"; request: string; prompt: string; reason?: string; status: "pending" | "allowed" | "denied" | "closed"; at: number }
  | { id: string; kind: "question"; request: string; questions: string[]; prompts?: T3Prompt[]; answers?: Record<string, string>; status: "pending" | "closed"; at: number }
  | { id: string; kind: "secret"; label: string; reason: string; url?: string; placeholder?: string; fields?: { name: string; label: string; placeholder?: string; secret?: boolean }[]; status: "pending" | "saved" | "declined" | "cancelled"; at: number }
  | { id: string; kind: "notice"; level: "info" | "error"; text: string; at: number }
  | { id: string; kind: "queued"; run: string; text: string; position: number; status: "queued" | "gone"; at: number };
type T3Event = { type: "snapshot"; session: T3Summary | null; items: T3Item[]; live: boolean } | { type: "item"; item: T3Item } | { type: "session"; session: T3Summary } | { type: "live"; live: boolean };

export type T3Work = { cwd: string | null; branch: string | null; base: string | null; files: { path: string; add: number; del: number; status: string }[]; add: number; del: number; untracked: number; pr: { number: number; url: string; state: string; draft: boolean; checks: "pass" | "fail" | "pending" | null } | null };

const oneLine = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 140);

/** A break this long after the agent's own words is waiting (T3 parked the turn until something woke it), not work. */
const IDLE = 2 * 60_000;

/** Items as chat turns: a user line, then everything until the next one as one assistant turn. A turn's time runs from
 *  what opened it to its last item, without the breaks in which T3 waited; a turn whose opening is not in the list
 *  (T3 sends a long thread's last items only) has none and is marked `cut`. */
export function toMsgs(items: T3Item[]): ChatMsg[] {
  const out: ChatMsg[] = [];
  let cur: ChatMsg | null = null;
  /** When the turn (or the last item of it) began; null = its opening is not known. */
  let from: number | null = null;
  let said = false;
  const open = (at: number) => ((cur = null), (from = at || null), (said = false));
  const turn = (at: number, words = false) => {
    if (!cur) out.push((cur = { role: "assistant", text: "", parts: [], ...(from == null ? { cut: true } : { took: 0 }) }));
    if (cur.took != null && from != null && at > from) {
      if (!(said && at - from > IDLE)) cur.took += (at - from) / 1000;
      from = at;
    }
    said = words;
    return cur;
  };
  for (const it of items) {
    if (it.kind === "user") {
      open(it.at);
      out.push({ role: "user", text: stripAppNote(it.text) });
    } else if (it.kind === "notice") {
      open(it.at);
      out.push({ role: "note", text: it.text, bad: it.level === "error" });
    } else if (it.kind === "assistant") {
      const t = turn(it.at, true);
      t.parts!.push({ t: "text", text: it.text, ...(it.at ? { at: it.at } : {}) });
      t.text = t.text ? `${t.text}\n\n${it.text}` : it.text;
    } else if (it.kind === "thinking") turn(it.at).parts!.push({ t: "think", text: it.text });
    // A decided question stays in the transcript as what was decided; an open one is the card below.
    else if (it.kind === "question") {
      if (it.status !== "closed" || !it.answers) continue;
      open(it.at);
      for (const [q, ans] of Object.entries(it.answers)) out.push({ role: "note", text: `Entschieden: ${ans}  ·  ${oneLine(q).slice(0, 90)}` });
    }
    // A secret card stays in the transcript as what became of it (never the value); an open one is the card below.
    else if (it.kind === "secret") {
      if (it.status === "pending") continue;
      open(it.at);
      out.push({ role: "note", text: `${it.status === "saved" ? "Secret gespeichert" : it.status === "declined" ? "Secret abgelehnt" : "Secret-Anfrage geschlossen"}: ${oneLine(it.label).slice(0, 90)}` });
    }
    // T3's own question and secret tools are the cards below, not steps.
    else if (it.kind === "tool" && /^(AskUserQuestion|request_user_input|(mcp__t3-code__)?request_secret)$/i.test(it.name)) continue;
    else if (it.kind === "tool") turn(it.at).parts!.push({ t: "tool", id: it.id, name: it.name, ctx: oneLine(it.input), args: detail(it.input), out: detail(it.output), done: it.status !== "running", failed: it.status === "failed", start: it.at } as Part);
    else if (it.kind === "subagent") turn(it.at).parts!.push({ t: "tool", id: it.id, name: "Subagent", ctx: it.title, out: detail(it.result), done: it.status !== "running", failed: it.status === "failed", start: it.at } as Part);
  }
  return out;
}

export type T3Question = Extract<T3Item, { kind: "question" }>;
export type T3Secret = Extract<T3Item, { kind: "secret" }>;
export type T3Queued = Extract<T3Item, { kind: "queued" }>;
export type T3Session = { queued: T3Queued[]; chat: Chat; summary: T3Summary | null; items: T3Item[]; live: boolean; approval: Extract<T3Item, { kind: "approval" }> | null; question: T3Question | null; secret: T3Secret | null };

export function useT3Session(id: string | null): T3Session | null {
  const [snap, setSnap] = useState<{ summary: T3Summary | null; items: T3Item[]; live: boolean; loaded: boolean; error: string | null }>({ summary: null, items: [], live: false, loaded: false, error: null });
  useEffect(() => {
    setSnap({ summary: null, items: [], live: false, loaded: false, error: null });
    if (!id) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let wait = 2000;
    let dead = false;
    const connect = () => {
      es = new EventSource(`/api/sessions/${encodeURIComponent(id)}/t3/events`);
      es.onmessage = (m) => {
        wait = 2000;
        let e: T3Event;
        try {
          e = JSON.parse(m.data);
        } catch {
          return;
        }
        setSnap((s) => {
          if (e.type === "snapshot") return { summary: e.session, items: e.items, live: e.live, loaded: true, error: null };
          if (e.type === "session") return { ...s, summary: e.session };
          if (e.type === "live") return { ...s, live: e.live };
          const i = s.items.findIndex((x) => x.id === e.item.id);
          const items = i < 0 ? [...s.items, e.item] : s.items.map((x, k) => (k === i ? e.item : x));
          return { ...s, items };
        });
      };
      es.onerror = () => {
        es?.close();
        if (dead) return;
        setSnap((s) => ({ ...s, loaded: true, error: s.items.length ? null : "T3 auf dem MacBook ist gerade nicht erreichbar." }));
        retry = setTimeout(connect, wait);
        wait = Math.min(30_000, wait * 2);
      };
    };
    connect();
    return () => {
      dead = true;
      es?.close();
      if (retry) clearTimeout(retry);
    };
  }, [id]);
  return useMemo(() => {
    if (!id) return null;
    const msgs = toMsgs(snap.items);
    const st = snap.summary?.state;
    const running = [...snap.items].reverse().find((x) => x.kind === "tool" && x.status === "running") as Extract<T3Item, { kind: "tool" }> | undefined;
    const approval = (snap.items.filter((x) => x.kind === "approval" && x.status === "pending").pop() as Extract<T3Item, { kind: "approval" }> | undefined) ?? null;
    const chat: Chat = {
      profile: "t3",
      msgs,
      state: !snap.loaded ? "loading" : st === "running" ? "running" : st === "waiting" ? "needs-you" : "idle",
      status: running ? `${running.name}${running.input ? ` · ${oneLine(running.input).slice(0, 60)}` : ""}` : null,
      error: snap.error,
      questions: [],
      startedAt: null,
      agents: [],
    };
    const question = (snap.items.filter((x) => x.kind === "question" && x.status === "pending").pop() as T3Question | undefined) ?? null;
    const secret = (snap.items.filter((x) => x.kind === "secret" && x.status === "pending").pop() as T3Secret | undefined) ?? null;
    const queued = (snap.items.filter((x) => x.kind === "queued" && x.status === "queued") as T3Queued[]).sort((a, b) => a.position - b.position).map((q) => ({ ...q, text: stripAppNote(q.text) }));
    return { queued, chat, summary: snap.summary, items: snap.items, live: snap.live, approval, question, secret };
  }, [id, snap]);
}

/** The worktree's state; reloads every 20 s while `busy`, else every 2 min, and when `tick` changes. */
export function useT3Work(id: string | null, busy: boolean, tick: unknown): { host: string | null; work: T3Work | null; error: string | null } {
  const [w, setW] = useState<{ host: string | null; work: T3Work | null; error: string | null }>({ host: null, work: null, error: null });
  useEffect(() => {
    if (!id) return;
    let live = true;
    const load = () =>
      get<{ host: string; work: T3Work | null }>(`/api/sessions/${encodeURIComponent(id)}/work`).then(
        (d) => live && setW({ host: d.host, work: d.work, error: null }),
        (e) => live && setW((x) => ({ ...x, error: String(e?.message ?? e) })),
      );
    load();
    const t = setInterval(load, busy ? 20_000 : 120_000);
    return () => ((live = false), clearInterval(t));
  }, [id, busy, tick]);
  return w;
}

export const respondT3 = (id: string, request: string, answers: Record<string, string>) => post(`/api/sessions/${encodeURIComponent(id)}/respond`, { request, answers }).catch((e: Error) => {
    throw new Error(t3ErrorText(e.message));
  });
export const approveT3 = (id: string, request: string, decision: "allow" | "deny") => post(`/api/sessions/${encodeURIComponent(id)}/approve`, { request, decision });
/** A T3 secret card answered from Jeff: the value goes to T3's own secret store and is not kept anywhere here. */
export type SecretVault = { title: string; note?: string; fields?: { name: string; label: string; secret?: boolean }[] };
export const answerSecretT3 = (id: string, item: string, answer: { secret: string } | { values: Record<string, string> } | { decline: true }, vault?: SecretVault) =>
  post<{ ok: true; vault?: { id: string } | { error: string } }>(`/api/sessions/${encodeURIComponent(id)}/secret`, { item, answer, ...(vault ? { vault } : {}) });
/** Withdraws a message that still waits in a T3 thread's queue. */
export const unqueueT3 = (id: string, run: string) => post(`/api/sessions/${encodeURIComponent(id)}/unqueue`, { run });
