// Done Eingang marks (web/src/ui/eingang/store.ts, server/eingang/state.ts). A done item stays done while its
// id is the same: sources keep delivering the same item for a long time (a session in "replied" until it is
// closed, mail for 14 days, open WhatsApp chats), and without its mark it would count as open again. So a mark
// is never dropped for its age. After two days it shrinks to a tombstone (done, doneAt, lastSession) and the
// item no longer shows at all, neither open nor under Erledigt. It comes back only when Alex reopens it or
// something new happens (a new message or answer is a new id).

/** How long a done item stays listed under Erledigt. */
export const DONE_SHOW_MS = 2 * 86_400_000;

/** What this file reads of a mark (the page's ItemState, the server's stored JSON). */
export interface MarkBase {
  done?: unknown;
  doneAt?: number;
  work?: unknown;
  lastSession?: string;
}
export type Mark = MarkBase & Record<string, unknown>;

/** Done longer ago than Erledigt shows (a mark without doneAt is an old one). Items in a session stay. */
export const doneOld = (m: MarkBase | null | undefined, now: number): boolean => !!m?.done && !m.work && (m.doneAt ?? 0) < now - DONE_SHOW_MS;

/** The little that stays of an old done mark. lastSession keeps the linked session out of the Eingang. */
export function tombstone<T extends MarkBase>(m: T): T {
  const t: MarkBase = { done: m.done };
  if (m.doneAt != null) t.doneAt = m.doneAt;
  if (m.lastSession != null) t.lastSession = m.lastSession;
  return t as T;
}
const isTomb = (m: MarkBase) => Object.keys(m).every((k) => k === "done" || k === "doneAt" || k === "lastSession");

/** Shrinks old done marks to tombstones; `changed` are the ids to save. The same pass for load and sync. */
export function settleDone<T extends MarkBase>(items: Record<string, T>, now: number): { items: Record<string, T>; changed: string[] } {
  const changed: string[] = [];
  const out: Record<string, T> = { ...items };
  for (const [k, v] of Object.entries(items))
    if (doneOld(v, now) && !isTomb(v)) {
      out[k] = tombstone(v);
      changed.push(k);
    }
  return { items: out, changed };
}

/** The server's upsert (POST /api/eingang/state): null removes a mark, except an old done one, which an old
 *  window's cleanup would otherwise delete for every device; that one keeps its tombstone. Undo and reopen
 *  remove recent marks and still can. Returns the patch as applied, for the live echo. */
export function applyStatePatch(items: Record<string, Mark>, patch: Record<string, Mark | null>, now: number): Record<string, Mark | null> {
  const applied: Record<string, Mark | null> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null && doneOld(items[k], now)) items[k] = applied[k] = tombstone(items[k]);
    else if (v === null) (delete items[k], (applied[k] = null));
    else items[k] = applied[k] = v;
  }
  return applied;
}
