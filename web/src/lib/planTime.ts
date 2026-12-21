// Kalender → Planen, the arithmetic (no React, no fetch; tested in planTime.test.ts): free stretches of the working
// day, snapping to 15 minutes, durations as the plan view writes them.

export const SNAP = 15 * 60_000;
export const H = 3_600_000;

export type Span = { s: number; e: number };

/** Free stretches of at least `min` inside the working hours [from, to) of `day` (local midnight), between `busy`. */
export function freeGaps(day: number, busy: Span[], work: [number, number], min = 30 * 60_000): Span[] {
  const a = atHour(day, work[0]), b = atHour(day, work[1]);
  const list = busy.filter((x) => x.e > a && x.s < b).sort((x, y) => x.s - y.s);
  const out: Span[] = [];
  let t = a;
  for (const x of list) {
    if (x.s > t) out.push({ s: t, e: Math.min(x.s, b) });
    t = Math.max(t, x.e);
  }
  if (t < b) out.push({ s: t, e: b });
  return out.filter((g) => g.e - g.s >= min);
}

/** The time `h` hours into the local day (DST-safe: a calendar day, not 24 × hours). */
export function atHour(day: number, h: number) {
  const d = new Date(day);
  d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
  return d.getTime();
}

/** The nearest 15-minute step. */
export const snap = (t: number) => Math.round(t / SNAP) * SNAP;

/** "45 min", "1 h", "1 h 30". */
export function dur(ms: number) {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60}` : `${h} h`) : `${m} min`;
}

/** Planned time per Bereich (only blocks inside [from, to)), biggest first. Blocks without a Bereich under "". */
export function perArea(blocks: (Span & { area: string | null })[], from: number, to: number): { area: string; ms: number }[] {
  const m = new Map<string, number>();
  for (const b of blocks) {
    const ms = Math.min(b.e, to) - Math.max(b.s, from);
    if (ms > 0) m.set(b.area ?? "", (m.get(b.area ?? "") ?? 0) + ms);
  }
  return [...m].map(([area, ms]) => ({ area, ms })).sort((a, b) => b.ms - a.ms);
}

/** A block moved by `dt` (and to another day by `dd` days), kept inside its day. */
export function moved(b: Span, dt: number, dayFrom: number, dayTo: number): Span {
  const len = b.e - b.s;
  const s = Math.min(Math.max(snap(b.s + dt), dayFrom), dayTo - len);
  return { s, e: s + len };
}

/** A block whose end is dragged by `dt`: at least 30 minutes, not past the day's end. */
export function resized(b: Span, dt: number, dayTo: number): Span {
  return { s: b.s, e: Math.min(Math.max(snap(b.e + dt), b.s + 2 * SNAP), dayTo) };
}
