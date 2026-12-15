// What a session means for Alex, from its data alone (no guessing): the one place that decides "braucht dich",
// "läuft" and "neu" for Jeff's main view, the Bereich pages and the narrow list. The iPhone mirrors these rules
// in ios/Jeff/Core/HomeStatus.swift. DESIGN.md "Jeff-Hauptansicht" and PRODUCT.md §8 describe them.
//
// - Braucht dich: only what really waits for Alex. `waiting` (an approval, a T3 question, a secret, or a plain
//   wait), an answer that ends in a question with choices (`ask.options`, the Eingang shows it as a decision
//   card), or a fresh failure (Blockiert, as in the Eingang: not closed, at most two days old).
// - Läuft: `running`.
// - Neu: `replied` that Alex has not opened since it answered (`seenAt` < `stateAt`). Opening or "Erledigt"
//   takes it out. A replied session is never "braucht dich" by itself.
// - Orchestrator rule: a child that waits makes its parent "braucht dich", a child that runs makes it "läuft".
// - Counts ("3 laufen") are the rows that show that word, child rows included.
import type { Session } from "./sessions.ts";
import { byActivity, lastActive } from "./sessionOrder.ts";

/** Which kind of "braucht dich": the word the row shows. `wartet` when the data says no more. */
export type NeedKind = "freigabe" | "frage" | "blockiert" | "wartet";
export type HomeKind = { k: "need"; need: NeedKind } | { k: "run" } | { k: "neu" } | { k: "rest" } | { k: "off" };

/** A failure counts as "blockiert" for two days (the Eingang's rule, web/src/ui/eingang/model.ts). */
export const FAIL_FRESH_MS = 2 * 86_400_000;

const changedAt = (s: Session) => s.stateAt ?? s.updatedAt;

/** Replied and not opened since. */
export const isNew = (s: Session) => s.state === "replied" && (s.seenAt ?? 0) < changedAt(s);

/** The session on its own (no children). `off`: not on the main view (closed, seen, old failure, archived). */
export function ownKind(s: Session, now = Date.now()): HomeKind {
  if (s.archived) return { k: "off" };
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
      return isNew(s) ? { k: "neu" } : { k: "off" };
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

export const rank = (k: HomeKind) => ({ need: 0, run: 1, neu: 2, rest: 3, off: 4 })[k.k];
export const isNeed = (k: HomeKind) => k.k === "need";

/** The status word in a row. */
export function wordOf(k: HomeKind): string {
  if (k.k === "need") return { freigabe: "Freigabe", frage: "Frage", blockiert: "Blockiert", wartet: "Braucht dich" }[k.need];
  if (k.k === "run") return "arbeitet";
  if (k.k === "neu") return "Fertig";
  if (k.k === "rest") return "Bereit";
  return "Erledigt";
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
  last: number;
};

const activeOf = (s: Session) => s.activeAt ?? s.stateAt ?? s.updatedAt;

/** Jeff's main view: one group per Bereich with what needs Alex, runs or is new. Children sit under their parent
 *  (not as rows of their own); a group without such a session is left out. Groups with something waiting first,
 *  then by last activity. Rows: braucht dich → läuft → neu → rest, each newest first. */
export function homeGroups(sessions: Session[], areas: { id: string; name: string }[], now = Date.now()): HomeGroup[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const known = new Set(areas.map((a) => a.id));
  // A /branch copy is a session of its own; workers and side questions sit under their parent.
  const nested = (s: Session) => !!s.parent && !s.branch && !!byId.get(s.parent) && !byId.get(s.parent)!.archived;
  const kidsOf = new Map<string, Session[]>();
  for (const s of sessions) if (!s.archived && nested(s)) kidsOf.set(s.parent!, [...(kidsOf.get(s.parent!) ?? []), s]);
  const groups = new Map<string, HomeGroup>();
  for (const s of sessions) {
    if (s.archived || nested(s)) continue;
    const kids = (kidsOf.get(s.id) ?? []).sort(byActivity());
    const kind = kindOf(s, kids, now);
    if (kind.k === "off") continue;
    const id = s.area && known.has(s.area) ? s.area : "";
    const g = groups.get(id) ?? { id, name: id ? areas.find((a) => a.id === id)!.name : "Ohne Bereich", rows: [], need: 0, blocked: 0, run: 0, neu: 0, last: 0 };
    // Under a row: its children that wait or run. A child's answer already went to its parent (the orchestrator
    // reports it), so finished children stay on the Bereich page.
    const shown = kids.filter((k) => ["need", "run"].includes(ownKind(k, now).k));
    g.rows.push({ s, kind, kids: shown });
    // The counts are the rows that show the word, child rows included (Alex, 15 Dec: "4 laufen" must match the
    // "arbeitet" rows he sees). The same on the iPhone (Core/HomeStatus.swift).
    for (const k of [kind, ...shown.map((x) => ownKind(x, now))]) {
      if (k.k === "need") k.need === "blockiert" ? g.blocked++ : g.need++;
      else if (k.k === "run") g.run++;
      else if (k.k === "neu") g.neu++;
    }
    g.last = Math.max(g.last, activeOf(s), ...kids.map(activeOf));
    groups.set(id, g);
  }
  const list = [...groups.values()].filter((g) => g.need + g.blocked + g.run + g.neu > 0);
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
