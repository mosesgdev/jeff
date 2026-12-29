// Sessions (Jeff fork, 03.12.): one harness-neutral shape for an agent run, whatever runs it.
// T3 Code is the first adapter (t3.ts); Claude Code and Hermes can follow behind the same interface.
// Nothing in this file may name a harness-specific type: the web app and the HTTP surface only know these.

/** running = an agent works; waiting = it needs Alex (approval or question); done/failed = last run ended; idle = never ran. */
export type SessionState = "running" | "waiting" | "failed" | "done" | "idle";

export interface SessionPending {
  /** The session to answer in (a sub-session's request surfaces on its parent, but is answered in the child). */
  session: string;
  request: string;
  /** "approval" can be answered with allow/deny; "question" with the answers; "secret" only by Alex typing
   *  the value into a secret card (never from a chat message or a Buzz reply). */
  kind: "approval" | "question" | "secret";
}

export interface SessionSummary {
  /** `<adapter id>~<the harness' own id>`. */
  id: string;
  /** Which kind of back end runs it: "t3", later "claude-code", "hermes". */
  harness: string;
  /** The machine it runs on, as a label for the UI. */
  host: string;
  title: string;
  state: SessionState;
  project: { name: string; path: string } | null;
  /** The area that owns the project folder (config sessions.areas); filled in by the app server. */
  area?: string;
  /** Where the agent works: the worktree, else the project folder. A terminal for the session opens here. */
  cwd: string | null;
  branch: string | null;
  model?: string;
  /** Opens the session in the harness' own app. */
  link?: string;
  updatedAt: number;
  /** Last visible message, shortened. */
  preview?: string;
  pending?: SessionPending | null;
  /** A side chat (T3: a fork opened beside a thread): the session it belongs to. T3 lists it only there. */
  parent?: string;
  side?: boolean;
  /** Done in the harness (T3: settled), so it no longer needs Alex. */
  settled?: boolean;
  /** Number of sub-sessions (subagents) that are working right now. */
  children?: number;
  /** A failed session: why (T3's error, its class and code), which run failed and on which provider. */
  failure?: { error?: string; cls?: string; code?: string; run?: string; runStartedAt?: number; at: number; provider?: string };
  /** The agent moved it to another account after a rate limit and resumed it (agent/fallback.ts): what the
   *  session that started it hears instead of "hängt fest". */
  fallback?: { at: number; text: string };
}

/** One question an agent asks, with the choices it offers (free text is always allowed). */
export interface QuestionPrompt {
  /** T3's id for the question: answers are keyed by it ("0", "1", …). */
  id?: string;
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multi?: boolean;
}

export type SessionItem =
  | { id: string; kind: "user" | "assistant" | "thinking"; text: string; streaming?: boolean; at: number }
  | { id: string; kind: "tool"; name: string; input?: string; output?: string; status: "running" | "done" | "failed"; at: number }
  | { id: string; kind: "subagent"; title: string; status: "running" | "done" | "failed"; session?: string; result?: string; at: number }
  | { id: string; kind: "approval"; request: string; prompt: string; reason?: string; status: "pending" | "allowed" | "denied" | "closed"; at: number }
  | { id: string; kind: "question"; request: string; questions: string[]; prompts?: QuestionPrompt[]; answers?: Record<string, string>; status: "pending" | "closed"; at: number }
  | { id: string; kind: "secret"; label: string; reason: string; url?: string; placeholder?: string; fields?: SecretField[]; status: "pending" | "saved" | "declined" | "cancelled"; at: number }
  | { id: string; kind: "notice"; level: "info" | "error"; text: string; at: number }
  /** A message Alex sent while a turn ran: waits for its turn (T3: a queued run). "gone" = started or withdrawn. */
  | { id: string; kind: "queued"; run: string; text: string; position: number; status: "queued" | "gone"; at: number };

/** One input of a secret card with several values. `secret: false` shows what is typed (an email, a user name). */
export interface SecretField {
  name: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
}

/** What Alex typed into a secret card: one value, one per field, or no. The value goes straight to the
 *  harness's own secret store; it is never logged, stored by Jeff or sent as a message. */
export type SessionAct = { type: "settle" | "unsettle" | "archive" | "unarchive" | "visit" } | { type: "snooze"; until: number };

export type SecretAnswer = { secret: string } | { values: Record<string, string> } | { decline: true };

export type SessionEvent =
  /** The whole transcript as known now. `live: false` = polled, not streamed. `more` = older items exist only in the harness. */
  | { type: "snapshot"; session: SessionSummary | null; items: SessionItem[]; live: boolean; more?: boolean }
  /** One item changed or was added (upsert by id, new ones go to the end). */
  | { type: "item"; item: SessionItem }
  | { type: "session"; session: SessionSummary }
  | { type: "live"; live: boolean };

export interface SessionAdapter {
  /** Unique among the configured adapters; the prefix of its session ids. */
  readonly id: string;
  readonly harness: string;
  /** Every session the harness knows, including ones started in its own app. Newest first. */
  list(): Promise<SessionSummary[]>;
  /** Calls back when the list may have changed. Returns the unsubscribe. */
  watch(onChange: () => void): () => void;
  /** Streams one session: a snapshot first, then changes as they happen. Returns the unsubscribe. */
  follow(id: string, onEvent: (e: SessionEvent) => void): () => void;
  /** One session's whole transcript, once and read-only (`follow` gives only its newest part). `complete: false`: the
   *  harness could only give the newest part. */
  transcript?(id: string): Promise<{ items: SessionItem[]; complete: boolean }>;
  /** Sends a message. A busy session gets it as its next turn; nothing is interrupted. */
  send(id: string, text: string): Promise<void>;
  /** Answers a pending approval. */
  approve(id: string, request: string, decision: "allow" | "deny"): Promise<void>;
  /** Answers a pending question: question text -> the chosen label(s) or own words. */
  respond?(id: string, request: string, answers: Record<string, string>): Promise<void>;
  /** Keeps the harness's own view in step with Jeff's: done (settle), reopened, archived, seen, snoozed. */
  act?(id: string, action: SessionAct): Promise<void>;
  /** Answers a secret card (item = the card's id in the transcript). */
  secret?(id: string, item: string, answer: SecretAnswer): Promise<void>;
  /** Copies a session into a new one (T3: `thread.fork` from its latest stable point). `side` = a side chat that
   *  lives under the original. Returns the new session's own id. Nothing is written into the original. */
  fork?(id: string, o: { side: boolean; title?: string }): Promise<string>;
  /** Withdraws a message that still waits in the queue. */
  unqueue?(id: string, run: string): Promise<void>;
  /** Stops the running turn. */
  stop(id: string): Promise<void>;
  /** True while the adapter has its live connection (false = polling fallback). */
  live(): boolean;
  close(): void;
}

export const SEP = "~";
export const sessionId = (adapter: string, native: string) => `${adapter}${SEP}${native}`;
/** [adapter id, the harness' own id]. */
export function splitId(id: string): [string, string] {
  const i = id.indexOf(SEP);
  return i < 0 ? ["", id] : [id.slice(0, i), id.slice(i + 1)];
}
