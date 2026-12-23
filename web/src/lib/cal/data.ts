// Kalender data: one store for the page, the inspector and the mini month (server/calendar). The browser keeps only UI state
// (view, hidden calendars, routines on or off, list or grid, project filter) in localStorage. Writes go out only from a
// click (Save, Delete, Create, a drop) and are optimistic with rollback and a toast; the server reads every write back.
// Two-way: the change feed is polled every 30 s while the page is open and the page reloads on the live "calendar.changed".
// A change in Google never overwrites an open edit (the form says "In Google geändert"); a change made here never
// overwrites a newer Google version (409). An event with other people on it changes only after Alex confirmed.
// Ported from Life OS (life-os-v2 web/src/calendar/data.ts; see server/calendar/NOTICE.md).
import { useEffect, useSyncExternalStore } from "react";
import { onLive } from "../live.ts";
import { t } from "./strings.ts";
import * as L from "./logic.ts";

export interface CalInfo { id: string; name: string; color: string | null; primary: boolean; role: "owner" | "writer" | "reader" | "freeBusyReader"; area: string | null }
export interface RoutineJob {
  key: string; profile: string; id: string; name: string; enabled: boolean;
  state: "ok" | "failing" | "paused" | "done" | "waiting";
  schedule: { kind?: string; expr?: string; minutes?: number; run_at?: string }; scheduleDisplay: string;
  nextRun: string | null; lastRun: string | null; lastStatus: string | null; lastError: string | null; failures: number; kind: "agent" | "script";
}
export interface Proposal { id: string; agent: string; calendarId: string; input: L.EventInput; reason: string; createdAt: number; status: string }
export interface Draft { calendarId?: string; start: number; end: number; allDay?: boolean }
export type Outcome = "ok" | "conflict" | "gone" | "error" | "cancelled";
export type Layout = "grid" | "list";

interface State {
  view: L.View; anchor: number; from: number; to: number; layout: Layout;
  calendars: CalInfo[]; events: L.CalEvent[]; routines: L.RoutineItem[]; jobs: RoutineJob[];
  googleError: string | null; calendarErrors: { calendarId: string; error: string }[]; routinesError: string | null;
  loading: boolean; loaded: boolean; fetchedAt: number | null; serverTime: number;
  hidden: string[]; showRoutines: boolean; draft: Draft | null; proposals: Proposal[]; busy: string[];
  /** Show only this project's events (`<area>/<id>`), null = all. */
  project: string | null;
}

const VIEW_KEY = "jeff.cal.view", HIDDEN_KEY = "jeff.cal.hidden", ROUTINES_KEY = "jeff.cal.routines", LAYOUT_KEY = "jeff.cal.layout", PROJECT_KEY = "jeff.cal.project";
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
};

function initial(): State {
  const v = read(VIEW_KEY);
  const view: L.View = v === "day" || v === "month" ? v : "week";
  const anchor = Date.now();
  const r = L.rangeFor(view, anchor);
  let hidden: string[] = [];
  try {
    const h = JSON.parse(read(HIDDEN_KEY) ?? "[]");
    if (Array.isArray(h)) hidden = h.filter((x) => typeof x === "string");
  } catch {
    /* keep default */
  }
  return {
    view, anchor, from: r.from, to: r.to, layout: read(LAYOUT_KEY) === "list" ? "list" : "grid",
    calendars: [], events: [], routines: [], jobs: [], googleError: null, calendarErrors: [], routinesError: null,
    loading: false, loaded: false, fetchedAt: null, serverTime: 0, hidden, showRoutines: read(ROUTINES_KEY) === "1", draft: null, proposals: [], busy: [],
    project: read(PROJECT_KEY),
  };
}

let state: State = initial();
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
/** Tests and Elyx: start over (a fresh view, nothing loaded). */
export function resetCalendar(p: Partial<State> = {}) {
  state = { ...initial(), ...p };
  const r = L.rangeFor(state.view, state.anchor);
  state = { ...state, from: r.from, to: r.to };
  listeners.forEach((l) => l());
}

