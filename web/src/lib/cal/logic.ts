// Kalender logic, pure (no React): Europe/Berlin day math, ranges, collision packing, routine grouping, form <-> event
// input. Dependency-free, so web/src/lib/cal/logic.test.ts runs it under plain node. Ported from Life OS
// (life-os-v2 web/src/calendar/logic.ts; see server/calendar/NOTICE.md). Jeff's changes: no guest editing (Jeff never
// invites anyone), the Bereich and project of an event, focus block marks.
// Adapted from OpenMausBot (Apache-2.0), modified: packCollisions and the card-fit levels follow src/lib/routine-calendar.ts
// (packCalendarCollisions) and src/components/routines/CalendarEventCard.tsx (cardLayout). Copyright 2026 Milind Soni and
// OpenMausBot contributors; licence: Apache-2.0. Changes: Europe/Berlin wall time, 15-minute snap, Life OS event shapes (ported into Jeff from Life OS apps/web/src/views/calendar_logic.ts).

export const TZ = "Europe/Berlin";
export const HOUR = 72; // px per hour (design board: 72)
export const SNAP = 15; // minutes
export const DAY_MS = 86_400_000;

export type View = "day" | "week" | "month";

export interface Attendee { email: string; name: string | null; response: string | null; self: boolean; organizer: boolean; optional: boolean }
export interface CalEvent {
  key: string; id: string; calendarId: string; title: string; start: number; end: number; allDay: boolean;
  location: string | null; description: string | null; meetLink: string | null;
  attendees: Attendee[]; organizer: { email: string | null; name?: string | null; self: boolean } | null;
  recurring: boolean; recurrence: string[] | null; recurringEventId: string | null;
  htmlLink: string | null; etag: string; updated: string | null; status: "confirmed" | "tentative" | "cancelled";
  eventType: string; canEdit: boolean; readOnlyReason: "calendar" | "type" | "guest" | null;
  /** The Bereich (a focus block's own mark, else its calendar's). */
  area: string | null;
  /** A focus block Jeff wrote (Kalender → Planen). */
  jeff: { area: string | null; kind: string | null; ref: string | null } | null;
  /** The project assigned in Jeff (`<area>/<project id>`). */
  project: string | null;
}
export interface EventInput {
  title?: string; start?: number; end?: number; allDay?: boolean; location?: string; description?: string; meet?: boolean;
  recurrence?: string[] | null;
}
/** Other people on the event (not Alex himself): a change to such an event needs his confirmation. */
export const guestsOf = (e: Pick<CalEvent, "attendees">) => e.attendees.filter((a) => !a.self);

// ── Europe/Berlin ───────────────────────────────────────────────────────────
const PARTS = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export interface Wall { y: number; m: number; d: number; h: number; mi: number }

export function wallOf(ms: number): Wall {
  const o: Record<string, number> = {};
  for (const p of PARTS.formatToParts(ms)) if (p.type !== "literal") o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day, h: o.hour, mi: o.minute };
}
const asUtc = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);

/** Epoch of a Berlin wall time; a time inside the spring-forward gap moves to the first valid minute after it. */
export function zonedToEpoch(w: Wall): number {
  const guess = asUtc(w);
  const off1 = asUtc(wallOf(guess)) - guess;
  for (const off of [off1, asUtc(wallOf(guess - off1)) - (guess - off1)]) {
    const t = guess - off;
    if (asUtc(wallOf(t)) === guess) return t;
  }
  return guess - off1 + 3_600_000;
}

const p2 = (n: number) => String(n).padStart(2, "0");
export const startOfDay = (ms: number): number => { const w = wallOf(ms); return zonedToEpoch({ ...w, h: 0, mi: 0 }); };
export function addDays(dayStart: number, n: number): number {
  const w = wallOf(dayStart + 12 * 3_600_000);
  const d = new Date(Date.UTC(w.y, w.m - 1, w.d + n));
  return zonedToEpoch({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: 0, mi: 0 });
}
/** Monday 00:00 of the week containing `ms`. */
export function weekStart(ms: number): number {
  const w = wallOf(ms);
  const wd = (new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay() + 6) % 7;
  return addDays(startOfDay(ms), -wd);
}
export const monthStart = (ms: number): number => { const w = wallOf(ms); return zonedToEpoch({ y: w.y, m: w.m, d: 1, h: 0, mi: 0 }); };
export const minutesOfDay = (ms: number): number => { const w = wallOf(ms); return w.h * 60 + w.mi; };
export const dateStr = (ms: number): string => { const w = wallOf(ms); return `${w.y}-${p2(w.m)}-${p2(w.d)}`; };
export const timeStr = (ms: number): string => { const w = wallOf(ms); return `${p2(w.h)}:${p2(w.mi)}`; };
export const sameDay = (a: number, b: number) => dateStr(a) === dateStr(b);

