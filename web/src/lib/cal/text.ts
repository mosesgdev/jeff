// Kalender text in German, always in Europe/Berlin (whatever the machine's zone is). Ported from Life OS calendar/text.ts.
import { t } from "./strings.ts";
import { TZ, addDays, type CalEvent, type View } from "./logic.ts";

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("de-DE", { timeZone: TZ, ...opts });

export const timeText = (ms: number) => fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
export const weekdayShort = (ms: number) => fmt({ weekday: "short" }).format(ms).replace(/\.$/, "");
export const weekdayLong = (ms: number) => fmt({ weekday: "long" }).format(ms);
export const dayNumber = (ms: number) => fmt({ day: "numeric" }).format(ms).replace(/\.$/, "");
export const dateShort = (ms: number) => fmt({ day: "numeric", month: "short" }).format(ms);
export const dateLong = (ms: number) => fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(ms);
export const monthYear = (ms: number) => fmt({ month: "long", year: "numeric" }).format(ms);
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** "Montag, 21. Dezember 2026" · "21.–25. Dezember 2026" · "Dezember 2026". */
export function rangeLabel(view: View | "list", from: number, to: number, anchor: number): string {
  if (view === "day") return dateLong(from);
  if (view === "month") return monthYear(anchor);
  return fmt({ day: "numeric", month: "long", year: "numeric" }).formatRange(from, addDays(to, -1));
}

export function whenText(e: Pick<CalEvent, "start" | "end" | "allDay">): string {
  if (e.allDay) {
    const last = addDays(e.end, -1);
    return last <= e.start ? `${dateLong(e.start)} · ${t("allDay")}` : `${dateShort(e.start)} – ${dateShort(last)} · ${t("allDay")}`;
  }
  const day = (x: number) => fmt({ year: "numeric", month: "numeric", day: "numeric" }).format(x);
  return day(e.start) === day(e.end) ? `${dateLong(e.start)} · ${timeText(e.start)}–${timeText(e.end)}` : `${dateShort(e.start)} ${timeText(e.start)} – ${dateShort(e.end)} ${timeText(e.end)}`;
}

export const stampText = (ms: number) => `${dateShort(ms)}, ${timeText(ms)}`;

/** "heute 07:30" · "morgen 07:30" · "2. Nov., 07:30". */
export function relDay(ms: number, now = Date.now()): string {
  const day = (x: number) => fmt({ year: "numeric", month: "numeric", day: "numeric" }).format(x);
  if (day(ms) === day(now)) return t("today", { time: timeText(ms) });
  if (day(ms) === day(now + 86_400_000)) return t("tomorrow", { time: timeText(ms) });
  if (day(ms) === day(now - 86_400_000)) return t("yesterday", { time: timeText(ms) });
  return stampText(ms);
}
