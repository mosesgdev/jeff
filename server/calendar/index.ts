// Kalender, server side: Alex's Google calendars (read a range, the change feed, create, change, delete through Composio),
// Hermes cron jobs as routines with their switch, Jeff's suggestions to accept or dismiss, and the project an event belongs to.
// Ported from Life OS (life-os-v2 server/calendar/service.ts, see NOTICE.md) onto Jeff's Composio proxy and config.
//
//   GET    /api/calendar/events?from=&to=         calendars, events, routines, routine jobs, errors (ms epochs)
//   GET    /api/calendar/changes?since=&from=&to= what changed in Google since `since` (cancelled ones as tombstones)
//   POST   /api/calendar/events      { clientId, calendarId, input }                   → { event, readback }
//   PATCH  /api/calendar/events      { clientId?, key, baseEtag, input, confirmGuests? } → { event, readback }
//   DELETE /api/calendar/events      { key, baseEtag, confirmGuests? }
//   GET    /api/calendar/proposals                POST /api/calendar/proposals/decide { id, decision }
//   POST   /api/calendar/routine     { key: "<profile>/<id>", enabled }               → { routine, readback }
//   POST   /api/calendar/project     { key, project: "<area>/<id>" | null }
//
// Rules (Alex, 20/21 Dec): Google is written only on a click in the Kalender (Save, Delete, Create, a drop after a drag);
// sendUpdates is always "none" and Jeff never adds guests (no invitation leaves); a Meet link only when Alex ticks it; an
// event with other people on it changes only after Alex confirmed that (confirmGuests, else 428); events Alex was only
// invited to stay read-only. Every write is idempotent per clientId (fixed event id), checked against the event's etag
// (409 when Google moved on, 410 when it is gone) and read back afterwards.
import { config } from "../core/config.ts";
import { HttpError, json, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { composioCall, emitCalendarRange, forgetCalendar } from "../context/index.ts";
import { projectsOf } from "../projects/index.ts";
import {
  CAL_ID, CLIENT_ID, checkConflict, eventIdFor, fromGoogle, guestsOf, mergeChanges, readbackMismatch, splitKey, toGoogleBody, validateInput,
  type CalEvent, type CalendarInfo, type EventInput, type Role,
} from "./map.ts";
import { allJobs, readJobs, routineItems, runCron } from "./routines.ts";

/** An error with extra fields for the client (the current event on a conflict, what needs confirming). */
export class CalError extends HttpError {
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(status, message);
    this.extra = extra;
  }
}