export function fromDateTime(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date), t = /^(\d\d):(\d\d)$/.exec(time || "00:00");
  if (!d || !t) return null;
  const [y, m, dd, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]];
  if (m < 1 || m > 12 || dd < 1 || dd > 31 || h > 23 || mi > 59) return null;
  return zonedToEpoch({ y, m, d: dd, h, mi });
}

// ── ranges ──────────────────────────────────────────────────────────────────
/** The span a view needs: day = 1 day, week = Mon–Sun, month = the 6 weeks of the month grid. */
export function rangeFor(view: View, anchor: number): { from: number; to: number; days: number[] } {
  const from = view === "day" ? startOfDay(anchor) : view === "week" ? weekStart(anchor) : weekStart(monthStart(anchor));
  const n = view === "day" ? 1 : view === "week" ? 7 : 42;
  const days = Array.from({ length: n }, (_, i) => addDays(from, i));
  return { from, to: addDays(from, n), days };
}
export function shift(view: View, anchor: number, dir: -1 | 1): number {
  if (view === "day") return addDays(startOfDay(anchor), dir);
  if (view === "week") return addDays(startOfDay(anchor), 7 * dir);
  const w = wallOf(anchor);
  return zonedToEpoch({ y: w.y, m: w.m + dir, d: 1, h: 12, mi: 0 });
}

export const snap = (min: number, step = SNAP) => Math.round(min / step) * step;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ── collisions (OMB packCalendarCollisions) ─────────────────────────────────
export interface Packable { id: string; startMin: number; endMin: number }
export function packCollisions(items: readonly Packable[]): Map<string, { column: number; columns: number }> {
  const visualEnd = (i: Packable) => Math.max(i.endMin, i.startMin + 30); // a card is at least 30 min tall
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || visualEnd(a) - visualEnd(b) || a.id.localeCompare(b.id));
  const out = new Map<string, { column: number; columns: number }>();
  for (let cur = 0; cur < sorted.length;) {
    const cluster: Packable[] = [];
    let end = sorted[cur].startMin;
    while (cur < sorted.length) {
      const it = sorted[cur];
      if (cluster.length && it.startMin >= end) break;
      cluster.push(it);
      end = Math.max(end, visualEnd(it));
      cur++;
    }
    const ends: number[] = [];
    const cols = cluster.map((it) => {
      const free = ends.findIndex((e) => e <= it.startMin);
      const column = free === -1 ? ends.length : free;
      ends[column] = visualEnd(it);
      return { id: it.id, column };
    });
    for (const c of cols) out.set(c.id, { column: c.column, columns: Math.max(1, ends.length) });
  }
  return out;
}

/** What a card has room for, from its drawn height (OMB cardLayout). */
export const cardFit = (height: number): "roomy" | "compact" | "tiny" => (height >= 40 ? "roomy" : height >= 20 ? "compact" : "tiny");

// ── day slices ──────────────────────────────────────────────────────────────
export interface Slice<T> { item: T; startMin: number; endMin: number }
/** Items clipped to one day (Berlin), as minutes from midnight. A zero-length item gets 30 minutes. */
export function slicesForDay<T extends { start: number; end: number }>(items: readonly T[], day: number, minLen = 30): Slice<T>[] {
  const next = addDays(day, 1);
  const out: Slice<T>[] = [];
  for (const item of items) {
    const end = Math.max(item.end, item.start + minLen * 60_000);
    if (item.start >= next || end <= day) continue;
    const startMin = item.start < day ? 0 : minutesOfDay(item.start);
    const endMin = end >= next ? 24 * 60 : minutesOfDay(end);
    out.push({ item, startMin, endMin: Math.max(endMin, startMin + 15) });
  }
  return out.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
}
export const timedOnDay = (events: readonly CalEvent[], day: number) => slicesForDay(events.filter((e) => !e.allDay), day);
export const allDayOnDay = (events: readonly CalEvent[], day: number) => { const next = addDays(day, 1); return events.filter((e) => e.allDay && e.start < next && e.end > day); };

// ── routines in the calendar ────────────────────────────────────────────────
export interface RoutineItem {
  key: string; routineKey: string; profile: string; id: string; name: string; at: number;
  kind: "run" | "next"; status: "ok" | "failed" | "running" | "scheduled" | "paused"; dense: boolean;
}
export interface RoutineBlock { key: string; routineKey: string; profile: string; name: string; start: number; end: number; count: number; status: RoutineItem["status"]; kind: "run" | "next"; dense: boolean }

