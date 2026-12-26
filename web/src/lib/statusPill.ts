// The status pill above a session's composer (views/chat/StatusPill.tsx, DESIGN.md "Status-Pille"): what is going on
// in this session, as a list of states with the most urgent one first. Only that one stands on the pill, the others
// are in its details. The iPhone keeps the same order and words (ios/Jeff/Core/StatusPill.swift).
//
// Order: Limit erreicht → an Unter-Session needs Alex → the agent works → it waits for Unter-Sessions → batch work runs
// on in the background → messages wait in the queue → the branch changed. What Alex has to answer himself (a question,
// an approval, a secret) is a card in the chat and never repeated here. Only real data: a source that says nothing
// gives no state.
import { isRateLimit, parseReset } from "../../../agent/limit.ts";
import { ownKind, wordOf } from "./homeStatus.ts";
import type { Session } from "./sessions.ts";
import type { T3Item, T3Queued, T3Summary, T3Work } from "./t3.ts";
import { activityWord } from "./working.ts";

/** Something this session waits for: an Unter-Session (`id` opens it) or a subagent inside its turn. */
export type PillTask = { key: string; id?: string; title: string; since: number | null; need?: string };
export type PillState =
  | { k: "limit"; reset: number | null; text: string }
  | { k: "need"; tasks: PillTask[] }
  | { k: "work"; word: string; on?: string; since: number | null }
  | { k: "wait"; tasks: PillTask[]; since: number | null }
  | { k: "background"; workers: { id: string; label: string; startedAt: number }[]; since: number | null }
  | { k: "queue"; messages: { id: string; run: string; text: string }[] }
  | { k: "branch"; from: string; to: string };
export type PillKind = PillState["k"];

const ORDER: PillKind[] = ["limit", "need", "work", "wait", "background", "queue", "branch"];

export type PillInput = {
  /** A real turn of the agent runs (homeStatus.ts chatActivity). */
  turn: boolean;
  /** What it does right now: Hermes' live status or T3's running tool ("Befehl · pnpm test"). */
  status?: string | null;
  /** When that turn started, if known. */
  since?: number | null;
  /** The turn is over and only waits to be woken (T3 parks it): nothing is being thought. */
  parked?: boolean;
  /** Its last words are finished and no tool runs: with Unter-Sessions still running it waits for those. */
  spoke?: boolean;
  tasks?: PillTask[];
  background?: { id: string; label: string; startedAt: number }[];
  queue?: { id: string; run: string; text: string }[];
  limit?: { reset: number | null; text: string } | null;
  branch?: { from: string; to: string } | null;
};

/** Tools that only wait for a sub-task: while one runs, the session waits, it does not work. */
const WAITS = /^(delegate_task|task_status|t3_thread_wait|wait_agent|wait|agent|task|subagent)$/i;
const toolOf = (status?: string | null) => (status ?? "").split(" · ")[0].split("__").pop()!.trim();

/** Every state of the session, the most urgent first; empty = no pill. */
export function pillStates(x: PillInput): PillState[] {
  const out: PillState[] = [];
  const tasks = x.tasks ?? [];
  const need = tasks.filter((t) => t.need);
  const runs = tasks.filter((t) => !t.need);
  if (x.limit) out.push({ k: "limit", ...x.limit });
  if (need.length) out.push({ k: "need", tasks: need });
  const waits = runs.length > 0 && (!x.turn || !!x.parked || !!x.spoke || WAITS.test(toolOf(x.status)));
  if (runs.length) out.push({ k: "wait", tasks: runs, since: oldest(runs.map((t) => t.since)) });
  if (x.turn && !waits && !x.parked) {
    const [tool, ...on] = (x.status ?? "").split(" · ");
    out.push({ k: "work", word: activityWord(on.length ? tool : x.status), ...(on.length ? { on: on.join(" · ") } : {}), since: x.since ?? null });
  }
  if (x.background?.length || (x.turn && x.parked && !waits)) out.push({ k: "background", workers: x.background ?? [], since: oldest((x.background ?? []).map((w) => w.startedAt || null)) });
  if (x.queue?.length) out.push({ k: "queue", messages: x.queue });
  if (x.branch) out.push({ k: "branch", ...x.branch });
  return out.sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k));
}

const oldest = (ts: (number | null)[]) => ts.reduce<number | null>((a, b) => (b == null ? a : a == null ? b : Math.min(a, b)), null);
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** "2 Unter-Sessions", "1 Subagent", "2 Unter-Sessions und 1 Subagent". */
export function taskCount(tasks: PillTask[]): string {
  const s = tasks.filter((t) => t.id).length;
  const a = tasks.length - s;
  return [s && many(s, "Unter-Session", "Unter-Sessions"), a && many(a, "Subagent", "Subagents")].filter(Boolean).join(" und ");
}

/** A clock time; with the day in front when it is not today. */
export function clockAt(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === new Date(now).toDateString() ? hm : `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}. ${hm}`;
}

