// The Wegwerf-Chat (Alex, 29 Dec; server/sessions/index.ts endGhost, PRODUCT.md "Wegwerf-Chat"): whether the empty new
// chat starts as one, and the one that is open. The ghost button and the start composer share it, so they can stand
// anywhere on a page (ui/views/Ghost.tsx).
import { useSyncExternalStore } from "react";
import type { Session } from "./sessions.ts";

let on = false;
const fns = new Set<() => void>();
export const ghostMode = () => on;
export function setGhostMode(v: boolean) {
  if (v === on) return;
  on = v;
  fns.forEach((f) => f());
}
export const useGhostMode = () => useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), ghostMode, () => false);

/** One short sentence of its own at the foot of the page (the Eingang's toast only shows in the Eingang). */
let said: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
export function ghostSay(text: string | null) {
  said = text;
  clearTimeout(timer);
  if (text) timer = setTimeout(() => ghostSay(null), 5000);
  fns.forEach((f) => f());
}
export const useGhostSaid = () => useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), () => said, () => null);

/** The open one, or undefined (the server keeps at most one; the newest wins while a list is on its way). */
export const openGhost = (all: Session[]) => all.filter((s) => s.ghost && !s.ghostEnded && !s.side).sort((a, b) => b.createdAt - a.createdAt)[0];

/** What stands in the start composer: it goes along into the open chat's own draft (Session.tsx draftKey). */
export const ghostText = { take: (): string => "" };
export function carryDraft(id: string) {
  const t = ghostText.take();
  if (!t.trim()) return;
  try {
    const key = `jeff-draft:${id}`;
    const had = localStorage.getItem(key);
    localStorage.setItem(key, had?.trim() ? `${had}\n\n${t}` : t);
  } catch {
    /* storage blocked: drafts are a convenience */
  }
}
