// Kalender, the pure part: Google event <-> Jeff event, input checks, the Google body for a write, idempotency ids,
// the etag conflict check, change merging and the readback check. No I/O here, so tests drive it as data.
// Ported from Life OS (life-os-v2 server/calendar/map.ts, see NOTICE.md). Jeff's changes: the Bereich of an event
// (config calendar.calendars[].area, or a focus block's own mark), focus block marks, the guest rule (an event with
// other people on it changes only after Alex confirmed), no guest editing (Jeff never invites anyone).
import { TZ, wallOf, zonedToEpoch } from "./cron.ts";

export type Role = "owner" | "writer" | "reader" | "freeBusyReader";
export interface CalendarInfo {
  /** The configured id ("primary" or an address): what keys and writes use. */
  id: string;
  name: string;
  color: string | null;
  primary: boolean;
  role: Role;
  /** The Bereich this calendar belongs to (config). */
  area: string | null;
}
export interface Attendee { email: string; name: string | null; response: string | null; self: boolean; organizer: boolean; optional: boolean }
export interface CalEvent {
  key: string; id: string; calendarId: string; title: string;
  start: number; end: number; allDay: boolean;
  location: string | null; description: string | null; meetLink: string | null;
  attendees: Attendee[]; organizer: { email: string | null; name: string | null; self: boolean } | null;
  recurring: boolean; recurrence: string[] | null; recurringEventId: string | null;
  htmlLink: string | null; etag: string; updated: string | null; status: "confirmed" | "tentative" | "cancelled";
  eventType: string; canEdit: boolean; readOnlyReason: "calendar" | "type" | "guest" | null;
  /** The Bereich: a focus block's own mark, else its calendar's. */
  area: string | null;
  /** A focus block Jeff wrote (Kalender → Planen): its marks. */
  jeff: { area: string | null; kind: string | null; ref: string | null } | null;
  /** The project Alex assigned in Jeff (`<area>/<project id>`), null = none. Filled in by the service. */
  project: string | null;
}

type G = Record<string, any>;

export const eventKey = (calendarId: string, id: string) => `${calendarId}/${id}`;

