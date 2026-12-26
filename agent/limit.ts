// What a rate-limit failure says: is it one, and when does it reset. Pure text work without Node, so the agent
// (fallback.ts) and the web app's status pill (web/src/lib/statusPill.ts) read a failure the same way.

export function isRateLimit(f: { error?: string; cls?: string; code?: string } | null | undefined): boolean {
  if (!f) return false;
  return f.cls === "usage_limit" || /(^|_)429$/.test(f.code ?? "") || /rate.?limit|usage.?limit|hit your .{0,20}limit|\d+-hour limit|weekly limit/i.test(f.error ?? "");
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The reset time a Claude limit message names, as epoch ms, or null. Knows "…limit reached|1766336400" (epoch
 *  seconds), "resets 3pm", "resets at 5:30 PM", "resets 15:00", "resets Dec 22, 3pm" (the time zone in brackets is
 *  taken as the MacBook's own) and "try again in 2 hours / 45 minutes". A time of day without a date is the next one. */
export function parseReset(text: string | undefined, now = Date.now()): number | null {
  if (!text) return null;
  const epoch = text.match(/\|\s*(\d{10})(?:\d{3})?\b/);
  if (epoch) return Number(epoch[1]) * 1000;
  const rel = text.match(/in\s+(\d+)\s*(h|hours?|stunden?|m|min|minutes?|minuten?)\b/i);
  const at = text.match(/resets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (at) {
    let h = Number(at[3]);
    const m = Number(at[4] ?? 0);
    const ap = at[5]?.toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || m > 59) return null;
    const d = new Date(now);
    const mon = at[1] ? MONTHS.indexOf(at[1].toLowerCase()) : -1;
    if (mon >= 0) {
      d.setMonth(mon, Number(at[2]));
      d.setHours(h, m, 0, 0);
      if (d.getTime() < now - 86_400_000) d.setFullYear(d.getFullYear() + 1);
      return d.getTime();
    }
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  if (rel) return now + Number(rel[1]) * (/^h|^s/i.test(rel[2]) ? 3600_000 : 60_000);
  return null;
}
