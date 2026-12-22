// Gelesen (Alex, 22 Dec; PRODUCT.md §8): the Eingang shows a session's answer only while it is unread, like WhatsApp.
// The iPhone mirrors this in ios/Jeff/Core/ReadState.swift.
//
// - Read means: the window in front and focused, and the end of the newest answer in view, 2 s without a break
//   (readStep). Or Alex wrote to the session (at once, server/sessions alexWrote). Opening alone is not reading:
//   `seenAt` stays the "neu" of Jeff's main view and is never read as "gelesen".
// - The server keeps the read answer as `readStateAt` (its stateAt) and takes a read only while that answer is
//   still the current one (POST /api/sessions/:id/read).
// - Only a plain answer leaves (isReadAnswer). A wait (Freigabe, Frage, Secret), an answer with choices and a
//   failure stay until Alex acts or puts them away. A free-text question leaves once read.
// - The card goes when Alex leaves the session, never while he reads it (readHold keeps the state from opening).
// - "Als ungelesen markieren" brings it back; in an open session it is not read again until he left and came back.
// Read is not done: these cards never show under Erledigt (lib/eingangDone.ts is untouched).
import type { Session } from "./sessions.ts";

/** How long the end of the answer must be in view, window in front, without a break. */
export const READ_MS = 2000;

/** A plain answer Alex has read: not in the Eingang (and so in no count of it). */
export function isReadAnswer(s: Pick<Session, "state" | "ask" | "readStateAt" | "stateAt" | "updatedAt">): boolean {
  if (s.state !== "replied" || s.ask?.options?.length) return false;
  return s.readStateAt != null && s.readStateAt === (s.stateAt ?? s.updatedAt);
}

/** The reading clock of one open session. `key` names the answer on screen (its stateAt and how it ends). */
export type ReadClock = { key: string | null; since: number | null; done: string | null };

/** One look (every few hundred ms, and on focus, scroll and resize): `ok` = in front, focused, the answer's end
 *  in view. `fire` once per answer when that held for READ_MS; any break or a new answer starts again. */
export function readStep(c: ReadClock, o: { key: string | null; ok: boolean; now: number }): { c: ReadClock; fire: boolean } {
  if (!o.key || !o.ok) return { c: { ...c, key: o.key, since: null }, fire: false };
  const since = c.key === o.key && c.since != null ? c.since : o.now;
  const fire = o.now - since >= READ_MS && c.done !== o.key;
  return { c: { key: o.key, since, done: fire ? o.key : c.done }, fire };
}

/** The end of the answer (its box's bottom) is inside the visible part of the list. A long answer counts only
 *  once Alex has scrolled to its end. */
export function endInView(answer: { bottom: number }, view: { top: number; bottom: number }): boolean {
  return answer.bottom > view.top && answer.bottom <= view.bottom + 2;
}

/* ---------- While a session is open ----------
 * The Eingang keeps the read state a session had when Alex opened it until he leaves it; a session he marked
 * unread while it is open is not read by that visit. */
type Held = { n: number; known: boolean; at: number | undefined; blocked: boolean };
const held = new Map<string, Held>();
const subs = new Set<() => void>();
let version = 0;
const changed = () => (version++, subs.forEach((f) => f()));

export const readHold = {
  /** A session view mounted (a window can show the same session twice). */
  open(id: string) {
    const h = held.get(id);
    if (h) h.n++;
    else held.set(id, { n: 1, known: false, at: undefined, blocked: false });
    changed();
  },
  /** Left: the Eingang follows the server again, and the next visit may read. */
  close(id: string) {
    const h = held.get(id);
    if (!h) return;
    if (--h.n <= 0) held.delete(id);
    changed();
  },
  /** The read state at opening (once, when the session is first known in this view). */
  know(id: string, readStateAt: number | undefined) {
    const h = held.get(id);
    if (!h || h.known) return;
    h.known = true;
    h.at = readStateAt;
    changed();
  },
  /** "Als ungelesen markieren": back in the Eingang at once; an open session is not read by this visit. */
  unread(id: string) {
    const h = held.get(id);
    if (!h) return;
    h.known = true;
    h.at = undefined;
    h.blocked = true;
    changed();
  },
  blocked: (id: string) => !!held.get(id)?.blocked,
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
  version: () => version,
};

/** The session as the Eingang sees it: an open one with the read state it had when Alex opened it. */
export function inboxView<S extends Pick<Session, "id" | "readStateAt">>(s: S): S {
  const h = held.get(s.id);
  return h?.known ? { ...s, readStateAt: h.at } : s;
}
