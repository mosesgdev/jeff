// What a session means for Alex, from its data alone (no guessing): the one place that decides "braucht dich",
// "läuft" and "neu" for Jeff's main view, the Bereich pages and the narrow list. The iPhone mirrors these rules
// in ios/Jeff/Core/HomeStatus.swift. DESIGN.md "Jeff-Hauptansicht" and PRODUCT.md §8 describe them.
//
// - Braucht dich: only what really waits for Alex. `waiting` (an approval, a T3 question, a secret, or a plain
//   wait), an answer that ends in a question with choices (`ask.options`, the Eingang shows it as a decision
//   card), or a fresh failure (Blockiert, as in the Eingang: not closed, at most two days old).
// - Läuft: `running`. RULE (Alex, 21 Dec): the state follows only the agent's turn. A server the session left
//   running (`workers[].server`, a dev or preview server) never makes it "läuft"; it shows as a badge. Nor does a
//   watcher (`workers[].wait`, Alex 22 Dec: a Wächter only waits for something, `JEFF_WAIT=1` or a script named
//   watch.sh / watch-*.sh / wait-*.sh / *-when-idle.py): the session stays answered, with "Wächter läuft im Hintergrund" and
//   its own stop. Only a batch worker holds an answered session as running (`heldByWorkers`,
//   server/sessions/workers.ts classify); its chat then says "Arbeitet im Hintergrund", never "Denkt nach"
//   (that is only for a real turn of the agent: heldInBackground).
// - Neu: `replied` that Alex has not opened since it answered (`seenAt` < `stateAt`). A replied session is never
//   "braucht dich" by itself.
// - Gesehen: `replied` that Alex has opened. RULE (Alex, 15 Dec): opening only takes away "neu"; only Erledigt
//   (closedAt), Archivieren or age (SEEN_MAX_MS) take a session off the main view, the narrow list and the
//   iPhone. Opened ≠ done: Alex read sessions that vanished after a visit as "erledigt". Don't build it back.
// - Orchestrator rule: a child that waits makes its parent "braucht dich", a child that runs makes it "läuft".
// - Counts ("3 laufen") are the rows that show that word, child rows included.
import type { Session } from "./sessions.ts";
import { byActivity, lastActive } from "./sessionOrder.ts";

/** Which kind of "braucht dich": the word the row shows. `wartet` when the data says no more. */
export type NeedKind = "freigabe" | "frage" | "blockiert" | "wartet";
export type HomeKind = { k: "need"; need: NeedKind } | { k: "run" } | { k: "neu" } | { k: "seen" } | { k: "rest" } | { k: "off" };

/** A failure counts as "blockiert" for two days (the Eingang's rule, web/src/ui/eingang/model.ts). */
export const FAIL_FRESH_MS = 2 * 86_400_000;

/** A seen answer with no activity for seven days leaves the main view (age is the only way out besides Erledigt
 *  and Archivieren; opening never is). The iPhone uses the same value (HomeStatus.seenMax). */
export const SEEN_MAX_MS = 7 * 86_400_000;

const changedAt = (s: Session) => s.stateAt ?? s.updatedAt;
const activeOf = (s: Session) => s.activeAt ?? s.stateAt ?? s.updatedAt;

type SessionWorker = NonNullable<Session["workers"]>[number];
/** A batch worker: the only kind that counts as work (not a server, not a watcher). */
export const isBatch = (w: SessionWorker) => !w.server && !w.wait;
/** The batch workers a session runs. */
export const batchWorkersOf = (s?: Session | null): SessionWorker[] => (s?.workers ?? []).filter(isBatch);
/** The watchers a session left waiting (they only wait for something). */
export const waitersOf = (s?: Session | null): SessionWorker[] => (s?.workers ?? []).filter((w) => w.wait && !w.server);

/** Running only because of workers, and none of them is a batch (servers, watchers): not "läuft". */
export const heldWithoutWork = (s: Session) => s.state === "running" && !!s.heldByWorkers && !(s.workers ?? []).some(isBatch);

/** Running because batch workers hold it after the agent's turn ended: "Arbeitet im Hintergrund", not "Denkt nach". */
export const heldInBackground = (s?: Session | null) => !!s && s.state === "running" && !!s.heldByWorkers && batchWorkersOf(s).length > 0;

/** What a session's chat shows. `turn`: a real turn of the agent ("Denkt nach", the working line, the
 *  composer's stop), from the live chat when it is loaded (`live`), else from the stored state unless workers only
 *  hold it. `background`: batch workers that run on after the turn ("Arbeitet im Hintergrund"). Watchers and
 *  servers are neither. */
export function chatActivity(s: Session | null | undefined, live: string | null, otherTurn = false): { turn: boolean; background: SessionWorker[] } {
  const turn = live === "running" || (live == null && s?.state === "running" && !s.heldByWorkers) || otherTurn;
  return { turn, background: batchWorkersOf(s) };
}

