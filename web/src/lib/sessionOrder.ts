// The order of a Bereich's session list and how a side question is named (DESIGN.md "Sessionliste: Ordnung").
// The iPhone mirrors this in ios/Jeff/Core/HomeStatus.swift (lastActive, btwTitle).
//
// - A session's activity: when its agent last did something (T3's own time), else when its state changed, else
//   when it was last written. Never `updatedAt` first: T3 rows are rewritten on every sync.
// - A main session counts the activity of its children: a parent whose worker just did something moves up.
// - Main sessions and children: newest activity first.
// - A side question (/btw) always shows the `btw` badge and never "/btw" in its title, whichever way it came in
//   (Jeff's /btw sets `side`; a T3 child started with "/btw …" only carries it in the title).
import type { Session } from "./sessions.ts";

type Timed = Pick<Session, "activeAt" | "stateAt" | "updatedAt">;
export const activeOf = (s: Timed) => s.activeAt ?? s.stateAt ?? s.updatedAt;

/** The session's own activity, or its newest child's when that is later. */
export const lastActive = (s: Timed, kids: Timed[] = []) => Math.max(activeOf(s), ...kids.map(activeOf));

/** Newest activity first (children counted through `last`). */
export const byActivity = <T extends Timed>(last: (s: T) => number = activeOf) => (a: T, b: T) => last(b) - last(a);

const BTW = /^\s*\/btw\b[:\s]*/i;
/** A side question: the `btw` badge, and its title without a leading "/btw". */
export function btwTitle(s: Pick<Session, "title" | "side">): { btw: boolean; title: string } {
  const lead = BTW.test(s.title);
  const title = lead ? s.title.replace(BTW, "").trim() : s.title;
  return { btw: !!s.side || lead, title: title || "Nebenfrage" };
}