const RANK: Record<RoutineItem["status"], number> = { failed: 4, running: 3, scheduled: 2, ok: 1, paused: 0 };
/** Runs of one routine closer than 30 minutes become one block ("every 10 min" would otherwise fill a column). */
export function groupRoutineItems(items: readonly RoutineItem[], gapMin = 30): RoutineBlock[] {
  const byRoutine = new Map<string, RoutineItem[]>();
  for (const it of [...items].sort((a, b) => a.at - b.at)) (byRoutine.get(it.routineKey) ?? byRoutine.set(it.routineKey, []).get(it.routineKey)!).push(it);
  const blocks: RoutineBlock[] = [];
  for (const list of byRoutine.values()) {
    let cur: RoutineItem[] = [];
    const flush = () => {
      if (!cur.length) return;
      const first = cur[0], last = cur[cur.length - 1];
      blocks.push({
        key: `${first.routineKey}@${first.at}`, routineKey: first.routineKey, profile: first.profile, name: first.name, start: first.at, end: last.at + 30 * 60_000,
        count: cur.length, status: cur.reduce((s, x) => (RANK[x.status] > RANK[s] ? x.status : s), cur[0].status), kind: cur.every((x) => x.kind === "run") ? "run" : "next", dense: cur.some((x) => x.dense),
      });
      cur = [];
    };
    for (const it of list) {
      if (cur.length && it.at - cur[cur.length - 1].at > gapMin * 60_000) flush();
      if (cur.length && !sameDay(cur[0].at, it.at)) flush();
      cur.push(it);
    }
    flush();
  }
  return blocks.sort((a, b) => a.start - b.start);
}

// ── editing: form <-> input ─────────────────────────────────────────────────
export type RecurrencePreset = "none" | "daily" | "weekly" | "monthly" | "yearly" | "custom";
export const RULE: Record<Exclude<RecurrencePreset, "none" | "custom">, string> = { daily: "RRULE:FREQ=DAILY", weekly: "RRULE:FREQ=WEEKLY", monthly: "RRULE:FREQ=MONTHLY", yearly: "RRULE:FREQ=YEARLY" };
export function presetOf(rec: string[] | null | undefined): RecurrencePreset {
  if (!rec || !rec.length) return "none";
  if (rec.length === 1) for (const [k, v] of Object.entries(RULE)) if (rec[0] === v) return k as RecurrencePreset;
  return "custom";
}

export interface FormState {
  title: string; allDay: boolean; startDate: string; startTime: string; endDate: string; endTime: string;
  location: string; description: string; meet: boolean; recurrence: RecurrencePreset; calendarId: string;
}

export function formFromEvent(e: Pick<CalEvent, "title" | "allDay" | "start" | "end" | "location" | "description" | "meetLink" | "recurrence" | "calendarId">): FormState {
  const lastDay = e.allDay ? e.end - DAY_MS / 2 : e.end; // all-day end is exclusive
  const endMs = e.allDay ? Math.max(startOfDay(lastDay), startOfDay(e.start)) : e.end;
  return {
    title: e.title, allDay: e.allDay, startDate: dateStr(e.start), startTime: e.allDay ? "09:00" : timeStr(e.start),
    endDate: dateStr(endMs), endTime: e.allDay ? "10:00" : timeStr(e.end), location: e.location ?? "", description: e.description ?? "",
    meet: !!e.meetLink, recurrence: presetOf(e.recurrence), calendarId: e.calendarId,
  };
}

export function timesFromForm(f: FormState): { start: number; end: number } | null {
  if (f.allDay) {
    const s = fromDateTime(f.startDate, "00:00"), l = fromDateTime(f.endDate, "00:00");
    if (s === null || l === null || l < s) return null;
    return { start: s, end: addDays(l, 1) };
  }
  const s = fromDateTime(f.startDate, f.startTime), e = fromDateTime(f.endDate, f.endTime);
  return s === null || e === null || e < s ? null : { start: s, end: e };
}

