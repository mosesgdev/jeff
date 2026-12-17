// Ruhezeiten: at night only Freigaben and failures notify (rules.ts loudAtNight). Default 22:00–07:00 in
// Europe/Berlin, set in Jeff (web: Aussehen → Mitteilungen, iPhone: Einstellungen), applied on the server so the
// Mac and the iPhone keep the same hours.
export type Quiet = { on: boolean; from: string; to: string; tz: string };

export const QUIET_DEFAULT: Quiet = { on: true, from: "22:00", to: "07:00", tz: "Europe/Berlin" };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (t: string) => {
  const m = HHMM.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Minutes since midnight at `now` in the time zone. */
export function clockIn(tz: string, now = Date.now()): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return v("hour") * 60 + v("minute");
}

/** Whether `now` is inside the quiet hours (a window over midnight, like 22:00–07:00, works). */
export function inQuiet(q: Quiet, now = Date.now()): boolean {
  if (!q.on) return false;
  const a = mins(q.from);
  const b = mins(q.to);
  if (a == null || b == null || a === b) return false;
  const t = clockIn(q.tz, now);
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** A settings patch from a page, checked: bad values keep the old ones. */
export function quietPatch(cur: Quiet, b: Record<string, unknown>): Quiet {
  const next = { ...cur };
  if (typeof b.on === "boolean") next.on = b.on;
  if (typeof b.from === "string" && HHMM.test(b.from)) next.from = b.from;
  if (typeof b.to === "string" && HHMM.test(b.to)) next.to = b.to;
  if (typeof b.tz === "string" && b.tz) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: b.tz });
      next.tz = b.tz;
    } catch {
      /* unknown zone: keep */
    }
  }
  return next;
}
