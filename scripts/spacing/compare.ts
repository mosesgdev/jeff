// What is new against the state that is live: nobody keeps a list. Every violation now must be one that was there
// before, one for one, so a file's sum can only fall and an old one cannot be swapped for another.
//
// Renames and moves are not new violations, but they need proof, else a swap would pass as one:
//   same place        same file, selector (or a part of its list), property and value; @media may have changed
//   moved             the same selector, property and value left another file
//   renamed           the rule or function is gone under its old name, and the new one has nearly the same content
//                     (or, when small, exactly the same content in the same spot)
//   better            a raw margin became a token (still a margin, so still counted); a number in Swift got a name
//                     and kept its value (T.barRoom for 120: still off the scale, so still counted)
import type { Item, Scan, Unit } from "./scan.ts";

export type Result = { fresh: Item[]; files: Map<string, { before: number; now: number }>; moved: number };

const near = (a: Unit, b: Unit) => {
  const x = new Set(a.body);
  const y = new Set(b.body);
  let same = 0;
  for (const l of x) if (y.has(l)) same++;
  return { same, ratio: same / Math.max(1, x.size + y.size - same) };
};
const place = (u: { file: string; ctx: string; key: string }) => `${u.file}|${u.key}`;
/** The unit an item stands in: a CSS rule by its selector list, code by its function. */
const unitKey = (i: Item) => (/\.css$/.test(i.file) || !/ (<|style$)/.test(i.sels[0]) ? i.sels.join(",") : i.sels[0].replace(/ (<.*|style)$/, ""));

/** New unit → the old unit it was, for units whose old name is gone and whose new name was not there. */
function renames(old: Scan, now: Scan): Map<string, string> {
  const had = new Set(old.units.map(place));
  const has = new Set(now.units.map(place));
  const gone = old.units.filter((u) => !has.has(place(u)) && u.body.length);
  const come = now.units.filter((u) => !had.has(place(u)) && u.body.length);
  const beside = (all: Unit[]) => {
    const m = new Map<Unit, string[]>();
    const by = new Map<string, Unit[]>();
    for (const u of all) by.set(u.file, [...(by.get(u.file) ?? []), u]);
    for (const us of by.values()) us.forEach((u, i) => m.set(u, [us[i - 1]?.key ?? "^", us[i + 1]?.key ?? "$"]));
    return m;
  };
  const wasBy = beside(old.units);
  const isBy = beside(now.units);
  const pairs: { a: Unit; b: Unit; score: number }[] = [];
  for (const b of come)
    for (const a of gone) {
      if ((b.n ?? 1) > (a.n ?? 1)) continue; // one more selector on a rule is a new place, not a rename
      const { same, ratio } = near(a, b);
      const spot = a.file === b.file && wasBy.get(a)!.some((k, i) => k === isBy.get(b)![i]);
      if ((ratio >= 0.6 && same >= 3) || (ratio === 1 && spot)) pairs.push({ a, b, score: ratio + (a.file === b.file ? 0.2 : 0) + (spot ? 0.1 : 0) });
    }
  pairs.sort((x, y) => y.score - x.score);
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const { a, b } of pairs) if (!out.has(place(b)) && !taken.has(place(a))) (out.set(place(b), place(a)), taken.add(place(a)));
  return out;
}

export function compare(old: Scan, now: Scan): Result {
  const left = new Set(old.items);
  let open = [...now.items];
  let moved = 0;
  const pass = (ok: (n: Item, o: Item) => boolean, move = false) => {
    open = open.filter((n) => {
      for (const o of left)
        if (ok(n, o)) {
          left.delete(o);
          if (move) moved++;
          return false;
        }
      return true;
    });
  };
  const part = (n: Item, o: Item) => n.sels.every((s) => o.sels.includes(s));
  const what = (n: Item, o: Item) => n.prop === o.prop && (n.value === o.value || (n.num !== undefined && n.num === o.num));
  pass((n, o) => n.file === o.file && n.ctx === o.ctx && part(n, o) && what(n, o));
  pass((n, o) => n.file === o.file && part(n, o) && what(n, o));
  pass((n, o) => n.file === o.file && part(n, o) && n.prop === o.prop && n.kind === "außen" && o.kind !== "außen");
  pass((n, o) => part(n, o) && what(n, o), true);
  if (open.length && left.size) {
    const was = renames(old, now);
    pass((n, o) => what(n, o) && was.get(`${n.file}|${unitKey(n)}`) === `${o.file}|${unitKey(o)}`, true);
  }
  const files: Result["files"] = new Map();
  const count = (s: Scan, k: "before" | "now") => {
    for (const i of s.items) {
      const f = files.get(i.file) ?? { before: 0, now: 0 };
      f[k]++;
      files.set(i.file, f);
    }
  };
  count(old, "before");
  count(now, "now");
  return { fresh: open, files, moved };
}

const HINT: Record<Item["kind"], string> = {
  skala: "nicht auf der Skala 0/2/4/6/8/12/16/24/32 (40 und 64 nur als --page-m / --page-l)",
  roh: "roher px-Wert, dafür gibt es einen Token (--gap-*, --pad-*, --s*)",
  außen: "Außenabstand am Bauteil, Geschwister trennt gap am Container",
};
export const say = (i: Item) => `${i.file}:${i.line}  ${i.ctx ? i.ctx + " " : ""}${i.sels.join(", ")}  ${i.prop}: ${i.value}  → ${/\.swift$/.test(i.file) ? (i.kind === "roh" ? "rohe Zahl, dafür gibt es eine Konstante (T.gap*, T.pad*, T.s*)" : "nicht auf der Skala 0/2/4/6/8/12/16/24/32") : HINT[i.kind]}`;