// ---- toasts and the guest confirmation: the page renders them (Kalender.tsx registers the sinks) ----
export type Toast = { text: string; undo?: () => void };
let toastSink: ((t: Toast) => void) | null = null;
export const setToastSink = (f: (t: Toast) => void) => ((toastSink = f), () => void (toastSink === f && (toastSink = null)));
export const toast = (text: string, undo?: () => void) => toastSink?.({ text, undo });
export type Ask = { title: string; guests: number; kind: "change" | "delete" };
let askSink: ((a: Ask) => Promise<boolean>) | null = null;
export const setAskSink = (f: (a: Ask) => Promise<boolean>) => ((askSink = f), () => void (askSink === f && (askSink = null)));
/** Alex confirms a change to an event with other people on it (never asked for events without guests). */
const confirmGuests = async (ev: L.CalEvent, kind: Ask["kind"]) => (askSink ? askSink({ title: ev.title || t("noTitle"), guests: L.guestsOf(ev).length, kind }) : false);

// ---- http ----
interface Reply<T = Record<string, any>> { ok: boolean; status: number; data: T }
async function http<T = Record<string, any>>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data: data as T };
  } catch (e) {
    return { ok: false, status: 0, data: { error: (e as Error).message } as T };
  }
}
const errText = (r: Reply) => String(r.data?.error ?? (r.status || "keine Verbindung"));

// ---- loading and sync ----
let loadSeq = 0, lastFull = 0, viewOpen = 0, timer: ReturnType<typeof setTimeout> | undefined;
const pending = new Set<string>(); // event keys with a write in flight: the feed must not touch them
const removed = new Set<string>(); // deleted here, the undo window or the request still open: no answer brings them back

export async function load(): Promise<void> {
  const seq = ++loadSeq;
  const { from, to } = state;
  set({ loading: true });
  const r = await http<any>("GET", `/api/calendar/events?from=${from}&to=${to}`);
  if (seq !== loadSeq) return;
  if (!r.ok) return set({ loading: false, loaded: true, googleError: errText(r), routinesError: null });
  const d = r.data;
  const events: L.CalEvent[] = Array.isArray(d.events) ? d.events : [];
  const keep = state.events.filter((e) => pending.has(e.key) || e.id.startsWith("tmp-"));
  lastFull = Date.now();
  set({
    loading: false, loaded: true, calendars: Array.isArray(d.calendars) && d.calendars.length ? d.calendars : state.calendars,
    events: L.mergeChanges(events, keep, from, to).filter((e) => !removed.has(e.key)), routines: Array.isArray(d.routines) ? d.routines : [], jobs: Array.isArray(d.routineJobs) ? d.routineJobs : [],
    googleError: d.googleError ?? null, calendarErrors: Array.isArray(d.calendarErrors) ? d.calendarErrors : [], routinesError: d.routinesError ?? null,
    proposals: Array.isArray(d.proposals) ? d.proposals : state.proposals, fetchedAt: d.fetchedAt ?? Date.now(), serverTime: d.serverTime ?? Date.now(),
  });
}

async function poll(): Promise<void> {
  if (typeof document !== "undefined" && document.hidden) return;
  if (!state.loaded || state.googleError || Date.now() - lastFull > (viewOpen ? 120_000 : 300_000)) return load();
  const since = Math.max(state.serverTime - 5_000, Date.now() - 6 * 86_400_000);
  const { from, to } = state;
  const r = await http<any>("GET", `/api/calendar/changes?since=${since}&from=${from}&to=${to}`);
  if (!r.ok || from !== state.from || to !== state.to) return;
  const changes: L.CalEvent[] = (Array.isArray(r.data.changes) ? r.data.changes : []).filter((c: L.CalEvent) => !pending.has(c.key));
  set({ serverTime: r.data.serverTime ?? state.serverTime, ...(Array.isArray(r.data.proposals) ? { proposals: r.data.proposals } : {}), ...(changes.length ? { events: L.mergeChanges(state.events, changes, from, to) } : {}) });
}

function schedule() {
  clearTimeout(timer);
  if (!listeners.size) return;
  timer = setTimeout(async () => {
    try {
      await poll();
    } finally {
      schedule();
    }
  }, viewOpen ? 30_000 : 300_000);
}

