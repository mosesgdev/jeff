// The wide Bereich page (Alex, 22 Dec; DESIGN.md "Bereichsansicht"): every session of the Bereich exactly once.
//   Braucht dich   what waits for Alex (lib/homeStatus.ts "need"), the longest open first
//   Projekte       projects with open work: their running and newly answered sessions (the page shows three, then
//                  "+N weitere"); a waiting one only counts there ("1 wartet"), it already stands under Braucht dich.
//                  Below them, in the same list, every open project without open work as one compact line with its
//                  last activity (Alex, 23 Dec: never folded away, "aus den Augen aus dem Sinn")
//   Ohne Projekt   the same for sessions without a project
//   (right column) Zuletzt fertig: opened answers, closed and idle sessions
// Unter-Sessions sit under their parent while they run or wait; finished ones are only counted (+N). One whose parent
// is in another Bereich (in a project's view: another project) is a row of its own (homeStatus.ts nestedIn).
// Counts are the rows that show the word, child rows included (the head line "1 braucht dich · 3 laufen" is the
// sum of what is below). The iPhone builds the same in ios/Jeff/Views/Bereich.swift.
import type { Session } from "./sessions.ts";
import type { Project } from "./projects.ts";
import { isActiveCoordinator } from "./coordinator.ts";
import { kindOf, nestedIn, ownKind, type HomeKind } from "./homeStatus.ts";
import { activeOf, byActivity, lastActive } from "./sessionOrder.ts";

export type BRow = { s: Session; kind: HomeKind; /** running or waiting children, shown under it */ kids: Session[]; /** finished children, only counted */ more: number };
export type BCount = { need: number; run: number; neu: number };
export type BProject = BCount & { p: Project; rows: BRow[]; last: number; /** its coordinator's conversation (on) */ coord?: Session };
export type BereichModel = {
  need: BRow[];
  /** Projects with open work (waiting, running or a new answer), the busiest first. */
  open: BProject[];
  /** Open projects without open work, the last active first: one compact line each, always shown. */
  quiet: Project[];
  /** When something last happened in a quiet project: its newest session, else its folder (Project.updated). */
  quietLast: Record<string, number>;
  /** Closed projects without open work: "Abgeschlossen (N)". */
  closed: Project[];
  /** Sessions without a project (or whose project is gone), running or newly answered. */
  loose: BRow[];
  loseCount: BCount;
  /** Finished, newest first: the right column's "Zuletzt fertig". */
  fertig: Session[];
  counts: BCount;
};

const isOpen = (k: HomeKind) => k.k === "run" || k.k === "neu";
const add = (c: BCount, k: HomeKind) => (k.k === "need" ? c.need++ : k.k === "run" ? c.run++ : k.k === "neu" ? c.neu++ : 0);

/** `projects` null while loading: sessions keep their project id then (shown under its id). `only`: the project's own
 *  view, a list of its own: a child whose parent is in another project is a row there. */
