// Sessions as the server keeps them (server/sessions): one list, live updates, and the few actions.
import { useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";
import { reloadOpenChats, seedChat } from "./hermes.ts";
import { splitFileRefs } from "./fileref.ts";
import { isSlash } from "./slash.ts";
import { setSessionNamer } from "./preview.ts";
import { spoken } from "./voice.ts";

/** See server/sessions/types.ts: replied = Jeff answered and waits for Alex; done = closed. */
export type SessionState = "idle" | "running" | "waiting" | "replied" | "done" | "failed";
export type Session = {
  id: string;
  harness: string;
  native: string;
  area: string | null;
  title: string;
  state: SessionState;
  preview?: string;
  /** The last answer's text (first 2000 characters), for the Eingang card. */
  answer?: string;
  item?: string | null;
  buzz?: { community: string; channel: string; root: string } | null;
  profile?: string;
  closedAt?: number;
  /** T3: its open question with choices, and a status line (PR, checks). */
  ask?: { question: string; options: { label: string; description?: string; reply?: string }[]; groups?: { label: string; description?: string; reply?: string }[][]; multi?: boolean } | null;
  note?: string | null;
  /** Hermes: background workers running for it now (server/sessions/workers.ts). */
  workers?: { id: string; label: string; startedAt: number; /** a dev/preview server: a badge, never "läuft" */ server?: boolean; port?: number; /** a watcher (it only waits): a badge, never "läuft" */ wait?: boolean }[];
  /** It answered, but counts as running while a batch worker runs (never for a server or a watcher). */
  heldByWorkers?: boolean;
  /** Where it works, short (repo name, or "Kein Projekt"), and when the agent last did something. */
  where?: string;
  activeAt?: number;
  /** When the state last changed (server/sessions/types.ts). */
  stateAt?: number;
  /** When Alex last opened it: replied and not seen since = "neu" (lib/homeStatus.ts). */
  seenAt?: number;
  /** The answer Alex has read (its stateAt): a plain answer leaves the Eingang (lib/readState.ts). */
  readStateAt?: number;
  archived?: boolean;
  /** The session that started this one (its orchestrator); its answers go there, not to the Eingang. */
  parent?: string | null;
  /** A side question of its parent (/btw, or a T3 side chat): under it, never "Braucht dich", never reports. */
  side?: boolean;
  /** A full copy made with /branch: its own session; `parent` only says where it came from. */
  branch?: boolean;
  /** /btw: the question it started with (the pane shows the side question from there). */
  forkQuestion?: string;
  /** Its project inside the Bereich (the folder's name); missing = "Ohne Projekt". */
  project?: string | null;
  /** The project came from "Automatisch" in the start composer (server/projects/auto.ts), not from Alex. */
  projectAuto?: boolean;
  /** The Bereich came from Jeff too (Jeff's page, server/projects/triage.ts), until Alex changes it. */
  areaAuto?: boolean;
  /** Unclear where it belongs: Jeff's suggestions, the likeliest first (views/AreaAsk.tsx). */
  areaAsk?: { area: string; project: string | null; projectName?: string }[];
  /** A throwaway question put away by its age (archived; search finds it, a new message brings it back). */
  autoHidden?: boolean;
  /** Wegwerf-Chat: archived from its start, in no list; `ghostEnded` = put away (server/sessions/types.ts, lib/ghost.ts). */
  ghost?: boolean;
  ghostEnded?: number;
  /** The project whose coordinator conversation this is (server/projects/coordinator.ts). */
  coordinator?: string;
  /** T3: the model it started with. */
  model?: string;
  /** The meeting it was started from. */
  meeting?: string | null;
  /** A voice call started while this session was open: the session it was started from (a link, never reports). */
  voiceFrom?: string | null;
  /** Started as a call with Jeff; kept for good (CallMark in ui/ui.tsx). */
  call?: boolean;
  /** Messages Alex spoke, and "Als Gespräch speichern" (true/false; missing = by voice). server/meetings/talk.ts */
  voice?: number;
  conversation?: boolean | null;
  createdAt: number;
  updatedAt: number;
};

let list: Session[] = [];
let loaded = false;
let snapshot = { sessions: list, loaded };
const fns = new Set<() => void>();
const changed = () => {
  snapshot = { sessions: list, loaded };
  fns.forEach((f) => f());
};

function upsert(s: Session) {
  // The same session again (a reconnect, a repeated event): nothing to render.
  const old = list.find((x) => x.id === s.id);
  if (old && JSON.stringify(old) === JSON.stringify(s)) return;
  list = [s, ...list.filter((x) => x.id !== s.id)].sort((a, b) => b.updatedAt - a.updatedAt);
  changed();
}

setSessionNamer((native) => {
  const s = list.find((x) => x.native === native || x.id.endsWith("~" + native));
  return s ? { id: s.id, title: s.title } : null;
});

let started = false;
function start() {
  if (started) return;
  started = true;
  onLive("session.list", (e) => ((list = e.sessions), (loaded = true), changed()), true);
  onLive("session.changed", (e) => upsert(e.session));
  onLive("session.removed", (e) => ((list = list.filter((x) => x.id !== e.id)), changed()));
  // The stream came back (sleep, tunnel): the list is in its hello; the open transcripts are read again too.
  onLive("live.open", () => reloadOpenChats());
  // The live stream's hello carries the whole list; reading it again by GET doubled the start's largest download
  // (docs/perf.md). Only when the stream has not brought it after a while.
  setTimeout(() => {
    if (loaded) return;
    get<{ sessions: Session[] }>("/api/sessions")
      .then((d) => !loaded && ((list = d.sessions), (loaded = true), changed()))
      .catch(() => ((loaded = true), changed()));
  }, 2500);
}

/** Checks every open session against what its agent stored (turns Alex had in the page), so the Eingang
 *  shows their current state. The server also does this every minute; the app calls it when it comes to the front. */
export const reconcileSessions = () => post<{ changed: number }>("/api/sessions/reconcile", {}).catch(() => null);

export function useSessions() {
  start();
  return useSyncExternalStore(
    (f) => (fns.add(f), () => void fns.delete(f)),
    () => snapshot,
  );
}

/** titleSource: "user" for a title Alex typed (kept for good), "derived" for a placeholder from the prompt
 *  (the server names the session with a model). Without it the server tells by whether it is the prompt's start. */
export const startSession = (s: { project?: string | null; meeting?: string | null; area: string | null; title: string; titleSource?: "derived" | "user"; prompt: string; item?: string | null; harness?: string; scratch?: boolean; thread?: { community: string; channel: string; root: string } | null; voiceFrom?: string | null; call?: boolean; ghost?: boolean }) =>
  post<Session>("/api/sessions/start", { ...s, ...(spoken(splitFileRefs(s.prompt.split(/\n+--- Attached Context ---/)[0]).text) ? { voice: true } : {}) }).then((x) => {
    // Opened right after: the first message and Jeff working show at once, not an empty transcript (a slash
    // command's answer is a note, no message of Alex's).
    if (x.harness === "hermes" && x.state === "running" && !isSlash(s.prompt.trim())) seedChat(x.native, s.prompt, x.profile);
    upsert(x);
    return x;
  });
/** A "Jeff fragen" chat (server/asks) becomes a session like any other, once. */
export const openAsk = (chat: string) => post<Session>(`/api/ask/chats/${encodeURIComponent(chat)}/open`, {}).then((s) => (upsert(s), s));
const act = (id: string, what: string, body?: unknown) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/${what}`, body);
export const renameSession = (id: string, title: string) => act(id, "title", { title }).then(upsert);
export const reopenSession = (id: string) => act(id, "reopen").then(upsert);
/** The session as this window knows it right now (null before the list has loaded). */
/** By the runner's own id (a T3 thread, a Hermes session). */
export const sessionBy = (native: string) => list.find((x) => x.native === native) ?? null;
/** The whole list as this window knows it right now (the phone tells the voice from it how its Unter-Sessions stand). */
export const sessionsNow = () => (start(), list);
export const sessionNow = (id: string) => list.find((x) => x.id === id) ?? null;
export const moveSession = (id: string, area: string | null, project?: string | null) => act(id, "move", { area, ...(project ? { project } : {}) }).then(upsert);
export const setSessionProject = (id: string, project: string | null) => act(id, "project", { project }).then(upsert);
export const archiveSession = (id: string, archived = true) => act(id, "archive", { archived }).then(upsert);
/** A Wegwerf-Chat: put away, or made an ordinary session. */
export const endGhost = (id: string) => act(id, "end").then(upsert);
export const keepGhost = (id: string) => act(id, "keep").then(upsert);
export const deleteSession = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/delete`).then(() => ((list = list.filter((x) => x.id !== id)), changed()));
export const closeSession = (id: string) => act(id, "close").then(upsert);
/** Alex looked at it: a replied session is no longer "neu" on Jeff's main view. */
export const markSeen = (id: string) => act(id, "seen").then(upsert);
/** Alex read the answer shown with this stateAt (lib/readState.ts); the server ignores it when a newer one came in. */
export const markRead = (id: string, stateAt: number) => act(id, "read", { stateAt }).then(upsert);
/** "Als ungelesen markieren": back in the Eingang and "neu". */
export const markUnread = (id: string) => act(id, "unread").then(upsert);
/** Putting a session's Eingang card away: closes it only when Jeff's last answer asks nothing. */
export const stopSession = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/stop`);
export const sendToSession = (id: string, text: string, files?: { name: string; path: string; size?: number }[]) => post(`/api/sessions/${encodeURIComponent(id)}/send`, { text, ...(files?.length ? { files } : {}), ...(spoken(text) ? { voice: true } : {}) });
export const answerSession = (id: string, answer: { choice?: "once" | "session" | "always" | "deny"; text?: string }) => post(`/api/sessions/${encodeURIComponent(id)}/answer`, { ...answer, ...(answer.text && spoken(answer.text) ? { voice: true } : {}) });
/** "Als Gespräch speichern" (true), never one (false), or back to by voice (null). */
export const setConversation = (id: string, on: boolean | null) => act(id, "conversation", { on }).then(upsert);
export const setSessionParent = (id: string, parent: string | null) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/parent`, { parent }).then(upsert);
export const linkSession = (id: string, item: string | null) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/link`, { item }).then(upsert);
/** /btw (side, with the question) and /branch (a full copy) from a session's composer. The original session
 *  gets nothing. */
export const branchSession = (id: string, o: { side: boolean; prompt?: string }) => post<Session & { copied?: boolean }>(`/api/sessions/${encodeURIComponent(id)}/branch`, o).then((x) => (upsert(x), x));
/** Nested under its parent (a worker it started, or a side question) rather than a session of its own. */
export const nestedKind = (s: Session) => !!s.parent && !s.branch;
export const harnessLabel = (h: string) => (h.startsWith("t3") ? "T3 Code" : "Hermes");

/** Waits until a session has answered something that came in after `t0` (GPT Live waits for Jeff this way):
 *  his last answer in full, his question, or the failure. */
export function waitAnswer(id: string, t0: number, timeoutMs = 15 * 60_000): Promise<string> {
  start();
  return new Promise((ok, bad) => {
    let busy = false;
    const done = () => (fns.delete(check), clearTimeout(t));
    const check = () => {
      const s = list.find((x) => x.id === id);
      if (busy || !s || (s.stateAt ?? s.updatedAt) < t0 - 1500 || !["replied", "waiting", "failed", "done"].includes(s.state)) return;
      busy = true;
      done();
      if (s.state === "failed") return bad(new Error(s.preview ?? "Die Session ist hängen geblieben."));
      if (s.state === "waiting") return ok(`Jeff fragt: ${s.ask?.question ?? s.preview ?? "eine Rückfrage"}${s.ask?.options.length ? ` (Optionen: ${s.ask.options.map((o) => o.label).join(", ")})` : ""}`);
      get<{ messages: { role: string; text: string }[] | null }>(`/api/sessions/${encodeURIComponent(id)}/messages`)
        .then((r) => r.messages?.filter((m) => m.role === "assistant").pop()?.text)
        .catch(() => null)
        .then((full) => ok(full || s.preview || "Jeff hat geantwortet."));
    };
    const t = setTimeout(() => (done(), bad(new Error("Jeff braucht zu lange."))), timeoutMs);
    fns.add(check);
    check();
  });
}

/** Sends a message to a session through the server and waits for the answer. */
export async function askSession(id: string, text: string, files?: Parameters<typeof sendToSession>[2]) {
  const t0 = Date.now();
  await sendToSession(id, text, files);
  return waitAnswer(id, t0);
}