/** The patch: only what differs from `base` (a move sends start and end only). Without a base everything is sent (create). */
export function inputFromForm(f: FormState, base?: CalEvent): EventInput | null {
  const times = timesFromForm(f);
  if (!times || !f.title.trim()) return null;
  if (!base) {
    const i: EventInput = { title: f.title.trim(), start: times.start, end: times.end, allDay: f.allDay, location: f.location.trim(), description: f.description, ...(f.meet ? { meet: true } : {}) };
    if (f.recurrence !== "none" && f.recurrence !== "custom") i.recurrence = [RULE[f.recurrence]];
    return i;
  }
  const b = formFromEvent(base);
  const i: EventInput = {};
  if (f.title.trim() !== b.title) i.title = f.title.trim();
  const bt = timesFromForm(b)!;
  if (f.allDay !== b.allDay || times.start !== bt.start || times.end !== bt.end) { i.start = times.start; i.end = times.end; i.allDay = f.allDay; }
  if (f.location.trim() !== b.location) i.location = f.location.trim();
  if (f.description !== b.description) i.description = f.description;
  if (f.meet !== b.meet) i.meet = f.meet;
  if (f.recurrence !== b.recurrence && f.recurrence !== "custom" && !base.recurringEventId) i.recurrence = f.recurrence === "none" ? null : [RULE[f.recurrence]];
  return i;
}
export const isEmpty = (i: EventInput | null) => !i || Object.keys(i).length === 0;

/** Local optimistic view of an event after an edit. */
export function applyInput(e: CalEvent, i: EventInput): CalEvent {
  const out: CalEvent = { ...e };
  if (i.title !== undefined) out.title = i.title;
  if (i.start !== undefined && i.end !== undefined) { out.start = i.start; out.end = i.end; out.allDay = i.allDay ?? e.allDay; }
  if (i.location !== undefined) out.location = i.location || null;
  if (i.description !== undefined) out.description = i.description || null;
  if (i.recurrence !== undefined) out.recurrence = i.recurrence;
  return out;
}

/** The event as the optimistic draft of a create. */
export function eventFromInput(calendarId: string, clientId: string, i: EventInput): CalEvent {
  return {
    key: `${calendarId}/tmp-${clientId}`, id: `tmp-${clientId}`, calendarId, title: i.title ?? "", start: i.start ?? 0, end: i.end ?? 0, allDay: !!i.allDay,
    location: i.location || null, description: i.description || null, meetLink: null,
    attendees: [], organizer: { email: null, name: null, self: true },
    recurring: !!i.recurrence?.length, recurrence: i.recurrence ?? null, recurringEventId: null, htmlLink: null, etag: "", updated: null, status: "confirmed", eventType: "default", canEdit: true, readOnlyReason: null,
    area: null, jeff: null, project: null,
  };
}

/** Moves/resizes an event by minutes and whole days, snapped; keeps at least one snap step of length. */
export function moved(e: Pick<CalEvent, "start" | "end">, mode: "move" | "resize", dMin: number, dDays: number): { start: number; end: number } {
  const dm = snap(dMin) * 60_000;
  if (mode === "resize") return { start: e.start, end: Math.max(e.start + SNAP * 60_000, e.end + dm) };
  const len = e.end - e.start;
  const day = addDays(startOfDay(e.start), dDays);
  const start = zonedToEpoch({ ...wallOf(day), h: 0, mi: 0 }) + clamp(minutesOfDay(e.start) + snap(dMin), 0, 24 * 60 - SNAP) * 60_000;
  return { start, end: start + len };
}

/** Same merge the runner uses for the change feed. */
export function mergeChanges(list: CalEvent[], changes: CalEvent[], from: number, to: number): CalEvent[] {
  const m = new Map(list.map((e) => [e.key, e]));
  for (const c of changes) { if (c.status === "cancelled" || c.end < from || c.start >= to) m.delete(c.key); else m.set(c.key, c); }
  return [...m.values()].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

export type SyncState = "same" | "changed" | "gone";
/** An open edit was based on `baseEtag`; where does Google stand now? */
export function syncState(baseEtag: string, events: readonly CalEvent[], key: string): SyncState {
  const cur = events.find((e) => e.key === key);
  if (!cur) return "gone";
  return cur.etag === baseEtag ? "same" : "changed";
}

export const formEqual = (a: FormState, b: FormState) => JSON.stringify(a) === JSON.stringify(b);
export const toGoogleCalendarLink = (e: Pick<CalEvent, "htmlLink">) => e.htmlLink;
export const emailOk = (s: string) => s.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s);

/** Month grid: 6 weeks x 7 days. */
export const monthGrid = (anchor: number) => { const { days } = rangeFor("month", anchor); return Array.from({ length: 6 }, (_, r) => days.slice(r * 7, r * 7 + 7)); };
export const inMonth = (day: number, anchor: number) => wallOf(day + 12 * 3_600_000).m === wallOf(anchor).m;