let liveWired = false, liveTimer: ReturnType<typeof setTimeout> | undefined;
function wireLive() {
  if (liveWired) return;
  liveWired = true;
  // Another window (or Jeff, or Planen) changed something: load again, a moment later so the burst of a write settles.
  const soon = () => (clearTimeout(liveTimer), (liveTimer = setTimeout(() => !pending.size && listeners.size && void load(), 400)));
  onLive("calendar.changed", soon);
  onLive("plan.changed", soon);
  onLive("live.open", soon);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  wireLive();
  if (listeners.size === 1) {
    if (!state.loaded) void load();
    schedule();
  }
  return () => {
    listeners.delete(l);
    if (!listeners.size) clearTimeout(timer);
  };
};

export function useCalendar(): State {
  return useSyncExternalStore(subscribe, () => state);
}
/** The page calls this while mounted: the feed goes to 30 s and refreshes at once when it opens after a pause. */
export function useCalendarOpen() {
  useEffect(() => {
    viewOpen++;
    schedule();
    if (state.loaded && Date.now() - lastFull > 30_000) void poll();
    return () => {
      viewOpen--;
      schedule();
    };
  }, []);
}

// ---- view state ----
function setRange(view: L.View, anchor: number) {
  const r = L.rangeFor(view, anchor);
  const changed = r.from !== state.from || r.to !== state.to;
  set({ view, anchor, from: r.from, to: r.to });
  if (changed) void load();
}
export const setView = (v: L.View) => (write(VIEW_KEY, v), setRange(v, state.anchor));
export const goTo = (anchor: number) => setRange(state.view, anchor);
export const goToday = () => setRange(state.view, Date.now());
export const step = (dir: -1 | 1) => setRange(state.view, L.shift(state.view, state.anchor, dir));
export const openDay = (day: number) => (write(VIEW_KEY, "day"), setRange("day", day));
export const reload = () => (loadSeq++, load());
export const setLayout = (l: Layout) => (write(LAYOUT_KEY, l), set({ layout: l }));
export const setProjectFilter = (p: string | null) => (write(PROJECT_KEY, p), set({ project: p }));

export function toggleCalendar(id: string) {
  const hidden = state.hidden.includes(id) ? state.hidden.filter((x) => x !== id) : [...state.hidden, id];
  write(HIDDEN_KEY, JSON.stringify(hidden));
  set({ hidden });
}
export function toggleRoutinesShown() {
  write(ROUTINES_KEY, state.showRoutines ? "0" : "1");
  set({ showRoutines: !state.showRoutines });
}
export const setDraft = (d: Draft | null) => set({ draft: d });

export const writableCalendars = (cals: readonly CalInfo[]) => cals.filter((c) => c.role === "owner" || c.role === "writer");
export const primaryWritable = (cals: readonly CalInfo[]) => {
  const w = writableCalendars(cals);
  return (w.find((c) => c.primary) ?? w[0])?.id;
};

const newClientId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const busy = (key: string, on: boolean) => set({ busy: on ? [...state.busy, key] : state.busy.filter((k) => k !== key) });
const replaceEvent = (key: string, next: L.CalEvent | null) => set({ events: L.mergeChanges(state.events.filter((e) => e.key !== key), next ? [next] : [], state.from, state.to) });
const readbackToast = (r: Reply) => Array.isArray(r.data.readback) && toast(t("toastReadback", { fields: r.data.readback.join(", ") }));

// ---- writes (only ever from a click in the page) ----
/** Create. The draft shows at once; Google's answer (read back by the server) replaces it, a failure removes it again. */
export async function createEvent(calendarId: string, input: L.EventInput): Promise<L.CalEvent | null> {
  const clientId = newClientId();
  const temp = L.eventFromInput(calendarId, clientId, input);
  temp.area = state.calendars.find((c) => c.id === calendarId)?.area ?? null;
  pending.add(temp.key);
  set({ events: L.mergeChanges(state.events, [temp], state.from, state.to) });
  const r = await http<any>("POST", "/api/calendar/events", { clientId, calendarId, input });
  pending.delete(temp.key);
  if (!r.ok || !r.data.event) {
    replaceEvent(temp.key, null);
    toast(t("toastCreateFailed", { error: errText(r) }));
    return null;
  }
  const ev = r.data.event as L.CalEvent;
  set({ events: L.mergeChanges(state.events.filter((e) => e.key !== temp.key && e.key !== ev.key), [ev], state.from, state.to) });
  toast(t("toastCreated", { title: ev.title || t("noTitle") }));
  readbackToast(r);
  return ev;
}

