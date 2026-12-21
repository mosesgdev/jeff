// Kalender → Planen (Time-Blocking): focus blocks Jeff writes into Alex's Google calendar, free tasks to plan, the
// working day, and a reminder when a block starts.
//
//   GET    /api/plan                    blocks, tasks, working hours, the calendar blocks go to
//   POST   /api/plan/blocks             { title, area, kind, ref, s, e, remind } → a new Google event
//   PATCH  /api/plan/blocks/:id         { s?, e?, remind?, title? } → the event changed in Google
//   DELETE /api/plan/blocks/:id         the event deleted in Google
//   POST   /api/plan/tasks              { title, area? }        DELETE /api/plan/tasks/:id
//   POST   /api/plan/work               { from, to } (hours)
//
// Google rules (Alex, 20 Dec): only Alex's own calendar, no guests, no Meet link, sendUpdates=none (no mail to anyone),
// a popup reminder at the start. Every event Jeff writes carries extendedProperties.private.jeff=1; Jeff changes and
// deletes only such events (checked against Google before every change), never anyone else's.
// Google stays the truth: the calendar fetch (server/context) hands every range here, and a block moved or deleted
// in Google follows. The list in data/plan.json holds what Google does not: the link to a session or project and
// whether the reminder went out.
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { composioCall, forgetCalendar, onCalendarRange, type CalEvent } from "../context/index.ts";
import { notifier, registerHolds } from "../notify/index.ts";
import { areasForApp } from "../areas/index.ts";
import { checkSpan, dueReminders, eventBody, isJeffEvent, nextReminder, reminderBody, reminderLine, syncBlocks, targetOf, type BlockKind, type PlanBlock, type PlanTask } from "./model.ts";

type Store = { blocks: PlanBlock[]; tasks: PlanTask[]; work?: [number, number] };
const file = new JsonFile<Store>("plan.json", { blocks: [], tasks: [] });

/** The calendar Jeff writes into: config calendar.plan.calendar, else the first configured calendar. */
export function planCalendar(): { id: string; account?: string } | null {
  const c = config().calendar;
  const p = c?.plan;
  if (p?.calendar) return { id: p.calendar, account: p.account ?? c?.calendars.find((x) => x.id === p.calendar)?.account };
  const first = c?.calendars?.[0];
  return first ? { id: first.id, account: first.account } : null;
}
const work = (): [number, number] => file.value.work ?? [config().calendar?.plan?.workFrom ?? 8, config().calendar?.plan?.workTo ?? 19];

