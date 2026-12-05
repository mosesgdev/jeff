// Sessions as the server keeps them (server/sessions): one list, live updates, and the few actions.
import { useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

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
  item?: string | null;
  buzz?: { community: string; channel: string; root: string } | null;
  profile?: string;
  closedAt?: number;
  /** T3: its open question with choices, and a status line (PR, checks). */
  ask?: { question: string; options: { label: string; description?: string; reply?: string }[]; multi?: boolean } | null;
  note?: string | null;
  /** When the state last changed (server/sessions/types.ts). */
  stateAt?: number;
  archived?: boolean;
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
  list = [s, ...list.filter((x) => x.id !== s.id)].sort((a, b) => b.updatedAt - a.updatedAt);
  changed();
}

let started = false;
function start() {
  if (started) return;
  started = true;
  onLive("session.list", (e) => ((list = e.sessions), (loaded = true), changed()));
  onLive("session.changed", (e) => upsert(e.session));
  onLive("session.removed", (e) => ((list = list.filter((x) => x.id !== e.id)), changed()));
  get<{ sessions: Session[] }>("/api/sessions")
    .then((d) => ((list = d.sessions), (loaded = true), changed()))
    .catch(() => ((loaded = true), changed()));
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

export const startSession = (s: { area: string | null; title: string; prompt: string; item?: string | null; harness?: string; thread?: { community: string; channel: string; root: string } | null }) => post<Session>("/api/sessions/start", s).then((x) => (upsert(x), x));
const act = (id: string, what: string, body?: unknown) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/${what}`, body);
export const reopenSession = (id: string) => act(id, "reopen").then(upsert);
export const moveSession = (id: string, area: string | null) => act(id, "move", { area }).then(upsert);
export const archiveSession = (id: string, archived = true) => act(id, "archive", { archived }).then(upsert);
export const deleteSession = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/delete`).then(() => ((list = list.filter((x) => x.id !== id)), changed()));
export const closeSession = (id: string) => act(id, "close").then(upsert);
export const stopSession = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/stop`);
export const sendToSession = (id: string, text: string) => post(`/api/sessions/${encodeURIComponent(id)}/send`, { text });
export const answerSession = (id: string, answer: { choice?: "once" | "session" | "always" | "deny"; text?: string }) => post(`/api/sessions/${encodeURIComponent(id)}/answer`, answer);
export const linkSession = (id: string, item: string | null) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/link`, { item }).then(upsert);
export const harnessLabel = (h: string) => (h.startsWith("t3") ? "T3 Code" : "Hermes");
