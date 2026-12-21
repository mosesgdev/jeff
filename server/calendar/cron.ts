// Hermes cron schedules expanded into calendar occurrences, in Europe/Berlin. Pure, so tests drive it directly.
// Ported from Life OS (life-os-v2 server/calendar/cron.ts); see server/calendar/NOTICE.md.
export const TZ = "Europe/Berlin";
const PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export interface Wall { y: number; m: number; d: number; h: number; mi: number }

export function wallOf(ms: number): Wall {
  const o: Record<string, number> = {};
  for (const p of PARTS.formatToParts(ms)) if (p.type !== "literal") o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day, h: o.hour, mi: o.minute };
}

const asUtc = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);

/** Epoch of a Berlin wall-clock time; null when that time does not exist (spring-forward gap). The first of two (autumn) wins. */
export function zonedToEpoch(w: Wall): number | null {
  const guess = asUtc(w);
  const off1 = asUtc(wallOf(guess)) - guess;
  for (const off of [off1, asUtc(wallOf(guess - off1)) - (guess - off1)]) {
    const t = guess - off;
    if (asUtc(wallOf(t)) === guess) return t;
  }
  return null;
}

function parseField(spec: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return null;
    const step = m[2] ? Number(m[2]) : 1;
    if (step < 1) return null;
    let lo = min, hi = max;
    if (m[1] !== "*") {
      const [a, b] = m[1].split("-").map(Number);
      lo = a;
      hi = b ?? (m[2] ? max : a);
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export interface CronSpec { minutes: number[]; hours: number[]; dom: Set<number>; months: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

export function parseCron(expr: string): CronSpec | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [mi, h, dom, mon, dow] = [parseField(f[0], 0, 59), parseField(f[1], 0, 23), parseField(f[2], 1, 31), parseField(f[3], 1, 12), parseField(f[4], 0, 7)];
  if (!mi || !h || !dom || !mon || !dow) return null;
  if (dow.has(7)) { dow.delete(7); dow.add(0); }
  return { minutes: [...mi].sort((a, b) => a - b), hours: [...h].sort((a, b) => a - b), dom, months: mon, dow, domAny: f[2] === "*", dowAny: f[4] === "*" };
}

/** Cron runs in [from, to), at most `limit`, in Europe/Berlin. Like cron/croniter: day-of-month and weekday are OR-ed when both are restricted. */
export function cronRuns(expr: string, from: number, to: number, limit = 500): number[] {
  const spec = parseCron(expr);
  if (!spec || to <= from) return [];
  const start = wallOf(from);
  const runs: number[] = [];
  for (let n = 0, day = Date.UTC(start.y, start.m - 1, start.d); n < 400 && day < to + 2 * 86_400_000; n++, day += 86_400_000) {
    const dt = new Date(day);
    const [y, m, d, wd] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), dt.getUTCDay()];
    if (!spec.months.has(m)) continue;
    const okDom = spec.dom.has(d), okDow = spec.dow.has(wd);
    const match = !spec.domAny && !spec.dowAny ? okDom || okDow : okDom && okDow;
    if (!match) continue;
    for (const h of spec.hours) for (const mi of spec.minutes) {
      const at = zonedToEpoch({ y, m, d, h, mi });
      if (at === null || at < from || at >= to) continue;
      runs.push(at);
      if (runs.length >= limit) return runs;
    }
  }
  return runs;
}

export interface JobLike {
  state: string; enabled: boolean;
  schedule: { kind?: string; expr?: string; minutes?: number; run_at?: string };
  nextRunAt: string | null;
}
export interface Occurrence { at: number; paused: boolean; dense?: boolean }

export const DENSE_MINUTES = 30;
const MAX_PER_ROUTINE = 200;

/** Future occurrences of one routine in [from, to). Past runs come from the execution history, never from a projection. */
export function projectRoutine(job: JobLike, from: number, to: number, now: number): Occurrence[] {
  const s = job.schedule ?? {};
  const lo = Math.max(from, now);
  if (to <= lo || job.state === "completed") return [];
  const paused = !job.enabled || job.state === "paused";
  if (s.kind === "cron" && s.expr) return cronRuns(s.expr, lo, to, MAX_PER_ROUTINE).map((at) => ({ at, paused }));
  if (paused) return [];
  if (s.kind === "once" && s.run_at) {
    const at = Date.parse(s.run_at);
    return at >= lo && at < to ? [{ at, paused }] : [];
  }
  if (s.kind === "interval" && s.minutes && job.nextRunAt) {
    const step = s.minutes * 60_000;
    let at = Date.parse(job.nextRunAt);
    if (!at) return [];
    if (s.minutes < DENSE_MINUTES) return at >= lo && at < to ? [{ at, paused, dense: true }] : []; // every few minutes: one marker, not a wall
    if (at < lo) at += Math.ceil((lo - at) / step) * step;
    const runs: Occurrence[] = [];
    for (; at < to && runs.length < MAX_PER_ROUTINE; at += step) runs.push({ at, paused });
    return runs;
  }
  return [];
}
