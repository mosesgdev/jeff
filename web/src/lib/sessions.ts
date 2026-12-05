// Sessions as the server keeps them (server/sessions): one list, live updates, and the few actions.
import { useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type SessionState = "idle" | "running" | "waiting" | "done" | "failed";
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
  get<{ sessions: Session[] }>("/api/sessions")
    .then((d) => ((list = d.sessions), (loaded = true), changed()))
    .catch(() => ((loaded = true), changed()));
}

export function useSessions() {
  start();
  return useSyncExternalStore(
    (f) => (fns.add(f), () => void fns.delete(f)),
    () => snapshot,
  );
}

export const startSession = (s: { area: string | null; title: string; prompt: string; item?: string | null; harness?: string; thread?: { community: string; channel: string; root: string } | null }) => post<Session>("/api/sessions/start", s).then((x) => (upsert(x), x));
export const stopSession = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/stop`);
export const sendToSession = (id: string, text: string) => post(`/api/sessions/${encodeURIComponent(id)}/send`, { text });
export const answerSession = (id: string, answer: { choice?: "once" | "session" | "always" | "deny"; text?: string }) => post(`/api/sessions/${encodeURIComponent(id)}/answer`, answer);
export const linkSession = (id: string, item: string | null) => post<Session>(`/api/sessions/${encodeURIComponent(id)}/link`, { item }).then(upsert);
export const harnessLabel = (h: string) => (h.startsWith("t3") ? "T3 Code" : "Hermes");
