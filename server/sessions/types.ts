// Sessions are harness-neutral: a Hermes session and a T3 Code session look the same to the pages.
// A harness is an adapter; nothing outside server/sessions/<harness>.ts may name harness types.
import type { Steered } from "../../web/src/lib/liveTurn.ts";
import type { SlashResult } from "../../web/src/lib/slash.ts";

/** running = works without Alex; waiting = needs him (question, approval); replied = a turn ended with an
 *  answer and the session waits for his next word; done = closed (by Alex, or the harness ended it);
 *  failed = the last turn broke. A turn ending is never "done": only closing a session is. */
export type SessionState = "idle" | "running" | "waiting" | "replied" | "done" | "failed";

/** Where a title came from (as in Hermes): derived < llm < user. See server/sessions/titles.ts. */
export type TitleSource = "derived" | "llm" | "user";

export type SessionRecord = {
  /** `<harness>~<native id>` */
  id: string;
  harness: string;
  native: string;
  area: string | null;
  title: string;
  /** derived = a placeholder from the prompt, llm = named by a model, user = Alex's own (never overwritten).
   *  Missing on older records: counts as derived. */
  titleSource?: TitleSource;
  state: SessionState;
  /** Last answer or question, one line. */
  preview?: string;
  /** An open approval's full text, line breaks kept (the preview is cut at 200 characters). Only while the
   *  session waits for it (server/sessions/approval.ts); the Apple Watch offers "Freigeben" only with it. */
  approval?: string | null;
  /** The last answer asks Alex something (a question in its last paragraph, or choices). */
  asks?: boolean;
  /** The last answer's text (its first 2000 characters), for the Eingang card. */
  answer?: string;
  /** The Eingang item this session works on, if any (server-side link, every device sees it). */
  item?: string | null;
  /** The Buzz thread the session was started from (its source). Replies there come in; nothing goes out. */
  buzz?: { community: string; channel: string; root: string } | null;
  /** Time (Buzz seconds) of the newest thread message already handed to the session. */
  buzzSeen?: number;
  /** Hermes profile, for the page's gateway connection. */
  profile?: string;
  /** When the state last changed: the Eingang keys its item on it, so what Alex did with one answer or
   *  question (done, thumbs) stays with that one, and the next one comes in fresh. */
  stateAt?: number;
  /** T3: the open question with the choices T3 offers (the Eingang card shows them). */
  ask?: { id?: string; question: string; options: { label: string; description?: string; reply?: string }[]; groups?: { label: string; description?: string; reply?: string }[][]; multi?: boolean } | null;
  /** Where it works, short: the repository's name, or "Kein Projekt" (T3's scratch folder). */
  where?: string;
  /** When the agent itself last did something (T3's own time). `updatedAt` moves with every refresh. */
  activeAt?: number;
  /** T3: moved to another Claude account after a rate limit and resumed (agent/fallback.ts). Its parent hears
   *  this short note once instead of "hängt fest". */
  fallback?: { at: number; text: string } | null;
  /** T3: one quiet status line for the card (its PR and checks, else its branch). */
  note?: string | null;
  /** Hermes: background workers running for it right now (server/sessions/workers.ts). */
  workers?: { id: string; label: string; startedAt: number; /** a dev/preview server: a badge, never "läuft" */ server?: boolean; port?: number; /** a watcher (it only waits): a badge, never "läuft" */ wait?: boolean }[];
  /** It answered, but counts as running while its batch workers run (back to replied when they end). Servers
   *  and watchers never hold it (workers.ts classify). */
  heldByWorkers?: boolean;
  /** When Alex last opened it (the page or the iPhone). A replied session is "neu" until then (seenAt < stateAt). */
  seenAt?: number;
  /** The answer Alex has read: the `stateAt` it had when he read it (its end in view for 2 s with the window in
   *  front, or he wrote to the session). The Eingang drops a plain answer whose stateAt is this one (Alex, 22 Dec);
   *  a new answer has a new stateAt and comes back. Separate from `seenAt` (opening only), so an old opening never
   *  counts as reading. */
  readStateAt?: number;
  /** Hermes: how many user messages its stored history had at the last read (reconcile, a turn report). */
  users?: number;
  /** The `stateAt` of the answer `users` was read with (confirmed right after it came in, or by a history read):
   *  only then is the count sure when Alex writes. */
  usersAt?: number;
  /** Alex wrote and his message is not in a history read yet: `users` and `preview` as they were then. A read
   *  that does not hold his message yet is stale (it would show the old answer as new). Cleared by the next real
   *  answer, a wait, a failure, or a turn that ended without an answer (then the old answer stays read). */
  wrote?: { at: number; users?: number; preview?: string; text?: string } | null;
  /** When Alex closed it ("Erledigt"). */
  closedAt?: number;
  /** Archived: out of every list, still in the registry. */
  archived?: boolean;
  /** The session that started this one (its orchestrator, e.g. the Hermes session that started a T3 run).
   *  A child reports each answer, question or failure back to it (server/sessions/index.ts reportToParent). */
  parent?: string | null;
  /** A side question (/btw, or a T3 side chat): shown under its parent, never "Braucht dich", and never reports
   *  to it (only an orchestrator's children do). */
  side?: boolean;
  /** A full copy Alex made with /branch: its own session. `parent` only says where it came from: it is not
   *  nested under it, counts like any session and never reports back. */
  branch?: boolean;
  /** /btw: the question it started with. The pane shows the side question from there (the copied history
   *  before it is the parent's). */
  forkQuestion?: string;
  /** The project inside its Bereich (the project folder's name, server/projects). null/missing = "Ohne Projekt". */
  project?: string | null;
  /** Projektkontext (server/projects/page.ts brief): the project whose context still has to go with the next
   *  message Alex or an agent sends. Set when a session is moved into a project (a new session gets it with its
   *  first message instead); cleared the moment it goes out, so it goes exactly once, also across a restart.
   *  Sessions from before 22 Dec have none: nothing is sent to them afterwards. */
  ctxDue?: string | null;
  /** The project whose context went out last (with the first message, or after a move). */
  ctxSent?: string | null;
  /** The project was chosen by "Automatisch" (server/projects/auto.ts), not by Alex: shown as "automatisch" until
   *  he changes it. */
  projectAuto?: boolean;
  /** "Automatisch" is still choosing (in the background, after the start): its answer only counts while this stays
   *  true. Alex's own choice (a project or "Ohne Projekt") or a move to another Bereich clears it. */
  autoPending?: boolean;
  /** "Automatisch" without a Bereich (Jeff's page, server/projects/triage.ts): the Bereich is still being worked out, in
   *  the background after the start. Its answer only counts while this stays true: any move, project choice or
   *  archiving by hand clears it. */
  areaPending?: boolean;
  /** That Bereich came from Jeff, not from Alex: shown as "automatisch" until he changes it. */
  areaAuto?: boolean;
  /** Unclear where it belongs: the places Jeff suggests, likeliest first. The session asks Alex, and works on
   *  meanwhile (never a state of its own). Gone with his pick. */
  areaAsk?: { area: string; project: string | null; projectName?: string }[];
  /** A throwaway question: a day after its last activity it leaves the lists (hideThrowaways). */
  throwaway?: boolean;
  /** Archived by that rule, not by hand: Alex writing to it brings it back. */
  autoHidden?: boolean;
  /** Wegwerf-Chat (Alex, 29 Dec; the ghost in an empty new chat): `archived` from its start, so it is in no list and no
   *  count, and never sorted. At most one is open; `ghostEnded` = put away (ended, replaced, or a day without activity;
   *  then also `autoHidden`: the search finds it). Never deleted; "Behalten" takes all of it off (keepGhost). A side
   *  question of one carries `ghost` too. */
  ghost?: boolean;
  ghostEnded?: number;
  /** Koordinator (server/projects/coordinator.ts): the project (folder id, in `area`) whose standing conversation
   *  this is. Stays on the record when the coordinator is switched off (then it is an ordinary session); switched on
   *  again, the same conversation goes on. At most one per project. */
  coordinator?: string;
  /** The version of its instruction it got last (server/projects/coordinatorText.ts COORD_VERSION). Missing or older:
   *  the current one goes with Alex's next message, once, also across a restart. */
  coordVer?: number;
  /** T3: the model the thread started with (agent/model.ts may have fallen back to another one). */
  model?: string;
  /** The meeting it was started from (server/meetings): "Daraus entstanden" in that meeting. */
  meeting?: string | null;
  /** How many of Alex's messages he spoke (GPT Live, dictation). A Hermes session he mostly spoke is a
   *  "Gespräch mit Jeff" in Meetings (server/meetings/talk.ts). */
  voice?: number;
  /** A GPT-Live call Alex started while this session was open: the session it was started from. Only a link
   *  (shown under that session's Unter-Sessions, a note there when the call ends); it never reports back. */
  voiceFrom?: string | null;
  /** Started as a call with Jeff (GPT Live on the web, Mac, iPhone, iPad, or the watch): said by the client at the start and
   *  kept for good, whatever is typed in it later. Dictation never sets it. */
  call?: boolean;
  /** A call not sorted yet (server/projects/callTopic.ts): what Alex has said so far, when he said the last of it, and how
   *  often sorting it failed. Gone once it is sorted or Alex chose himself. */
  callSort?: { said: string[]; at: number; tries?: number } | null;
  /** "Als Gespräch speichern": true = shown as a conversation in Meetings, false = never, missing = by voice. */
  conversation?: boolean | null;
  createdAt: number;
  updatedAt: number;
};