export interface UpdateOpts { baseEtag?: string; force?: boolean; quiet?: boolean }
type Written = { outcome: Outcome; event?: L.CalEvent };

// A change made while the one before it is still on its way (a drag right after "Sichern"): writes to one event go out one
// after the other. The screen shows Google's last answer plus everything not answered yet, so no answer undoes a later
// change. The later one started from the etag before the first: `became` leads from there to the etag our own write made.
// Only our own writes are in it, so a change someone else made in Google still ends in a conflict.
const queues = new Map<string, { google: L.CalEvent; open: L.EventInput[]; last: Promise<unknown> }>();
const became = new Map<string, string>();
const etagNow = (key: string, etag: string) => {
  for (let next; (next = became.get(`${key} ${etag}`)); ) etag = next;
  return etag;
};

/** Edit, move, resize. Optimistic; on a failure the old version comes back. A conflict returns "conflict" and shows Google's version. */
export async function updateEvent(ev: L.CalEvent, input: L.EventInput, o: UpdateOpts = {}): Promise<Written> {
  const { key } = ev;
  const before = state.events.find((e) => e.key === key) ?? ev;
  const confirmed = L.guestsOf(before).length > 0;
  if (confirmed && !(await confirmGuests(before, "change"))) return { outcome: "cancelled" };
  const q = queues.get(key) ?? { google: state.events.find((e) => e.key === key) ?? ev, open: [], last: Promise.resolve() };
  queues.set(key, q);
  pending.add(key);
  q.open.push(input);
  const show = (google: L.CalEvent | null) => {
    if (google) q.google = google;
    if (!removed.has(key)) replaceEvent(key, google && q.open.reduce(L.applyInput, google));
  };
  show(q.google);
  const mine = q.last.then(() => sendUpdate(ev, input, o, confirmed, before, (google) => (q.open.shift(), show(google === "keep" ? q.google : google))));
  q.last = mine;
  const res = await mine;
  if (q.last === mine) {
    queues.delete(key);
    if (!removed.has(key)) pending.delete(key);
  }
  return res;
}

/** One write and its answer; `settle` gets the event as Google has it now (null: gone, "keep": as before this write). */
async function sendUpdate(ev: L.CalEvent, input: L.EventInput, o: UpdateOpts, confirmed: boolean, before: L.CalEvent, settle: (google: L.CalEvent | null | "keep") => void): Promise<Written> {
  const baseEtag = etagNow(ev.key, o.baseEtag ?? ev.etag);
  const send = (confirmGuests: boolean) => http<any>("PATCH", "/api/calendar/events", { clientId: newClientId(), key: ev.key, baseEtag, input, confirmGuests, force: o.force === true });
  let r = await send(confirmed);
  if (r.status === 428 && (await confirmGuests(before, "change"))) r = await send(true);
  if (r.ok && r.data.event) {
    const next = r.data.event as L.CalEvent;
    if (next.etag !== baseEtag) became.set(`${ev.key} ${baseEtag}`, next.etag);
    settle(next);
    if (!o.quiet) toast(t("toastSaved"));
    readbackToast(r);
    return { outcome: "ok", event: next };
  }
  if (r.status === 409 && r.data.current) {
    settle(r.data.current as L.CalEvent);
    toast(t("toastChanged"));
    return { outcome: "conflict", event: r.data.current };
  }
  if (r.status === 410) {
    settle(null);
    toast(t("toastGone"));
    return { outcome: "gone" };
  }
  settle("keep");
  if (r.status !== 428) toast(t("toastSaveFailed", { error: errText(r) }));
  return { outcome: r.status === 428 ? "cancelled" : "error" };
}