export function bereichModel(sessions: Session[], area: string, projects: Project[] | null, now = Date.now(), only?: string | null): BereichModel {
  // A project's coordinator (switched on) is the project's conversation, not a row: its sub-sessions stand in the
  // project like any session, and it only adds what waits for Alex or is new from it, never "läuft".
  const coord = (s: Session | undefined) => !!s && isActiveCoordinator(s, projects);
  const nested = nestedIn(sessions, (p) => (p.area ?? "") === area && (!only || p.project === only) && !coord(p));
  const kidsBy = new Map<string, Session[]>();
  for (const k of sessions) if (!k.archived && nested(k)) kidsBy.set(k.parent!, [...(kidsBy.get(k.parent!) ?? []), k]);
  const kidsOf = (id: string) => (kidsBy.get(id) ?? []).sort(byActivity());
  const all = sessions.filter((s) => (s.area ?? "") === area && !s.archived && !nested(s));
  const coords = all.filter(coord);
  const top = all.filter((s) => !coord(s));
  const known = new Map((projects ?? []).map((p) => [p.id, p]));
  const projOf = (s: Session): Project | null => {
    if (!s.project) return null;
    const p = known.get(s.project);
    if (p) return p;
    // Still loading: keep it under its id, so nothing jumps to "Ohne Projekt" and back.
    return projects ? null : { id: s.project, area, name: s.project, path: "", aliases: [], people: [], updated: 0, closed: null };
  };
  const need: BRow[] = [];
  const loose: BRow[] = [];
  const loseCount: BCount = { need: 0, run: 0, neu: 0 };
  const groups = new Map<string, BProject>();
  const fertig: Session[] = [];
  const counts: BCount = { need: 0, run: 0, neu: 0 };
  for (const s of top) {
    const kids = kidsOf(s.id);
    const kind = kindOf(s, kids, now);
    const p = projOf(s);
    const g = p ? (groups.get(p.id) ?? { p, rows: [], need: 0, run: 0, neu: 0, last: 0 }) : null;
    if (kind.k === "need") {
      need.push({ s, kind, kids: [], more: 0 });
      counts.need++;
      if (g) (g.need++, (g.last = Math.max(g.last, lastActive(s, kids))), groups.set(g.p.id, g));
      else loseCount.need++;
      continue;
    }
    if (isOpen(kind)) {
      const shown = kids.filter((k) => ["need", "run"].includes(ownKind(k, now).k));
      const row: BRow = { s, kind, kids: shown, more: kids.length - shown.length };
      const c = g ?? loseCount;
      for (const k of [kind, ...shown.map((x) => ownKind(x, now))]) add(c, k), add(counts, k);
      if (g) (g.rows.push(row), (g.last = Math.max(g.last, lastActive(s, kids))), groups.set(g.p.id, g));
      else loose.push(row);
      continue;
    }
    if (s.state === "replied" || s.state === "done" || s.state === "idle") fertig.push(s);
  }
  for (const c of coords) {
    const p = projOf(c);
    if (!p) continue;
    const g = groups.get(p.id) ?? { p, rows: [], need: 0, run: 0, neu: 0, last: 0 };
    g.coord = c;
    const k = ownKind(c, now);
    if (k.k === "need" || k.k === "neu") (add(g, k), add(counts, k), (g.last = Math.max(g.last, activeOf(c))), groups.set(p.id, g));
  }
  const last = (r: BRow) => lastActive(r.s, kidsOf(r.s.id));
  // Within a group: running before new answers, newest activity first.
  const order = (a: BRow, b: BRow) => Number(a.kind.k !== "run") - Number(b.kind.k !== "run") || last(b) - last(a);
  for (const g of groups.values()) g.rows.sort(order);
  loose.sort(order);
  need.sort((a, b) => last(b) - last(a));
  const open = [...groups.values()].sort((a, b) => Number(!a.need) - Number(!b.need) || Number(!a.run) - Number(!b.run) || b.last - a.last);
  const busy = new Set(open.map((g) => g.p.id));
  const seen = new Map<string, number>();
  for (const s of sessions) if ((s.area ?? "") === area && s.project) seen.set(s.project, Math.max(seen.get(s.project) ?? 0, activeOf(s)));
  const quietLast: Record<string, number> = {};
  for (const p of projects ?? []) if (!p.closed && !busy.has(p.id)) quietLast[p.id] = Math.max(seen.get(p.id) ?? 0, p.updated || 0);
  const quiet = (projects ?? []).filter((p) => p.id in quietLast).sort((a, b) => quietLast[b.id] - quietLast[a.id] || a.name.localeCompare(b.name, "de"));
  const closed = (projects ?? []).filter((p) => p.closed && !busy.has(p.id)).sort((a, b) => b.closed! - a.closed!);
  fertig.sort((a, b) => activeOf(b) - activeOf(a));
  return { need, open, quiet, quietLast, closed, loose, loseCount, fertig, counts };
}

/** "1 wartet · 2 laufen · 1 neu": a project's state at the row's end (the head's short words). */
/** How many session lines a project with open work shows on the Bereich page; the rest is "+N weitere" (into the
 *  project). Running ones come first (the rows' order). */
export const PROJECT_ROWS = 3;

export function stateLine(c: BCount): string {
  return [c.need && `${c.need} ${c.need === 1 ? "wartet" : "warten"}`, c.run && `${c.run} ${c.run === 1 ? "läuft" : "laufen"}`, c.neu && `${c.neu} neu`].filter(Boolean).join(" · ");
}

/** The head line: "1 braucht dich · 3 laufen · 1 neu", else "Alles ruhig". */
export function headLine(c: BCount): string {
  return [c.need && `${c.need} ${c.need === 1 ? "braucht" : "brauchen"} dich`, c.run && `${c.run} ${c.run === 1 ? "läuft" : "laufen"}`, c.neu && `${c.neu} neu`].filter(Boolean).join(" · ") || "Alles ruhig";
}