/** `thread`: an existing Buzz thread the session takes over (started from that thread): Jeff answers there
 *  instead of opening a new thread in the Bereich's channel. */
/** A picture or file sent with a message (base64, as the phone sends it). */
/** base64 `data`, or the `path` of a file already streamed to /api/uploads (any size). */
export type Upload = { name: string; mime: string; data: string; path?: string; size?: number; /** The message goes out without it when attaching fails (GPT Live's still). */ optional?: boolean };

export type StartRequest = { area: string | null; title: string; prompt: string; /** Alex typed a slash command as the first message (run it, do not send it as text). */ slash?: boolean; files?: Upload[]; item?: string | null; folder?: string; worktree?: string; titleSource?: TitleSource; thread?: { community: string; channel: string; root: string } | null; parent?: string | null; project?: string | null; /** "Automatisch": in a Bereich the small model picks the project; without one (Jeff's page) the Bereich too. */ autoProject?: boolean; /** A Wegwerf-Chat (SessionRecord.ghost). */ ghost?: boolean; /** The project's coordinator conversation (its project id): gets the coordinator's instruction once. */ coordinator?: string; meeting?: string | null; voiceFrom?: string | null; /** Started as a call (GPT Live, the watch). */ call?: boolean; /** The project's context block for the first message, hidden behind the app note (server/projects/page.ts). */ context?: string | null };