export function berlinMidnight(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return zonedToEpoch({ y, m, d, h: 0, mi: 0 }) ?? Date.UTC(y, m - 1, d);
}
export const berlinDate = (ms: number): string => {
  const w = wallOf(ms);
  return `${w.y}-${String(w.m).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
};
/** RFC 3339 with the Berlin UTC offset, as Google wants it. */
export function isoBerlin(ms: number): string {
  const minute = Math.floor(ms / 60_000) * 60_000;
  const w = wallOf(minute);
  const off = Math.round((Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi) - minute) / 60_000);
  const sign = off < 0 ? "-" : "+";
  const a = Math.abs(off);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${w.y}-${p(w.m)}-${p(w.d)}T${p(w.h)}:${p(w.mi)}:00${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

const TYPES_READONLY = new Set(["birthday", "fromGmail", "workingLocation", "focusTime", "outOfOffice"]);

/** Other people on the event (not Alex himself). */
export const guestsOf = (e: Pick<CalEvent, "attendees">) => e.attendees.filter((a) => !a.self);

export function fromGoogle(item: G, cal: Pick<CalendarInfo, "id" | "role" | "area">): CalEvent | null {
  if (!item?.id || !item.start || !item.end) return item?.status === "cancelled" && item.id ? tombstone(item, cal.id) : null;
  const allDay = !!item.start.date && !item.start.dateTime;
  const start = allDay ? berlinMidnight(item.start.date) : Date.parse(item.start.dateTime);
  const end = allDay ? berlinMidnight(item.end.date) : Date.parse(item.end.dateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const attendees: Attendee[] = (item.attendees ?? [])
    .filter((a: G) => a?.email && !a.resource)
    .slice(0, 60)
    .map((a: G) => ({ email: String(a.email).toLowerCase(), name: a.displayName ?? null, response: a.responseStatus ?? null, self: !!a.self, organizer: !!a.organizer, optional: !!a.optional }));
  const meet = item.hangoutLink ?? (item.conferenceData?.entryPoints ?? []).find((e: G) => e.entryPointType === "video")?.uri ?? null;
  const eventType = item.eventType ?? "default";
  const writable = cal.role === "owner" || cal.role === "writer";
  const guestLocked = attendees.some((a) => !a.self) && !item.organizer?.self && !item.creator?.self && item.guestsCanModify !== true;
  const readOnlyReason = !writable ? "calendar" : TYPES_READONLY.has(eventType) ? "type" : guestLocked ? "guest" : null;
  const mark = item.extendedProperties?.private?.jeff === "1" ? item.extendedProperties.private : null;
  return {
    key: eventKey(cal.id, item.id), id: item.id, calendarId: cal.id, title: item.summary ?? "",
    start, end: Math.max(end, start), allDay,
    location: item.location ?? null, description: item.description ? String(item.description).slice(0, 8000) : null, meetLink: meet,
    attendees, organizer: item.organizer ? { email: item.organizer.email ?? null, name: item.organizer.displayName ?? null, self: !!item.organizer.self } : null,
    recurring: !!item.recurringEventId || !!item.recurrence, recurrence: item.recurrence ?? null, recurringEventId: item.recurringEventId ?? null,
    htmlLink: item.htmlLink ?? null, etag: String(item.etag ?? ""), updated: item.updated ?? null,
    status: item.status === "cancelled" ? "cancelled" : item.status === "tentative" ? "tentative" : "confirmed",
    eventType, canEdit: readOnlyReason === null, readOnlyReason,
    area: (mark?.area as string | undefined) ?? cal.area ?? null,
    jeff: mark ? { area: mark.area ?? null, kind: mark.kind ?? null, ref: mark.ref ?? null } : null,
    project: null,
  };
}

function tombstone(item: G, calendarId: string): CalEvent {
  return {
    key: eventKey(calendarId, item.id), id: item.id, calendarId, title: "", start: 0, end: 0, allDay: false, location: null, description: null, meetLink: null,
    attendees: [], organizer: null, recurring: false, recurrence: null, recurringEventId: null, htmlLink: null, etag: String(item.etag ?? ""),
    updated: item.updated ?? null, status: "cancelled", eventType: "default", canEdit: false, readOnlyReason: null, area: null, jeff: null, project: null,
  };
}

/** What Alex typed. Every field is optional on a change (patch); times are epoch ms, written in Europe/Berlin.
 *  No guests: Jeff never invites anyone (Alex, 20 Dec). */
export interface EventInput {
  title?: string; start?: number; end?: number; allDay?: boolean;
  location?: string; description?: string; meet?: boolean;
  recurrence?: string[] | null;
}

/** An error message, or undefined when the input is acceptable. */
export function validateInput(i: unknown, creating: boolean): string | undefined {
  if (!i || typeof i !== "object" || Array.isArray(i)) return "Eingabe fehlt.";
  const r = i as Record<string, unknown>;
  const known = new Set(["title", "start", "end", "allDay", "location", "description", "meet", "recurrence"]);
  for (const k of Object.keys(r)) if (!known.has(k)) return k === "attendees" ? "Jeff lädt niemanden ein: Gäste nur in Google ändern." : `Unbekanntes Feld ${k}.`;
  for (const k of ["title", "location", "description"]) if (r[k] !== undefined && (typeof r[k] !== "string" || (r[k] as string).length > 8000)) return `Ungültig: ${k}.`;
  for (const k of ["start", "end"]) if (r[k] !== undefined && !(typeof r[k] === "number" && Number.isFinite(r[k]))) return `Ungültig: ${k}.`;
  if ((r.start === undefined) !== (r.end === undefined)) return "Beginn und Ende gehören zusammen.";
  if (typeof r.start === "number" && typeof r.end === "number" && r.end < r.start) return "Das Ende liegt vor dem Beginn.";
  if (typeof r.start === "number" && typeof r.end === "number" && r.end - r.start > 400 * 86_400_000) return "Zu lang.";
  if (r.allDay !== undefined && typeof r.allDay !== "boolean") return "Ungültig: ganztägig.";
  if (r.meet !== undefined && typeof r.meet !== "boolean") return "Ungültig: Meet.";
  if (r.recurrence !== undefined && r.recurrence !== null && !(Array.isArray(r.recurrence) && r.recurrence.length <= 5 && r.recurrence.every((x) => typeof x === "string" && /^(RRULE|EXRULE|RDATE|EXDATE)[:;][A-Za-z0-9=;,:+\-TZ]{1,400}$/.test(x)))) return "Ungültige Wiederholung.";
  if (creating && (typeof r.title !== "string" || r.start === undefined)) return "Titel und Zeit fehlen.";
  return undefined;
}

/** The Google body for an insert (current = null) or a patch. An empty string clears a field. A Meet link only on an
 *  explicit `meet: true` (Alex: no Meet links unasked). Guests are never part of it. */
export function toGoogleBody(input: EventInput, current: CalEvent | null, requestId: string): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  if (input.title !== undefined) b.summary = input.title;
  if (input.location !== undefined) b.location = input.location === "" ? null : input.location;
  if (input.description !== undefined) b.description = input.description === "" ? null : input.description;
  if (input.start !== undefined && input.end !== undefined) {
    const allDay = input.allDay ?? current?.allDay ?? false;
    if (allDay) {
      const startDate = berlinDate(input.start);
      let endDate = berlinDate(input.end);
      if (endDate <= startDate) endDate = berlinDate(berlinMidnight(startDate) + 36 * 3_600_000);
      b.start = { date: startDate, dateTime: null, timeZone: null };
      b.end = { date: endDate, dateTime: null, timeZone: null };
    } else {
      b.start = { dateTime: isoBerlin(input.start), timeZone: TZ, date: null };
      b.end = { dateTime: isoBerlin(Math.max(input.end, input.start)), timeZone: TZ, date: null };
    }
  }
  if (input.recurrence !== undefined) b.recurrence = input.recurrence;
  if (input.meet === true && !current?.meetLink) b.conferenceData = { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } };
  else if (input.meet === false && current?.meetLink) b.conferenceData = null;
  if (!current) Object.assign(b, { guestsCanInviteOthers: false });
  return b;
}

/** Deterministic Google event id from the client's request id: a retry of the same create hits 409 instead of a
 *  second event. Hex is inside Google's base32hex alphabet (a-v, 0-9). */
export async function eventIdFor(clientId: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`jeff-calendar:${clientId}`)));
  return "je" + [...d].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

export const CLIENT_ID = /^[A-Za-z0-9_-]{8,80}$/;
export const CAL_ID = /^[A-Za-z0-9._@#%+=-]{1,256}$/;
export const EVT_ID = /^[A-Za-z0-9_-]{5,1024}$/;

export function splitKey(key: unknown): { calendarId: string; id: string } | null {
  if (typeof key !== "string") return null;
  const i = key.lastIndexOf("/");
  const [calendarId, id] = [key.slice(0, i), key.slice(i + 1)];
  return i > 0 && CAL_ID.test(calendarId) && EVT_ID.test(id) ? { calendarId, id } : null;
}

export type Conflict = "ok" | "conflict" | "gone";
/** The edit was made on `baseEtag`; Google may have moved on. `gone` = deleted or cancelled in Google meanwhile. */
export function checkConflict(baseEtag: string | undefined, current: CalEvent | null): Conflict {
  if (!current || current.status === "cancelled") return "gone";
  if (baseEtag && current.etag !== baseEtag) return "conflict";
  return "ok";
}

/** Applies a change feed (items updated since a point in time, cancelled ones as tombstones) to a list. */
export function mergeChanges(list: CalEvent[], changes: CalEvent[], from: number, to: number): CalEvent[] {
  const byKey = new Map(list.map((e) => [e.key, e]));
  for (const c of changes) {
    if (c.status === "cancelled" || c.end < from || c.start >= to) byKey.delete(c.key);
    else byKey.set(c.key, c);
  }
  return [...byKey.values()].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

/** Did Google keep what was sent? The fields that differ. */
export function readbackMismatch(sent: EventInput, got: CalEvent): string[] {
  const bad: string[] = [];
  if (sent.title !== undefined && sent.title !== got.title) bad.push("Titel");
  if (sent.start !== undefined && Math.floor(sent.start / 60_000) !== Math.floor(got.start / 60_000) && !(sent.allDay ?? got.allDay)) bad.push("Beginn");
  if (sent.end !== undefined && Math.floor(sent.end / 60_000) !== Math.floor(got.end / 60_000) && !(sent.allDay ?? got.allDay)) bad.push("Ende");
  if (sent.location !== undefined && (sent.location || null) !== got.location) bad.push("Ort");
  if (sent.description !== undefined && (sent.description || null) !== got.description) bad.push("Beschreibung");
  if (sent.meet === true && !got.meetLink) bad.push("Meet");
  return bad;
}