/** Replied and not opened since. */
export const isNew = (s: Session) => s.state === "replied" && (s.seenAt ?? 0) < changedAt(s);

/** The session on its own (no children). `off`: not on the main view (closed, archived, old failure, a seen
 *  answer without activity for SEEN_MAX_MS). Opening alone never makes it `off`. */
export function ownKind(s: Session, now = Date.now()): HomeKind {
  if (s.archived) return { k: "off" };
  // Held as running by workers that are all servers or watchers (an older rule, before it re-polled): it has answered.
  if (heldWithoutWork(s)) s = { ...s, state: "replied" };
  // A side question (/btw, a T3 side chat) never needs Alex: it only shows while it runs.
  if (s.side && s.parent) return s.state === "running" ? { k: "run" } : { k: "off" };
  switch (s.state) {
    case "waiting": {
      const p = s.preview ?? "";
      if (p.startsWith("Freigabe:")) return { k: "need", need: "freigabe" };
      if (s.ask?.question) return { k: "need", need: "frage" };
      return { k: "need", need: "wartet" };
    }
    case "replied":
      // An answer that ends with lettered choices is a question Alex answers (the Eingang's decision card).
      if (s.ask?.options?.length) return { k: "need", need: "frage" };
      if (s.closedAt) return { k: "off" };
      if (isNew(s)) return { k: "neu" };
      // Opened: it stays (grey, after the new ones) until Erledigt, Archivieren or a week without activity.
      return now - activeOf(s) < SEEN_MAX_MS ? { k: "seen" } : { k: "off" };
    case "failed":
      return !s.closedAt && now - changedAt(s) < FAIL_FRESH_MS ? { k: "need", need: "blockiert" } : { k: "off" };
    case "running":
      return { k: "run" };
    case "idle":
      return { k: "rest" };
    default:
      return { k: "off" };
  }
}

/** With the orchestrator rule: a waiting child makes the parent "braucht dich" (the child's kind of need), a
 *  running child makes it "läuft" unless the parent itself needs Alex. */
export function kindOf(s: Session, kids: Session[] = [], now = Date.now()): HomeKind {
  const own = ownKind(s, now);
  if (own.k === "need") return own;
  const kn = kids.map((k) => ownKind(k, now));
  const needKid = kn.find((k) => k.k === "need" && k.need !== "blockiert");
  if (needKid) return needKid;
  if (own.k === "run" || kn.some((k) => k.k === "run")) return { k: "run" };
  return own;
}

/** Which sessions sit indented under their parent in one list, and which are rows of their own. A child stands under its
 *  parent wherever that one is in the same list (`holds`), also from another project or Bereich (a call starts work
 *  everywhere; Alex, 29 Dec). Where the parent is not in the list, the child is a row of its own, so it never goes
 *  missing in its own Bereich or project; and it is never in one list twice. A /branch copy is a session of its own,
 *  a side question (/btw) always belongs to its session. The iPhone: HomeStatus.nested. */
export function nestedIn(all: Session[], holds: (parent: Session) => boolean = () => true): (s: Session) => boolean {
  const byId = new Map(all.map((s) => [s.id, s]));
  return (s) => {
    const p = s.parent && !s.branch ? byId.get(s.parent) : undefined;
    return !!p && !p.archived && (!!s.side || holds(p));
  };
}

/** One line of "Braucht dich": the session that waits itself and, for an Unter-Session, the one it sits under. */
export type NeedRow = { s: Session; kind: HomeKind; top: Session };

/** What waits for Alex, for the section at the top of the side list and the number on "Liste zeigen" (SessionTree.tsx,
 *  DESIGN.md "Braucht dich"): newest first, over every project of the Bereich `scope` (none = everywhere). A waiting
 *  Unter-Session stands there itself and not its Haupt-Session, unless that one waits too. The same rules as
 *  `kindOf`: an Unter-Session's failure is its parent's business, a side question never waits. */
export function needRows(all: Session[], scope?: string | null, now = Date.now()): NeedRow[] {
  const byId = new Map(all.map((s) => [s.id, s]));
  const out: NeedRow[] = [];
  for (const s of all) {
    const kind = ownKind(s, now);
    if (kind.k !== "need") continue;
    const p = s.parent && !s.branch ? byId.get(s.parent) : undefined;
    // Its Haupt-Session in another Bereich is not in this list (nestedIn): then it stands for itself.
    const top = p && !p.archived && (s.side || !scope || p.area === scope) ? p : s;
    if (top !== s && kind.need === "blockiert") continue;
    if (scope && top.area !== scope) continue;
    out.push({ s, kind, top });
  }
  return out.sort((a, b) => activeOf(b.s) - activeOf(a.s));
}

export const rank = (k: HomeKind) => ({ need: 0, run: 1, neu: 2, seen: 3, rest: 4, off: 5 })[k.k];
export const isNeed = (k: HomeKind) => k.k === "need";