export interface Harness {
  readonly id: string;
  /** Starts a session and its first turn; returns the native id. */
  start(req: StartRequest, update: (native: string, patch: Partial<SessionRecord>) => void): Promise<{ native: string; profile?: string; slash?: SlashResult; /** the model it runs with, when the harness says (T3) */ model?: string }>;
  /** `context`: the project's context block, once (hidden like the app note). The registry fills it in
   *  (server/sessions/index.ts withContext); undefined there means "look it up", null means "none". */
  send(native: string, text: string, area: string | null, files?: Upload[], context?: string | null): Promise<void>;
  /** "idle": nothing was running (Hermes says so). */
  stop(native: string): Promise<void | "stopped" | "idle">;
  /** Puts a message into the running turn, if one runs (Hermes; `text` is made only then). See web/src/lib/liveTurn.ts. */
  steer?(native: string, text: () => string | Promise<string>): Promise<Steered>;
  /** Answers a waiting session: an approval (choice) or a question (text). */
  answer?(native: string, a: { choice?: string; text?: string }): Promise<void>;
  /** What a waiting session waits for, if the harness knows it. */
  waitingFor?(native: string): "question" | "approval" | null;
  /** Alex renamed the session in Jeff: the harness keeps the name too, if it can. */
  rename?(native: string, title: string): Promise<void>;
  /** Runs a slash command Alex typed (`/usage`, `/goal …`, a skill). A command that starts a turn runs like
   *  a message; a pure command answers a line for the transcript and starts nothing. Hermes only. */
  command?(native: string, text: string, area: string | null): Promise<SlashResult>;
  /** Whether the harness can be reached right now. */
  online(): boolean;
  /** The session's last stored turn, for reconciling turns the server did not see itself (Alex chatting
   *  in the page's live connection). null = the harness is following a live turn, or cannot tell. */
  lastTurn?(native: string, profile?: string): Promise<{ role: "user" | "assistant"; text: string; /** user messages in the stored history */ users?: number } | null>;
  /** Copies the session (its visible history) into a new one and hands it `prompt` as its first turn, without
   *  writing anything into the original. `copied`: false when the harness could not copy now and the new
   *  session got the history inside its first message instead. */
  branch?(native: string, o: { title: string; prompt?: string; side: boolean; area: string | null; from?: string }, update: (native: string, patch: Partial<SessionRecord>) => void): Promise<{ native: string; profile?: string; copied: boolean }>;
  /** A background worker's last output lines and progress (Hermes' tracked processes). */
  /** Stops a background worker through the harness (Hermes' process.kill). */
  stopWorker?(native: string, proc: string): Promise<void>;
  workerOutput?(native: string, proc: string): Promise<{ running: boolean; output: string; progress: { done: number; total: number } | null }>;
}

export const sessionKey = (harness: string, native: string) => `${harness}~${native}`;