/** The pill's words. */
export function pillWord(s: PillState, now = Date.now()): string {
  switch (s.k) {
    case "limit":
      return s.reset == null ? "Limit erreicht" : s.reset > now ? `Limit erreicht · Reset ${clockAt(s.reset, now)}` : `Limit seit ${clockAt(s.reset, now)} zurückgesetzt`;
    case "need":
      return `${taskCount(s.tasks)} ${s.tasks.length === 1 ? "braucht" : "brauchen"} dich`;
    case "work":
      return s.word;
    case "wait":
      return `Wartet auf ${taskCount(s.tasks)}`;
    case "background":
      return "Arbeitet im Hintergrund";
    case "queue":
      return `${many(s.messages.length, "Nachricht wartet", "Nachrichten warten")}`;
    case "branch":
      return "Branch gewechselt";
  }
}

/** Since when the pill's state runs (it counts), or null. */
export const pillSince = (s: PillState): number | null => (s.k === "work" || s.k === "wait" || s.k === "background" ? s.since : null);

// ---- from the sources ---------------------------------------------------------------------------

/** The Unter-Sessions that run or need Alex, longest first. A failed one is not something to wait for. */
export function tasksOf(kids: Session[], now = Date.now()): PillTask[] {
  return kids.flatMap((k): PillTask[] => {
    // A side question (/btw) or a copy (/branch) belongs to Alex: the session does not wait for it.
    if (k.side || k.branch || !k.parent) return [];
    const kind = ownKind(k, now);
    if (kind.k === "run") return [{ key: k.id, id: k.id, title: k.title, since: k.stateAt ?? null }];
    if (kind.k === "need" && kind.need !== "blockiert") return [{ key: k.id, id: k.id, title: k.title, since: k.stateAt ?? null, need: wordOf(kind) }];
    return [];
  }).sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
}

const DAY = 86_400_000;
/** A usage limit that ended the session's last turn: T3 names it on the failed thread, Hermes in its error. Null
 *  while the automatic switch of the account already carries on (agent/fallback.ts), and after two days. */
export function limitOf(f: { error?: string; cls?: string; code?: string; at?: number } | null | undefined, now = Date.now()): { reset: number | null; text: string } | null {
  if (!f || !isRateLimit(f) && !/Konten am Limit/.test(f.error ?? "")) return null;
  const at = f.at || now;
  if (now - at > 2 * DAY) return null;
  return { reset: resetIn(f.error, at), text: f.error ?? "" };
}
/** "Reset 5.1. 09:00" as the agent writes it (fallback.ts clock), else whatever Claude's own words name. */
function resetIn(text: string | undefined, at: number): number | null {
  const m = text?.match(/Reset (\d{1,2})\.(\d{1,2})\. (\d{1,2}):(\d{2})/);
  if (!m) return parseReset(text, at);
  const d = new Date(at);
  d.setMonth(Number(m[2]) - 1, Number(m[1]));
  d.setHours(Number(m[3]), Number(m[4]), 0, 0);
  if (d.getTime() < at - DAY) d.setFullYear(d.getFullYear() + 1);
  return d.getTime();
}

/** The checkout T3 gave the thread stands on another branch than T3 noted. Only in that same folder: an agent that
 *  went to work somewhere else has not changed the branch here. */
export function branchOf(s: Pick<T3Summary, "branch" | "cwd"> | null | undefined, w: Pick<T3Work, "branch" | "cwd"> | null | undefined): { from: string; to: string } | null {
  if (!s?.branch || !w?.branch || w.branch === "HEAD" || !s.cwd || s.cwd !== w.cwd || s.branch === w.branch) return null;
  return { from: s.branch, to: w.branch };
}

/** What a T3 thread's items say about its running turn. */
export function t3Pill(items: T3Item[], queued: T3Queued[], running: boolean): Pick<PillInput, "status" | "since" | "parked" | "spoke" | "tasks" | "queue"> {
  const queue = queued.map((q) => ({ id: q.id, run: q.run, text: q.text }));
  if (!running) return { queue };
  const seen = items.filter((x) => x.kind !== "queued");
  const start = seen.findLastIndex((x) => x.kind === "user");
  const turn = seen.slice(start + 1);
  const tool = turn.findLast((x): x is Extract<T3Item, { kind: "tool" }> => x.kind === "tool" && x.status === "running");
  const agents = turn.filter((x): x is Extract<T3Item, { kind: "subagent" }> => x.kind === "subagent" && x.status === "running");
  const last = turn.at(-1);
  // T3 parks a turn that awaits something: its words are finished, the thread still counts as running. Without a tool
  // that waits this is only the moment between two steps.
  const spoke = last?.kind === "assistant" && !last.streaming && !tool;
  const parked = spoke && (agents.length > 0 || turn.some((x) => x.kind === "tool" && /(background_wait|watch_pull_request|thread_wait|delegate_task)$/.test(x.name)));
  const one = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    status: tool ? [tool.name, one(tool.input)].filter(Boolean).join(" · ") : last?.kind === "subagent" && last.status === "running" ? "Subagent" : last?.kind === "assistant" && last.streaming ? "schreibt" : null,
    since: start >= 0 && seen[start].at ? seen[start].at : null,
    ...(parked ? { parked } : {}),
    ...(spoke ? { spoke } : {}),
    tasks: agents.map((a) => ({ key: a.id, title: a.title, since: a.at || null })),
    queue,
  };
}