/** The status word in a row. */
export function wordOf(k: HomeKind): string {
  if (k.k === "need") return { freigabe: "Freigabe", frage: "Frage", blockiert: "Blockiert", wartet: "Braucht dich" }[k.need];
  if (k.k === "run") return "Läuft";
  if (k.k === "neu" || k.k === "seen") return "Fertig";
  if (k.k === "rest") return "Bereit";
  // One word for finished (Alex, 19 Dec): "Fertig"; "Erledigt" is only the action that closes a session.
  return "Fertig";
}

export type HomeRow = { s: Session; kind: HomeKind; kids: Session[] };
export type HomeGroup = {
  /** The Bereich's id; "" = sessions without one. */
  id: string;
  name: string;
  rows: HomeRow[];
  need: number;
  blocked: number;
  run: number;
  neu: number;
  /** Seen answers: rows of the group (they count for the five rows and "N weitere"), never in "N neu". */
  seen: number;
  last: number;
};

/** Jeff's main view: one group per Bereich with what needs Alex, runs, is new or was opened and not closed. Children sit under their parent
 *  (not as rows of their own); a group without such a session is left out. Groups with something waiting first,
 *  then by last activity. Rows: braucht dich → läuft → neu → gesehen → rest, each newest first. */
export function homeGroups(sessions: Session[], areas: { id: string; name: string }[], now = Date.now()): HomeGroup[] {
  const known = new Set(areas.map((a) => a.id));
  // A /branch copy is a session of its own; workers and side questions sit under their parent.
  const nested = nestedIn(sessions);
  const kidsOf = new Map<string, Session[]>();
  for (const s of sessions) if (!s.archived && nested(s)) kidsOf.set(s.parent!, [...(kidsOf.get(s.parent!) ?? []), s]);
  const groups = new Map<string, HomeGroup>();
  for (const s of sessions) {
    if (s.archived || nested(s)) continue;
    const kids = (kidsOf.get(s.id) ?? []).sort(byActivity());
    const kind = kindOf(s, kids, now);
    if (kind.k === "off") continue;
    const id = s.area && known.has(s.area) ? s.area : "";
    const g = groups.get(id) ?? { id, name: id ? areas.find((a) => a.id === id)!.name : "Ohne Bereich", rows: [], need: 0, blocked: 0, run: 0, neu: 0, seen: 0, last: 0 };
    // Under a row: its children that wait or run. A child's answer already went to its parent (the orchestrator
    // reports it), so finished children stay on the Bereich page.
    const shown = kids.filter((k) => ["need", "run"].includes(ownKind(k, now).k));
    g.rows.push({ s, kind, kids: shown });
    // The counts are the rows that show the word, child rows included (Alex, 15 Dec: "4 laufen" must match the
    // "Läuft" rows he sees). The same on the iPhone (Core/HomeStatus.swift).
    for (const k of [kind, ...shown.map((x) => ownKind(x, now))]) {
      if (k.k === "need") k.need === "blockiert" ? g.blocked++ : g.need++;
      else if (k.k === "run") g.run++;
      else if (k.k === "neu") g.neu++;
      else if (k.k === "seen") g.seen++;
    }
    g.last = Math.max(g.last, activeOf(s), ...kids.map(activeOf));
    groups.set(id, g);
  }
  const list = [...groups.values()].filter((g) => g.need + g.blocked + g.run + g.neu + g.seen > 0);
  // Within a rank newest activity first, a child's activity counting for its parent (lib/sessionOrder.ts).
  for (const g of list) g.rows.sort((a, b) => rank(a.kind) - rank(b.kind) || lastActive(b.s, kidsOf.get(b.s.id)) - lastActive(a.s, kidsOf.get(a.s.id)));
  return list.sort((a, b) => Number(b.need + b.blocked > 0) - Number(a.need + a.blocked > 0) || b.last - a.last);
}

/** The rows a group shows before "N weitere": at most `max`, never hiding a waiting or running row while there is
 *  room (the order already puts them first). */
export const visibleRows = (g: HomeGroup, max = 5) => g.rows.slice(0, max);

/** "1 braucht dich · 1 blockiert · 3 laufen · 6 neu" as parts (blue ones marked). */
export function countParts(c: { need: number; blocked: number; run: number; neu: number }): { text: string; blue: boolean }[] {
  return [
    c.need > 0 && { text: `${c.need} ${c.need === 1 ? "braucht" : "brauchen"} dich`, blue: true },
    c.blocked > 0 && { text: `${c.blocked} blockiert`, blue: true },
    c.run > 0 && { text: `${c.run} ${c.run === 1 ? "läuft" : "laufen"}`, blue: false },
    c.neu > 0 && { text: `${c.neu} neu`, blue: false },
  ].filter(Boolean) as { text: string; blue: boolean }[];
}

/** The whole page: summed over the groups. */
export const totals = (gs: HomeGroup[]) => gs.reduce((t, g) => ({ need: t.need + g.need, blocked: t.blocked + g.blocked, run: t.run + g.run, neu: t.neu + g.neu }), { need: 0, blocked: 0, run: 0, neu: 0 });