/** Delete with an undo window (like sending mail): the event disappears at once, the request goes out after the window. */
export async function deleteEvent(ev: L.CalEvent): Promise<void> {
  const guests = L.guestsOf(ev).length > 0;
  if (guests && !(await confirmGuests(ev, "delete"))) return;
  pending.add(ev.key);
  removed.add(ev.key);
  replaceEvent(ev.key, null);
  let undone = false;
  const restore = () => {
    removed.delete(ev.key);
    if (!queues.has(ev.key)) pending.delete(ev.key);
    set({ events: L.mergeChanges(state.events, [ev], state.from, state.to) });
  };
  toast(t("toastDeleted", { title: ev.title || t("noTitle") }), () => ((undone = true), restore()));
  setTimeout(async () => {
    if (undone) return;
    await queues.get(ev.key)?.last; // a save still on its way lands first
    const r = await http<any>("DELETE", "/api/calendar/events", { key: ev.key, baseEtag: etagNow(ev.key, ev.etag), confirmGuests: guests });
    pending.delete(ev.key);
    removed.delete(ev.key);
    if (r.ok) return;
    if (r.status === 409 && r.data.current) {
      set({ events: L.mergeChanges(state.events, [r.data.current], state.from, state.to) });
      toast(t("toastChanged"));
      return;
    }
    restore();
    toast(t("toastDeleteFailed", { error: errText(r) }));
  }, DELETE_WINDOW);
}
/** How long a delete can be undone (ms). Tests shorten it. */
export let DELETE_WINDOW = 5_900;
export const setDeleteWindow = (ms: number) => void (DELETE_WINDOW = ms);

// ---- suggestions ----
export async function decideProposal(p: Proposal, decision: "approve" | "reject") {
  busy(`proposal:${p.id}`, true);
  const r = await http<any>("POST", "/api/calendar/proposals/decide", { id: p.id, decision });
  busy(`proposal:${p.id}`, false);
  if (!r.ok) return void toast(t("toastProposalFailed", { error: errText(r) }));
  set({ proposals: state.proposals.filter((x) => x.id !== p.id) });
  if (decision === "approve" && r.data.event) {
    set({ events: L.mergeChanges(state.events, [r.data.event], state.from, state.to) });
    toast(t("toastCreated", { title: p.input.title ?? "" }));
  } else toast(t("toastRejected"));
}

// ---- routines: the switch (Hermes, read back by the server) ----
export async function toggleRoutine(job: RoutineJob, enabled: boolean): Promise<void> {
  const key = `routine:${job.key}`;
  busy(key, true);
  const before = state.jobs;
  set({ jobs: state.jobs.map((j) => (j.key === job.key ? { ...j, enabled, state: enabled ? "ok" : "paused" } : j)) });
  const r = await http<any>("POST", "/api/calendar/routine", { key: job.key, enabled });
  busy(key, false);
  if (!r.ok || !r.data.routine) {
    set({ jobs: before });
    return void toast(t("toastRoutineFailed", { error: errText(r) }));
  }
  set({ jobs: state.jobs.map((j) => (j.key === job.key ? (r.data.routine as RoutineJob) : j)) });
  toast(t(enabled ? "toastRoutineOn" : "toastRoutineOff", { name: job.name }), () => void toggleRoutine(r.data.routine as RoutineJob, !enabled));
  void load(); // its runs appear or go
}

// ---- project of an event (or its series) ----
export async function setEventProject(ev: L.CalEvent, project: string | null) {
  const before = state.events;
  set({ events: state.events.map((e) => (e.key === ev.key || (ev.recurringEventId && e.recurringEventId === ev.recurringEventId) ? { ...e, project } : e)) });
  const r = await http<any>("POST", "/api/calendar/project", { key: ev.key, project, series: ev.recurringEventId ? `${ev.calendarId}/${ev.recurringEventId}` : null });
  if (!r.ok) {
    set({ events: before });
    toast(t("toastProjectFailed", { error: errText(r) }));
  }
}

// ---- helpers for views ----
export const visibleEvents = (s: State) => s.events.filter((e) => !s.hidden.includes(e.calendarId) && (!s.project || e.project === s.project));
export const calOf = (s: State, id: string) => s.calendars.find((c) => c.id === id);