/** Google, through Composio. Replaceable for tests. */
export type Google = {
  get(cal: string, id: string, account?: string): Promise<any>;
  insert(cal: string, body: unknown, account?: string): Promise<any>;
  patch(cal: string, id: string, body: unknown, account?: string): Promise<any>;
  remove(cal: string, id: string, account?: string): Promise<void>;
};
const base = (cal: string) => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events`;
let google: Google = {
  get: (cal, id, account) => composioCall(`${base(cal)}/${encodeURIComponent(id)}`, "GET", undefined, account),
  insert: (cal, body, account) => composioCall(`${base(cal)}?sendUpdates=none&conferenceDataVersion=0`, "POST", body, account),
  patch: (cal, id, body, account) => composioCall(`${base(cal)}/${encodeURIComponent(id)}?sendUpdates=none`, "PATCH", body, account),
  remove: (cal, id, account) => composioCall(`${base(cal)}/${encodeURIComponent(id)}?sendUpdates=none`, "DELETE", undefined, account).then(() => undefined),
};
export const setGoogle = (g: Google) => void (google = g);

const changed = () => (publish({ t: "plan.changed" }), arm());
const view = () => ({ blocks: file.value.blocks, tasks: file.value.tasks, work: work(), calendar: planCalendar()?.id ?? null });
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const kindOf = (v: unknown): BlockKind | null => (v === "session" || v === "project" || v === "task" ? v : null);
const areaOk = (v: unknown) => (typeof v === "string" && areasForApp().some((a) => a.id === v) ? v : null);

/** The event in Google, only if it is Jeff's own. A foreign event (or one that is gone) is refused. */
async function ownEvent(b: PlanBlock, account?: string) {
  let ev: any;
  try {
    ev = await google.get(b.cal, b.id, account);
  } catch (e: any) {
    if (e?.code === 404 || e?.code === 410) return null;
    throw new HttpError(502, "Google Kalender nicht erreichbar.");
  }
  if (!ev || ev.status === "cancelled") return null;
  if (!isJeffEvent(ev)) throw new HttpError(403, "Das ist kein Block von Jeff. Jeff ändert keine fremden Termine.");
  return ev;
}

export async function createBlock(b: { title: string; area: string | null; kind: BlockKind | null; ref: string | null; s: number; e: number; remind: boolean }): Promise<PlanBlock> {
  const cal = planCalendar();
  if (!cal) throw new HttpError(409, "Kein Kalender eingerichtet (config calendar.calendars).");
  let ev: any;
  try {
    ev = await google.insert(cal.id, eventBody(b), cal.account);
  } catch (e: any) {
    console.error("[plan] insert:", e?.message ?? e);
    throw new HttpError(502, "Google Kalender hat den Block nicht angenommen.");
  }
  if (!ev?.id) throw new HttpError(502, "Google Kalender hat keinen Termin zurückgegeben.");
  const block: PlanBlock = { id: String(ev.id), cal: cal.id, ...b, html: ev.htmlLink ?? null };
  file.update((v) => (v.blocks = [...v.blocks.filter((x) => x.id !== block.id), block]));
  forgetCalendar();
  changed();
  return block;
}

export async function changeBlock(id: string, p: { s?: number; e?: number; remind?: boolean; title?: string }): Promise<PlanBlock> {
  const b = file.value.blocks.find((x) => x.id === id);
  if (!b) throw new HttpError(404, "Diesen Block gibt es nicht mehr.");
  const cal = planCalendar();
  const account = cal?.id === b.cal ? cal.account : undefined;
  const next = { ...b };
  if (p.s !== undefined || p.e !== undefined) {
    const span = checkSpan(p.s ?? b.s, p.e ?? b.e);
    if (typeof span === "string") throw new HttpError(400, span);
    Object.assign(next, span);
    if (span.s !== b.s) next.told = undefined;
  }
  if (p.remind !== undefined) next.remind = !!p.remind;
  if (p.title !== undefined) next.title = clip(p.title, 200) || b.title;
  const ev = await ownEvent(b, account);
  if (!ev) {
    file.update((v) => (v.blocks = v.blocks.filter((x) => x.id !== id)));
    changed();
    throw new HttpError(410, "Der Block wurde in Google gelöscht.");
  }
  const body: Record<string, unknown> = {};
  if (next.s !== b.s || next.e !== b.e) Object.assign(body, { start: { dateTime: new Date(next.s).toISOString(), timeZone: "Europe/Berlin" }, end: { dateTime: new Date(next.e).toISOString(), timeZone: "Europe/Berlin" } });
  if (next.remind !== b.remind) body.reminders = reminderBody(next.remind);
  if (next.title !== b.title) body.summary = next.title;
  if (Object.keys(body).length) {
    try {
      await google.patch(b.cal, id, body, account);
    } catch (e: any) {
      console.error("[plan] patch:", e?.message ?? e);
      throw new HttpError(502, "Google Kalender hat die Änderung nicht angenommen.");
    }
  }
  file.update((v) => (v.blocks = v.blocks.map((x) => (x.id === id ? next : x))));
  forgetCalendar();
  changed();
  return next;
}

export async function deleteBlock(id: string) {
  const b = file.value.blocks.find((x) => x.id === id);
  if (!b) return { ok: true };
  const cal = planCalendar();
  const account = cal?.id === b.cal ? cal.account : undefined;
  const ev = await ownEvent(b, account);
  if (ev) {
    try {
      await google.remove(b.cal, id, account);
    } catch (e: any) {
      if (e?.code !== 404 && e?.code !== 410) {
        console.error("[plan] delete:", e?.message ?? e);
        throw new HttpError(502, "Google Kalender hat das Löschen nicht angenommen.");
      }
    }
  }
  file.update((v) => (v.blocks = v.blocks.filter((x) => x.id !== id)));
  forgetCalendar();
  changed();
  return { ok: true };
}

/** A range the calendar fetched: blocks moved or deleted in Google follow (only for the plan calendar, and only
 *  when the fetch was complete: a full page of 250 may have left some out). */
export function onRange(cal: string, from: number, to: number, list: Pick<CalEvent, "id" | "title" | "start" | "end" | "allDay" | "html" | "jeff">[]) {
  if (cal !== planCalendar()?.id || list.length >= 250) return;
  const r = syncBlocks(file.value.blocks, list.map((x) => ({ ...x, jeff: x.jeff ?? null })), cal, from, to);
  if (!r.changed) return;
  file.update((v) => (v.blocks = r.blocks));
  changed();
}

// ---- reminders: a notice when a block starts (Mac and iPhone, through server/notify) ----
let timer: ReturnType<typeof setTimeout> | null = null;
const areaName = (id: string | null) => (id ? areasForApp().find((a) => a.id === id)?.label : undefined);
export function remindNow(now = Date.now()) {
  const due = dueReminders(file.value.blocks, now);
  for (const b of due) notifier.offer({ id: `plan:${b.id}:${b.s}`, kind: "plan", title: b.title, area: areaName(b.area), body: reminderLine(b), target: targetOf(b), at: now });
  if (due.length) file.update((v) => (v.blocks = v.blocks.map((x) => (due.some((d) => d.id === x.id) ? { ...x, told: x.s } : x))));
  return due.length;
}
function arm() {
  if (timer) clearTimeout(timer);
  timer = null;
  const next = nextReminder(file.value.blocks, Date.now());
  if (next === null) return;
  timer = setTimeout(() => (remindNow(), arm()), Math.min(Math.max(next - Date.now() + 200, 0), 2 ** 31 - 1));
  timer.unref?.();
}
/** A plan notice holds while its block runs (then the Mac and iPhone take it away). */
export function planHolds(eventId: string, now = Date.now()) {
  const m = /^plan:(.+):(\d+)$/.exec(eventId);
  const b = m && file.value.blocks.find((x) => x.id === m[1] && x.s === Number(m[2]));
  return !!b && b.e > now;
}

registerHolds("plan:", (id) => planHolds(id));

export function planRoutes() {
  onCalendarRange(onRange);
  // Old blocks go after a month; the list stays small.
  file.update((v) => (v.blocks = v.blocks.filter((b) => b.e > Date.now() - 31 * 864e5)));
  remindNow();
  arm();
  route("GET", "/api/plan", () => view());
  route("POST", "/api/plan/blocks", async (req) => {
    const b = await req.body();
    const span = checkSpan(b?.s, b?.e);
    if (typeof span === "string") throw new HttpError(400, span);
    return createBlock({ title: clip(need(b.title, "title"), 200), area: areaOk(b.area), kind: kindOf(b.kind), ref: typeof b.ref === "string" ? b.ref.slice(0, 300) : null, ...span, remind: b.remind !== false });
  });
  route("PATCH", "/api/plan/blocks/:id", async (req) => {
    const b = await req.body();
    return changeBlock(req.params.id, { s: b?.s, e: b?.e, remind: typeof b?.remind === "boolean" ? b.remind : undefined, title: typeof b?.title === "string" ? b.title : undefined });
  });
  route("DELETE", "/api/plan/blocks/:id", (req) => deleteBlock(req.params.id));
  route("POST", "/api/plan/tasks", async (req) => {
    const b = await req.body();
    const t: PlanTask = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: clip(need(b?.title, "title"), 200), area: areaOk(b?.area), at: Date.now() };
    file.update((v) => (v.tasks = [...v.tasks, t].slice(-200)));
    changed();
    return t;
  });
  route("DELETE", "/api/plan/tasks/:id", (req) => {
    file.update((v) => (v.tasks = v.tasks.filter((t) => t.id !== req.params.id)));
    changed();
    return { ok: true };
  });
  route("POST", "/api/plan/work", async (req) => {
    const b = await req.body();
    const a = Math.round(Number(b?.from)), z = Math.round(Number(b?.to));
    if (!(a >= 0 && z <= 24 && z - a >= 1)) throw new HttpError(400, "Arbeitszeit: von 0 bis 24 Uhr, mindestens eine Stunde.");
    file.update((v) => (v.work = [a, z]));
    changed();
    return view();
  });
}
