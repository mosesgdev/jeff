// The calendar page's data (server/context: GET /api/calendar): every configured Google calendar for a
// range, read-only. Dates are the browser's local time; a day starts at local midnight.
import { useEffect, useState } from "react";
import { get } from "./api.ts";
import { onLive } from "./live.ts";
import type { Meeting } from "./context.ts";

export type Attendee = { name: string; email: string; status: string; self: boolean };
export type CalEvent = Meeting & { cal: string; area: string | null; html: string | null; desc: string | null; organizer: string | null; attendees: Attendee[]; /** A focus block Jeff wrote (Kalender → Planen, server/plan). */ jeff?: { area: string | null; kind: string | null; ref: string | null } | null };
export type CalView = "day" | "week" | "month";

export const DAY = 864e5;
export const dayStart = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
export const addDays = (t: number, n: number) => {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
/** Monday of the week holding t. */
export const weekStart = (t: number) => {
  const d = new Date(dayStart(t));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};
export const sameDay = (a: number, b: number) => dayStart(a) === dayStart(b);

/** Start and end in ms; an all-day event runs from its start date's midnight to its end date's (exclusive). */
export function span(e: CalEvent): { s: number; e: number } {
  if (e.allDay) {
    const s = new Date(e.start + "T00:00:00").getTime();
    const en = e.end ? new Date(e.end + "T00:00:00").getTime() : addDays(s, 1);
    return { s, e: en };
  }
  const s = new Date(e.start).getTime();
  return { s, e: e.end ? new Date(e.end).getTime() : s + 3600e3 };
}

export function rangeOf(view: CalView, anchor: number): { from: number; to: number; days: number[] } {
  if (view === "day") {
    const f = dayStart(anchor);
    return { from: f, to: addDays(f, 1), days: [f] };
  }
  if (view === "week") {
    const f = weekStart(anchor);
    return { from: f, to: addDays(f, 7), days: Array.from({ length: 7 }, (_, i) => addDays(f, i)) };
  }
  const first = new Date(anchor);
  first.setDate(1);
  const f = weekStart(dayStart(first.getTime()));
  return { from: f, to: addDays(f, 42), days: Array.from({ length: 42 }, (_, i) => addDays(f, i)) };
}

const cache = new Map<string, CalEvent[]>();

export function useCalendarRange(from: number, to: number): { events: CalEvent[] | null; error: string | null; reload: () => void } {
  const key = `${from}|${to}`;
  const [events, setEvents] = useState<CalEvent[] | null>(() => cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setEvents(cache.get(key) ?? null);
    const load = () =>
      get<{ events: CalEvent[]; error: string | null }>(`/api/calendar?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`).then(
        (d) => {
          cache.set(key, d.events);
          if (live) (setEvents(d.events), setError(d.error));
        },
        (e) => live && (setError(String(e?.message ?? e)), setEvents((x) => x ?? [])),
      );
    load();
    const t = setInterval(load, 2 * 60_000);
    const off = onLive("live.open", load);
    // A focus block was written (Kalender → Planen): the server forgot its cache, so this range asks again.
    const offPlan = onLive("plan.changed", () => (cache.clear(), load()));
    // An event was written in the Kalender (server/calendar): the same.
    const offCal = onLive("calendar.changed", () => (cache.clear(), load()));
    return () => ((live = false), clearInterval(t), off(), offPlan(), offCal());
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { events, error, reload: () => setTick((x) => x + 1) };
}
