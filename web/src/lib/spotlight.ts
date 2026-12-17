// Jeff Spotlight (the floating quick panel, app/spotlight.cjs + ui/views/Spotlight.tsx): what it lists, what a
// key does. Pure, so the Escape ladder, Tab → "Jeff fragen" and the selection are tested without a window
// (spotlight.test.ts). Rules: DESIGN.md "Spotlight".
import { kindOf } from "./homeStatus.ts";
import type { Session } from "./sessions.ts";

export const MAX_ROWS = 5;
/** Reopened within this time, the panel shows what it showed; later it starts fresh. */
export const KEEP_MS = 60_000;

export type Mode = "list" | "answer";
export type SpotState = { q: string; mode: Mode; sel: number; /** The session asked from the panel (answer view). */ session: string | null };
export const EMPTY: SpotState = { q: "", mode: "list", sel: 0, session: null };

export type HitKind = "session" | "area" | "eingang";
export type Hit = { kind: HitKind; id: string; title: string; sub?: string; /** The main window's view (index.tsx View). */ view: string; session?: Session };
export type EingangEntry = { id: string; title: string; sub?: string };

const nested = (s: Session) => !!s.parent && !s.branch;
const activeAt = (s: Session) => s.activeAt ?? s.updatedAt;
const fold = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** How well `title` matches `q`: 3 = starts with it, 2 = a word starts with it, 1 = contains it, 0 = no. Every
 *  word of the query must be found. */
export function score(title: string, q: string): number {
  const t = fold(title);
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  let best = 3;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    const s = i === 0 ? 3 : new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(t) ? 2 : 1;
    best = Math.min(best, s);
  }
  return best;
}

/** Sessions that wait for Alex (a question, an approval, a fresh failure), newest first. */
export function needRows(sessions: Session[], now = Date.now()): Session[] {
  const kids = (id: string) => sessions.filter((k) => k.parent === id && nested(k));
  return sessions
    .filter((s) => !s.archived && !nested(s) && kindOf(s, kids(s.id), now).k === "need")
    .sort((a, b) => activeAt(b) - activeAt(a))
    .slice(0, MAX_ROWS);
}

/** The last sessions Alex or Jeff touched, without the ones already under "Braucht dich". */
export function recentRows(sessions: Session[], need: Session[]): Session[] {
  const skip = new Set(need.map((s) => s.id));
  return sessions
    .filter((s) => !s.archived && !nested(s) && !skip.has(s.id))
    .sort((a, b) => activeAt(b) - activeAt(a))
    .slice(0, MAX_ROWS);
}

/** Matches for what Alex typed: sessions (title), Bereiche (name), Eingang (title), best first in each group. */
export function hits(q: string, data: { sessions: Session[]; areas: { id: string; name: string }[]; eingang: EingangEntry[] }): Hit[] {
  if (!q.trim()) return [];
  const rank = <T,>(xs: T[], title: (x: T) => string, tie: (x: T) => number, max: number) =>
    xs
      .map((x) => ({ x, s: score(title(x), q) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || tie(b.x) - tie(a.x))
      .slice(0, max)
      .map((r) => r.x);
  const sessions = rank(
    data.sessions.filter((s) => !s.side),
    (s) => s.title,
    (s) => (s.archived ? 0 : 1e13) + activeAt(s),
    6,
  ).map<Hit>((s) => ({ kind: "session", id: s.id, title: s.title, sub: s.archived ? "Archiviert" : undefined, view: `session:${s.id}`, session: s }));
  const areas = rank(data.areas, (a) => a.name, () => 0, 3).map<Hit>((a) => ({ kind: "area", id: a.id, title: a.name, view: a.id ? `bereich:${a.id}` : "jeff" }));
  const eingang = rank(data.eingang, (e) => e.title, () => 0, 4).map<Hit>((e) => ({ kind: "eingang", id: e.id, title: e.title, sub: e.sub, view: "eingang" }));
  return [...sessions, ...areas, ...eingang];
}

/** Tab leads to "Jeff fragen" (and the hint shows) only with text typed: a new session in the list, a follow-up
 *  in the answer view. */
export const tabAsks = (st: SpotState) => st.q.trim().length > 0;

export type Key = { key: string; meta?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean; composing?: boolean };
export type Effect =
  | { t: "none" }
  | { t: "close" }
  | { t: "ask"; text: string }
  | { t: "follow"; text: string; session: string }
  | { t: "open"; index: number }
  | { t: "handoff"; session: string | null; index: number | null };
export type Step = { state: SpotState; effect: Effect; /** The page keeps the browser's own behaviour for this key. */ pass?: boolean };

/** One key in the panel. `rows`: how many rows the list shows now (matches, or Braucht dich + Zuletzt). */
export function onKey(st: SpotState, k: Key, rows: number): Step {
  const none = (state: SpotState = st): Step => ({ state, effect: { t: "none" } });
  if (k.composing) return { ...none(), pass: true };
  if (k.key === "Escape") {
    // The ladder: clear what is typed, then one step back (answer → list), at the top close.
    if (st.q) return none({ ...st, q: "", sel: 0 });
    if (st.mode === "answer") return none({ ...st, mode: "list", sel: 0 });
    return { state: st, effect: { t: "close" } };
  }
  if ((k.key === "j" || k.key === "J") && k.meta) {
    const index = st.mode === "list" && rows > 0 ? st.sel : null;
    return { state: st, effect: { t: "handoff", session: st.mode === "answer" ? st.session : null, index } };
  }
  if (k.key === "Tab" && !k.shift && !k.meta && !k.alt && !k.ctrl) {
    if (!tabAsks(st)) return none();
    const text = st.q.trim();
    if (st.mode === "answer" && st.session) return { state: { ...st, q: "" }, effect: { t: "follow", text, session: st.session } };
    return { state: { ...st, q: "", mode: "answer", sel: 0 }, effect: { t: "ask", text } };
  }
  if (k.key === "Enter" && !k.shift) {
    if (st.mode === "answer") {
      if (!st.q.trim() || !st.session) return none();
      return { state: { ...st, q: "" }, effect: { t: "follow", text: st.q.trim(), session: st.session } };
    }
    if (rows > 0) return { state: st, effect: { t: "open", index: Math.min(st.sel, rows - 1) } };
    // Nothing matches: Enter asks Jeff too, so a typed question never goes nowhere.
    if (st.q.trim()) return { state: { ...st, q: "", mode: "answer", sel: 0 }, effect: { t: "ask", text: st.q.trim() } };
    return none();
  }
  if ((k.key === "ArrowDown" || k.key === "ArrowUp") && st.mode === "list") {
    if (!rows) return none();
    const d = k.key === "ArrowDown" ? 1 : -1;
    return none({ ...st, sel: Math.max(0, Math.min(rows - 1, st.sel + d)) });
  }
  return { ...none(), pass: true };
}

/** Typing replaces the query and selects the first match again. */
export const typed = (st: SpotState, q: string): SpotState => ({ ...st, q, sel: 0 });

/** Shown again: within KEEP_MS the last state stays, after that the panel starts fresh. */
export const reopened = (st: SpotState, hiddenAt: number | null, now = Date.now()): SpotState => (hiddenAt != null && now - hiddenAt > KEEP_MS ? EMPTY : st);