// ---- Google, through Composio. Replaceable for tests. ----
type G = Record<string, any>;
export type Google = {
  calendarList(account?: string): Promise<G[]>;
  list(cal: string, params: Record<string, string>, account?: string): Promise<G[]>;
  get(cal: string, id: string, account?: string): Promise<G | null>;
  insert(cal: string, body: unknown, account?: string): Promise<{ item: G | null; duplicate: boolean }>;
  patch(cal: string, id: string, body: unknown, account?: string): Promise<G>;
  remove(cal: string, id: string, account?: string): Promise<void>;
};
const API = "https://www.googleapis.com/calendar/v3";
const evUrl = (cal: string, id?: string) => `${API}/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
const gone = (e: any) => e?.code === 404 || e?.code === 410;
let google: Google = {
  async calendarList(account) {
    const d = await composioCall(`${API}/users/me/calendarList?maxResults=250&showHidden=false`, "GET", undefined, account);
    return d.items ?? [];
  },
  async list(cal, params, account) {
    const items: G[] = [];
    let token: string | undefined;
    for (let n = 0; n < 6; n++) {
      const q = new URLSearchParams({ ...params, maxResults: "250", ...(token ? { pageToken: token } : {}) });
      const d = await composioCall(`${evUrl(cal)}?${q}`, "GET", undefined, account);
      items.push(...(d.items ?? []));
      token = d.nextPageToken;
      if (!token) break;
    }
    return items;
  },
  async get(cal, id, account) {
    try {
      return await composioCall(evUrl(cal, id), "GET", undefined, account);
    } catch (e) {
      if (gone(e)) return null;
      throw e;
    }
  },
  async insert(cal, body, account) {
    try {
      return { item: await composioCall(`${evUrl(cal)}?sendUpdates=none&conferenceDataVersion=1`, "POST", body, account), duplicate: false };
    } catch (e: any) {
      if (e?.code === 409) return { item: null, duplicate: true };
      throw e;
    }
  },
  patch: (cal, id, body, account) => composioCall(`${evUrl(cal, id)}?sendUpdates=none&conferenceDataVersion=1`, "PATCH", body, account),
  async remove(cal, id, account) {
    try {
      await composioCall(`${evUrl(cal, id)}?sendUpdates=none`, "DELETE", undefined, account);
    } catch (e) {
      if (!gone(e)) throw e;
    }
  },
};
export const setGoogle = (g: Google) => void (google = g);

// ---- what Jeff keeps: the project of an event (or its series) and Jeff's suggestions ----
export interface Proposal { id: string; agent: string; calendarId: string; input: EventInput; reason: string; createdAt: number; status: "pending" | "approved" | "rejected"; eventKey?: string }
type Store = { links: Record<string, string>; proposals: Proposal[] };
const file = new JsonFile<Store>("calendar.json", { links: {}, proposals: [] });
/** Tests: a fresh store. */
export const resetStore = (v: Store = { links: {}, proposals: [] }) => void (file.value = v);

const configured = () => config().calendar?.calendars ?? [];
const accountOf = (cal: string) => configured().find((c) => c.id === cal)?.account;
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");

// ---- caches ----
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}
function changed() {
  for (const k of [...cache.keys()]) if (!k.startsWith("cals")) cache.delete(k);
  forgetCalendar();
  publish({ t: "calendar.changed" });
}

/** The configured calendars with Google's name, colour and access role (read-only when the list is unreachable). */
export function calendars(): Promise<CalendarInfo[]> {
  return cached("cals", 10 * 60_000, async () => {
    const conf = configured();
    const byAccount = new Map<string, G[] | null>();
    for (const c of conf) {
      const k = c.account ?? "";
      if (byAccount.has(k)) continue;
      try {
        byAccount.set(k, await google.calendarList(c.account));
      } catch (e: any) {
        console.error("[calendar] calendarList:", e?.message ?? e);
        byAccount.set(k, null);
      }
    }
    if (conf.length && [...byAccount.values()].every((x) => x === null)) cache.delete("cals"); // try again next time
    return conf.map((c) => {
      const list = byAccount.get(c.account ?? "");
      const g = list?.find((x) => (c.id === "primary" ? x.primary : x.id === c.id));
      const role: Role = (g?.accessRole as Role) ?? "reader";
      return { id: c.id, name: String(g?.summaryOverride ?? g?.summary ?? c.id), color: g?.backgroundColor ?? null, primary: c.id === "primary" || !!g?.primary, role, area: c.area ?? null };
    });
  });
}
const writable = (c: CalendarInfo) => c.role === "owner" || c.role === "writer";

function withProject(e: CalEvent): CalEvent {
  const l = file.value.links;
  const p = l[e.key] ?? (e.recurringEventId ? l[`${e.calendarId}/${e.recurringEventId}`] : undefined);
  return p ? { ...e, project: p } : e;
}

async function events(from: number, to: number) {
  const cals = await calendars();
  const out: CalEvent[] = [];
  const errors: { calendarId: string; error: string }[] = [];
  await Promise.all(
    cals.map(async (c) => {
      try {
        const items = await cached(`ev:${c.id}:${from}:${to}`, 60_000, () => google.list(c.id, { singleEvents: "true", orderBy: "startTime", showDeleted: "false", timeMin: iso(from), timeMax: iso(to) }, accountOf(c.id)));
        const list = items.map((i) => fromGoogle(i, c)).filter((e): e is CalEvent => !!e && e.status !== "cancelled");
        // Declined invitations stay out, like everywhere else in Jeff.
        out.push(...list.filter((e) => !e.attendees.some((a) => a.self && a.response === "declined")).map(withProject));
        if (items.length < 1500) emitCalendarRange(c.id, from, to, list.map(asPlanEvent));
      } catch (e: any) {
        console.error("[calendar] events:", e?.message ?? e);
        errors.push({ calendarId: c.id, error: String(e?.message ?? e).slice(0, 160) });
      }
    }),
  );
  return { calendars: cals, events: mergeChanges([], out, from, to), errors };
}

/** What server/plan's sync reads from a range (the Planen blocks follow Google). */
const asPlanEvent = (e: CalEvent) => ({ id: e.id, title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), allDay: e.allDay, html: e.htmlLink, jeff: e.jeff }) as any;

async function changes(since: number, from: number, to: number) {
  const cals = await calendars();
  const out: CalEvent[] = [];
  await Promise.all(
    cals.map(async (c) => {
      const items = await google.list(c.id, { singleEvents: "true", showDeleted: "true", timeMin: iso(from), timeMax: iso(to), updatedMin: iso(since) }, accountOf(c.id));
      out.push(...items.map((i) => fromGoogle(i, c)).filter((e): e is CalEvent => !!e).map(withProject));
    }),
  );
  if (out.length) for (const k of [...cache.keys()]) if (k.startsWith("ev:")) cache.delete(k);
  return out;
}

async function current(calendarId: string, id: string): Promise<{ cal: CalendarInfo; ev: CalEvent | null }> {
  const cal = (await calendars()).find((c) => c.id === calendarId);
  if (!cal) throw new HttpError(404, "Diesen Kalender zeigt Jeff nicht.");
  let g: G | null;
  try {
    g = await google.get(calendarId, id, accountOf(calendarId));
  } catch (e: any) {
    throw new HttpError(502, `Google Kalender nicht erreichbar: ${String(e?.message ?? e).slice(0, 160)}`);
  }
  return { cal, ev: g ? fromGoogle(g, cal) : null };
}

const done = new Map<string, { at: number; result: unknown }>(); // clientId → result (a replayed request, 10 min)
function remember(key: string, result: unknown) {
  const now = Date.now();
  for (const [k, v] of done) if (now - v.at > 600_000) done.delete(k);
  done.set(key, { at: now, result });
  return result;
}
const googleFail = (e: any, what: string) => new HttpError(e?.code === 403 ? 403 : 502, `Google Kalender hat ${what} nicht angenommen: ${String(e?.message ?? e).slice(0, 160)}`);

export async function createEvent(b: { clientId: string; calendarId: string; input: EventInput }) {
  const seen = done.get(`create:${b.clientId}`);
  if (seen) return { ...(seen.result as object), replay: true };
  const cal = (await calendars()).find((c) => c.id === b.calendarId);
  if (!cal) throw new HttpError(404, "Diesen Kalender zeigt Jeff nicht.");
  if (!writable(cal)) throw new HttpError(403, "Dieser Kalender ist schreibgeschützt.");
  const id = await eventIdFor(b.clientId);
  const body = { ...toGoogleBody(b.input, null, `req-${id}`), id };
  let r: { item: G | null; duplicate: boolean };
  try {
    r = await google.insert(b.calendarId, body, accountOf(b.calendarId));
  } catch (e) {
    throw googleFail(e, "den Termin");
  }
  changed();
  const { ev } = await current(b.calendarId, id); // readback
  if (!ev) throw new HttpError(502, "Google hat den Termin nicht gespeichert (Readback leer).");
  const mismatch = readbackMismatch(b.input, ev);
  return remember(`create:${b.clientId}`, { ok: true, event: withProject(ev), duplicate: r.duplicate, readback: mismatch.length ? mismatch : "ok" });
}

export async function updateEvent(b: { clientId?: string; key: string; baseEtag?: string; input: EventInput; confirmGuests?: boolean; force?: boolean }) {
  const k = splitKey(b.key);
  if (!k) throw new HttpError(400, "Ungültiger Termin.");
  if (b.clientId) {
    const seen = done.get(`update:${b.clientId}`);
    if (seen) return { ...(seen.result as object), replay: true };
  }
  const { ev: cur } = await current(k.calendarId, k.id);
  const state = b.force ? (cur && cur.status !== "cancelled" ? "ok" : "gone") : checkConflict(b.baseEtag, cur);
  if (state === "gone") throw new CalError(410, "Der Termin wurde in Google gelöscht.", { conflict: "gone" });
  if (state === "conflict") throw new CalError(409, "Der Termin wurde in Google geändert.", { conflict: "changed", current: withProject(cur!) });
  if (!cur!.canEdit) throw new HttpError(403, "Diesen Termin kann Jeff nicht ändern.");
  const guests = guestsOf(cur!).length;
  if (guests && !b.confirmGuests) throw new CalError(428, `Der Termin hat ${guests} ${guests === 1 ? "Gast" : "Gäste"}. Erst bestätigen.`, { needConfirm: "guests", guests });
  const body = toGoogleBody(b.input, cur, `req-${b.clientId ?? crypto.randomUUID()}`);
  try {
    await google.patch(k.calendarId, k.id, body, accountOf(k.calendarId));
  } catch (e) {
    throw googleFail(e, "die Änderung");
  }
  changed();
  const { ev } = await current(k.calendarId, k.id);
  if (!ev) throw new HttpError(502, "Readback: Termin nach dem Ändern nicht gefunden.");
  const mismatch = readbackMismatch(b.input, ev);
  const res = { ok: true, event: withProject(ev), readback: mismatch.length ? mismatch : "ok" };
  return b.clientId ? remember(`update:${b.clientId}`, res) : res;
}

export async function deleteEvent(b: { key: string; baseEtag?: string; confirmGuests?: boolean; force?: boolean }) {
  const k = splitKey(b.key);
  if (!k) throw new HttpError(400, "Ungültiger Termin.");
  const { ev: cur } = await current(k.calendarId, k.id);
  if (!cur || cur.status === "cancelled") return changed(), { ok: true, alreadyGone: true };
  if (!b.force && checkConflict(b.baseEtag, cur) === "conflict") throw new CalError(409, "Der Termin wurde in Google geändert.", { conflict: "changed", current: withProject(cur) });
  if (!cur.canEdit) throw new HttpError(403, "Diesen Termin kann Jeff nicht löschen.");
  const guests = guestsOf(cur).length;
  if (guests && !b.confirmGuests) throw new CalError(428, `Der Termin hat ${guests} ${guests === 1 ? "Gast" : "Gäste"}. Erst bestätigen.`, { needConfirm: "guests", guests });
  try {
    await google.remove(k.calendarId, k.id, accountOf(k.calendarId));
  } catch (e) {
    throw googleFail(e, "das Löschen");
  }
  changed();
  const { ev: after } = await current(k.calendarId, k.id); // readback: cancelled or gone
  if (after && after.status !== "cancelled") throw new HttpError(502, "Readback: der Termin ist nach dem Löschen noch da.");
  return { ok: true, alreadyGone: false };
}

// ---- suggestions (Jeff proposes, Alex decides; nothing is written before his click) ----
export async function propose(p: { agent: string; calendarId?: string; input: EventInput; reason: string }): Promise<Proposal> {
  const bad = validateInput(p.input, true);
  if (bad) throw new HttpError(400, bad);
  const cals = await calendars();
  const cal = p.calendarId ? cals.find((c) => c.id === p.calendarId) : (cals.find((c) => c.primary && writable(c)) ?? cals.find(writable));
  if (!cal) throw new HttpError(409, "Kein beschreibbarer Kalender.");
  const item: Proposal = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 12), agent: p.agent.slice(0, 64), calendarId: cal.id, input: p.input, reason: p.reason.slice(0, 1000), createdAt: Date.now(), status: "pending" };
  file.update((v) => (v.proposals = [...v.proposals, item].slice(-200)));
  publish({ t: "calendar.changed" });
  return item;
}
export async function decide(id: string, decision: "approve" | "reject") {
  const p = file.value.proposals.find((x) => x.id === id);
  if (!p || p.status !== "pending") throw new HttpError(404, "Diesen Vorschlag gibt es nicht mehr.");
  let result: Record<string, unknown> = {};
  if (decision === "approve") {
    const r = (await createEvent({ clientId: `proposal-${p.id}`, calendarId: p.calendarId, input: p.input })) as { event: CalEvent };
    result = r;
    p.eventKey = r.event.key;
  }
  file.update((v) => (v.proposals = v.proposals.map((x) => (x.id === id ? { ...p, status: decision === "approve" ? "approved" : "rejected" } : x))));
  publish({ t: "calendar.changed" });
  return { ok: true, ...result };
}

// ---- routines ----
export async function setRoutine(key: string, enabled: boolean) {
  const m = /^([\w.-]+)\/([\w-]+)$/.exec(key);
  if (!m) throw new HttpError(400, "Ungültige Routine.");
  const [, profile, id] = m;
  if (!readJobs(profile).some((j) => j.id === id)) throw new HttpError(404, "Diese Routine gibt es nicht mehr.");
  try {
    await runCron(profile, enabled ? "resume" : "pause", id);
  } catch (e: any) {
    throw new HttpError(422, `Hermes: ${e?.message ?? e}`);
  }
  const job = readJobs(profile).find((j) => j.id === id); // readback
  if (!job) throw new HttpError(502, "Readback: Routine nicht gefunden.");
  publish({ t: "calendar.changed" });
  return { ok: true, routine: job, readback: job.enabled === enabled ? "ok" : ["eingeschaltet"] };
}

// ---- project of an event ----
export function setProject(key: string, project: string | null, series: string | null) {
  if (!splitKey(key)) throw new HttpError(400, "Ungültiger Termin.");
  if (project !== null) {
    const [area, pid] = project.split("/");
    if (!area || !pid || !projectsOf(area).some((p) => p.id === pid)) throw new HttpError(404, "Dieses Projekt gibt es nicht.");
  }
  const k = series && splitKey(series) ? series : key;
  file.update((v) => {
    if (project) v.links[k] = project;
    else (delete v.links[k], delete v.links[key]);
  });
  changed();
  return { ok: true, key: k, project };
}

const num = (v: string | null) => (v && /^\d{10,14}$/.test(v) ? Number(v) : NaN);
function range(q: URLSearchParams) {
  const from = num(q.get("from")), to = num(q.get("to"));
  if (!(from < to) || to - from > 100 * 86_400_000) throw new HttpError(400, "Ungültiger Zeitraum.");
  return { from, to };
}
type Body = Record<string, any>;
const body = async (req: { body(): Promise<any> }): Promise<Body> => {
  const b = await req.body().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "Eingabe fehlt.");
  return b;
};
/** A route whose errors may carry extra fields (CalError). */
function r(method: string, path: string, fn: (req: any) => Promise<unknown> | unknown) {
  route(method, path, async (req, res) => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof CalError) return void json(res, e.status, { error: e.message, ...e.extra });
      throw e;
    }
  });
}

export function calendarRoutes() {
  r("GET", "/api/calendar/events", async (req) => {
    const { from, to } = range(req.query);
    const now = Date.now();
    const [g, jobs] = await Promise.allSettled([events(from, to), Promise.resolve().then(allJobs)]);
    const allFailed = g.status === "fulfilled" && g.value.calendars.length > 0 && g.value.errors.length === g.value.calendars.length;
    return {
      calendars: g.status === "fulfilled" ? g.value.calendars : [],
      events: g.status === "fulfilled" ? g.value.events : [],
      calendarErrors: g.status === "fulfilled" && !allFailed ? g.value.errors : [],
      googleError: g.status === "rejected" ? String((g.reason as Error)?.message ?? g.reason) : allFailed ? g.value.errors[0].error : null,
      routines: jobs.status === "fulfilled" ? routineItems(jobs.value, from, to, now) : [],
      routineJobs: jobs.status === "fulfilled" ? jobs.value : [],
      routinesError: jobs.status === "rejected" ? String((jobs.reason as Error)?.message ?? jobs.reason) : null,
      proposals: file.value.proposals.filter((p) => p.status === "pending"),
      fetchedAt: now,
      serverTime: now,
    };
  });
  r("GET", "/api/calendar/changes", async (req) => {
    const { from, to } = range(req.query);
    const since = num(req.query.get("since"));
    if (!since || since < Date.now() - 7 * 86_400_000) throw new HttpError(400, "Ungültiges since.");
    return { changes: await changes(since, from, to), proposals: file.value.proposals.filter((p) => p.status === "pending"), serverTime: Date.now() };
  });
  r("POST", "/api/calendar/events", async (req) => {
    const b = await body(req);
    if (typeof b.clientId !== "string" || !CLIENT_ID.test(b.clientId)) throw new HttpError(400, "Ungültige clientId.");
    if (typeof b.calendarId !== "string" || !CAL_ID.test(b.calendarId)) throw new HttpError(400, "Ungültiger Kalender.");
    const bad = validateInput(b.input, true);
    if (bad) throw new HttpError(400, bad);
    return createEvent({ clientId: b.clientId, calendarId: b.calendarId, input: b.input });
  });
  r("PATCH", "/api/calendar/events", async (req) => {
    const b = await body(req);
    const bad = validateInput(b.input, false);
    if (bad) throw new HttpError(400, bad);
    if (b.clientId !== undefined && !(typeof b.clientId === "string" && CLIENT_ID.test(b.clientId))) throw new HttpError(400, "Ungültige clientId.");
    return updateEvent({ clientId: b.clientId, key: b.key, baseEtag: typeof b.baseEtag === "string" ? b.baseEtag : undefined, input: b.input, confirmGuests: b.confirmGuests === true, force: b.force === true });
  });
  r("DELETE", "/api/calendar/events", async (req) => {
    const b = await body(req);
    return deleteEvent({ key: b.key, baseEtag: typeof b.baseEtag === "string" ? b.baseEtag : undefined, confirmGuests: b.confirmGuests === true, force: b.force === true });
  });
  r("GET", "/api/calendar/proposals", () => ({ proposals: file.value.proposals.filter((p) => p.status === "pending") }));
  r("POST", "/api/calendar/proposals/decide", async (req) => {
    const b = await body(req);
    if (typeof b.id !== "string" || !/^[a-f0-9]{4,36}$/.test(b.id)) throw new HttpError(400, "Ungültige id.");
    if (b.decision !== "approve" && b.decision !== "reject") throw new HttpError(400, "decision: approve oder reject.");
    return decide(b.id, b.decision);
  });
  r("POST", "/api/calendar/routine", async (req) => {
    const b = await body(req);
    if (typeof b.enabled !== "boolean") throw new HttpError(400, "enabled fehlt.");
    return setRoutine(String(b.key ?? ""), b.enabled);
  });
  r("POST", "/api/calendar/project", async (req) => {
    const b = await body(req);
    return setProject(String(b.key ?? ""), typeof b.project === "string" && b.project ? b.project : null, typeof b.series === "string" ? b.series : null);
  });
}
