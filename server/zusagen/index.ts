// Zusagen (Heute, Alex 21 Dec): the promises Alex made, kept with whom, from where, until when, their status and
// history, apart from tasks. They come over from the meeting summaries (Alex's own promises, from 14 days back on
// the first run, every new meeting after that); a tick here ticks the promise in the meeting too and back.
// Before a meeting the card on Heute shows how many points are open with its people and the three most binding,
// with their progress; 5 minutes before, a notice goes to the Mac and the iPhone (server/notify).
//
//   GET  /api/zusagen                    { list, brief, now }: every Zusage, the card for a meeting about to start
//   GET  /api/zusagen?at=<ms>            the same as if it were that time (to look at a card ahead of time)
//   POST /api/zusagen/:id                { status?, due?, effort?, sessions? }: erledigt / offen / verworfen, a new deadline
//                                        (ms or null), the sessions that work on it. Every change goes into the log.
//
// Stored in data/zusagen.json. Nothing here sends anything to anyone.
import { config } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { onPublish, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { areasForApp } from "../areas/index.ts";
import { comingMeetings, promiseSources, setPromiseDone } from "../meetings/index.ts";
import { notifier, registerHolds } from "../notify/index.ts";
import { sessionList } from "../sessions/index.ts";
import { backfill, remapIndex, brief, byUrgency, cardTime, EFFORTS, followMeetings, importFrom, isOverdue, noticeTime, setDue, setEffort, setStatus, type Brief, type Effort, type Store, type Zusage, type ZusageStatus } from "./model.ts";

const file = new JsonFile<Store>("zusagen.json", { list: [], seen: [], since: null, told: {} });
const changed = () => publish({ t: "zusagen.changed" });
const agent = () => config().agent.name || "Jeff";

/** Take new promises over and follow ticks made in the meeting view. At most every 30 s unless forced. */
let lastSync = 0;
let syncing: Promise<void> | null = null;
export function sync(force = false): Promise<void> {
  if (!force && Date.now() - lastSync < 30_000) return syncing ?? Promise.resolve();
  syncing ??= (async () => {
    try {
      const sources = await promiseSources();
      const { store, added } = importFrom(file.value, sources, Date.now(), agent());
      const filled = backfill(store) || remapIndex(store, sources) > 0;
      const moved = followMeetings(store, sources);
      if (added.length || moved.length || filled || store.since !== file.value.since) {
        file.update((v) => Object.assign(v, store));
        changed();
      }
    } catch (e) {
      console.error("[zusagen] sync:", (e as Error)?.message ?? e);
    } finally {
      lastSync = Date.now();
    }
  })().finally(() => (syncing = null));
  return syncing;
}

const sessionsLite = () => sessionList().map((s) => ({ id: s.id, state: s.state, archived: s.archived }));

/** The card for the meeting that starts within 10 minutes or began less than 15 minutes ago. */
async function currentBrief(now = Date.now()): Promise<Brief | null> {
  const coming = await comingMeetings().catch(() => []);
  for (const m of coming.filter((x) => cardTime(Date.parse(x.start), now)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const b = brief(file.value.list, m, sessionsLite(), now);
    if (b) return b;
  }
  return null;
}

/** Ordered for Heute: open ones by urgency, then the last done ones. */
function listView(now = Date.now()) {
  const open = file.value.list.filter((z) => z.status === "offen").sort((a, b) => byUrgency(a, b, now));
  const rest = file.value.list.filter((z) => z.status !== "offen").sort((a, b) => b.updatedAt - a.updatedAt);
  return [...open, ...rest].map((z) => ({ ...z, overdue: isOverdue(z, now) }));
}

// ---- 5 minutes before a meeting: one notice to the Mac and the iPhone ----
const areaName = (id: string | null) => (id ? areasForApp().find((a) => a.id === id)?.label : undefined);
export async function noticeNow(now = Date.now()) {
  const coming = await comingMeetings().catch(() => []);
  let n = 0;
  for (const m of coming) {
    const start = Date.parse(m.start);
    const key = `${m.id}@${start}`;
    if (!noticeTime(start, now) || file.value.told[key]) continue;
    const b = brief(file.value.list, m, sessionsLite(), now);
    if (!b) continue;
    const firstItem = b.items[0];
    notifier.offer({
      id: `zusagen:${key}`,
      kind: "plan",
      title: `${m.title} in ${Math.max(1, Math.round((start - now) / 60_000))} Min`,
      area: areaName(m.area),
      body: `${b.count} offene ${b.count === 1 ? "Punkt" : "Punkte"} mit ${b.with}. Zuerst: ${firstItem.text}`,
      target: { view: "heute" },
      at: now,
    });
    file.update((v) => {
      v.told[key] = now;
      for (const [k, t] of Object.entries(v.told)) if (now - t > 7 * 86_400_000) delete v.told[k];
    });
    n++;
  }
  return n;
}
/** The notice holds until 15 minutes into the meeting. */
registerHolds("zusagen:", (id) => {
  const m = /@(\d+)$/.exec(id);
  return !!m && Date.now() - Number(m[1]) < 15 * 60_000;
});

const STATUS = new Set<ZusageStatus>(["offen", "erledigt", "verworfen"]);

export async function changeZusage(id: string, b: Record<string, unknown>, by: "alex" | "jeff" = "alex") {
  const z = file.value.list.find((x) => x.id === id);
  if (!z) throw new HttpError(404, "Diese Zusage gibt es nicht (mehr).");
  const now = Date.now();
  if (b.status !== undefined) {
    if (!STATUS.has(b.status as ZusageStatus)) throw new HttpError(400, "status: offen, erledigt oder verworfen");
    const was = z.status;
    file.update(() => setStatus(z, b.status as ZusageStatus, by, now));
    // the meeting's promise follows (erledigt there = ticked; open or verworfen = not ticked)
    if (was !== z.status && z.source.kind === "meeting") await setPromiseDone(z.source.meeting, z.source.index, z.status === "erledigt").catch(() => {});
  }
  if (b.due !== undefined) {
    const due = b.due === null ? null : Number(b.due);
    if (due !== null && !(due > 0)) throw new HttpError(400, "due: Zeit in ms oder null");
    file.update(() => setDue(z, due, by, now));
  }
  if (b.effort !== undefined) {
    if (!EFFORTS.includes(Number(b.effort) as Effort)) throw new HttpError(400, "effort: 15, 45 oder 90");
    file.update(() => setEffort(z, Number(b.effort) as Effort, by, now));
  }
  if (b.sessions !== undefined) {
    if (!Array.isArray(b.sessions) || b.sessions.some((s) => typeof s !== "string")) throw new HttpError(400, "sessions: Liste von Session-Ids");
    const next = [...new Set(b.sessions as string[])].slice(0, 20);
    if (next.join() !== z.sessions.join())
      file.update(() => {
        z.log.push({ at: now, by, what: next.length ? `Sessions: ${next.length}` : "Keine Session mehr" });
        z.sessions = next;
        z.updatedAt = now;
      });
  }
  changed();
  return { ...z, overdue: isOverdue(z, now) };
}

export const zusagenList = () => file.value.list;

let timer: ReturnType<typeof setInterval> | null = null;
export function zusagenRoutes() {
  void sync(true).then(() => noticeNow());
  timer = setInterval(() => void sync().then(() => noticeNow()), 60_000);
  timer.unref?.();
  // A promise ticked in the meeting view, a summary that just came in: take it over soon.
  onPublish((ev) => {
    if (ev.t === "meetings.changed") void sync(true);
  });
  route("GET", "/api/zusagen", async (req) => {
    await sync();
    const at = Number(req.query.get("at")) || Date.now();
    return { list: listView(at), brief: await currentBrief(at), now: at };
  });
  route("POST", "/api/zusagen/:id", async (req) => changeZusage(req.params.id, await req.body()));
}

export type { Zusage };
