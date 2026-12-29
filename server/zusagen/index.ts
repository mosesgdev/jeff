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
//   POST /api/heute/abend                { text }: the evening dump (spoken) into Persönlich's daily note in the vault
//                                        (`<Persönlich>/daily/<YYYY-MM-DD>.md`, one commit), returns its path.
//
// Stored in data/zusagen.json. Nothing here sends anything to anyone.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "../core/config.ts";
import { vaultOf, VAULTS } from "../context/index.ts";
import { addToOps, editInOps } from "../ops/index.ts";
import { HttpError, route } from "../core/http.ts";
import { onPublish, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { areasForApp } from "../areas/index.ts";
import { comingMeetings, oneshot, promiseSources, setPromiseDone } from "../meetings/index.ts";
import { notifier, registerHolds } from "../notify/index.ts";
import { sessionList } from "../sessions/index.ts";
import { applyVerdicts, checkPrompt, parseVerdicts, backfill, remapIndex, brief, byUrgency, cardTime, EFFORTS, followMeetings, importFrom, isOverdue, noticeTime, setDue, setEffort, setStatus, type Brief, type Effort, type Store, type Zusage, type ZusageStatus } from "./model.ts";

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
      if (added.some((z) => z.status === "offen")) newSince = true;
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

// ---- Jeff checks what is already done (Alex, 22 Dec: "das meiste davon ist schon erledigt", no manual ticking) ----
let checking: Promise<number> | null = null;
let newSince = false;
export const checkRunning = () => !!checking;
/** One headless Jeff run over the open Zusagen; what is done with evidence gets ticked (here and in the meeting). */
export function checkDone(now = Date.now()): Promise<number> {
  checking ??= (async () => {
    const open = file.value.list.filter((z) => z.status === "offen");
    if (!open.length) return 0;
    publish({ t: "zusagen.changed" });
    try {
      const sessions = sessionList()
        .filter((s) => !s.side && !s.ghost && now - (s.updatedAt ?? 0) < 30 * 86_400_000)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .map((s) => ({ title: s.title, state: s.state, area: s.area, at: s.updatedAt ?? 0 }));
      const verdicts = parseVerdicts(await oneshot(checkPrompt(open, sessions, now)));
      let ticked: string[] = [];
      file.update((v) => void (ticked = applyVerdicts(v, verdicts, Date.now())));
      for (const id of ticked) {
        const z = file.value.list.find((x) => x.id === id);
        if (z) await setPromiseDone(z.source.meeting, z.source.index, true).catch(() => {});
      }
      file.update((v) => void (v.checked = { at: Date.now(), done: ticked.length, open: open.length - ticked.length }));
      return ticked.length;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 200);
      console.error("[zusagen] check:", msg);
      file.update((v) => void (v.checked = { at: Date.now(), done: 0, open: open.length, error: msg }));
      return 0;
    }
  })().finally(() => ((checking = null), (newSince = false), changed()));
  return checking;
}
/** Every morning from 7 (once), and whenever new open Zusagen came in. */
function checkDue(now = Date.now()) {
  const last = file.value.checked?.at ?? 0;
  const seven = new Date(now).setHours(7, 0, 0, 0);
  return newSince || (now >= seven && last < seven);
}

/** The evening dump into the daily note of Persönlich (new file, or a new section in today's). */
export async function saveDump(text: string, now = Date.now()): Promise<{ path: string }> {
  const clean = String(text ?? "").replace(/\r/g, "").trim().slice(0, 8000);
  if (!clean) throw new HttpError(400, "Nichts zu speichern.");
  const personal = config().areas.find((a) => a.id === "personal")?.id ?? config().meetings?.area ?? config().areas[0]?.id;
  const v = personal ? vaultOf(personal) : { dir: null, want: "" };
  if (!v.dir || !v.dir.startsWith("mosesgdev/")) throw new HttpError(503, "Für Persönlich gibt es in /ops keinen Ordner.");
  const d = new Date(now);
  const day = d.toLocaleDateString("sv-SE");
  const time = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const rel = `${v.dir.slice("mosesgdev/".length)}/daily/${day}.md`;
  const section = `## Abend-Dump ${time}\n\n${clean}\n`;
  if (existsSync(join(VAULTS(), "mosesgdev", rel))) await editInOps(rel, (t) => `${t.replace(/\s*$/, "")}\n\n${section}`, `Tagesnotiz ${day}: Abend-Dump`, "Alex in Jeff (Heute)");
  else await addToOps([{ rel, text: `---\ntitle: Tagesnotiz ${day}\ncreated: ${day}\n---\n\n# ${d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}\n\n${section}` }], `Tagesnotiz ${day}`, "Alex in Jeff (Heute)");
  return { path: `mosesgdev/${rel}` };
}

let timer: ReturnType<typeof setInterval> | null = null;
export function zusagenRoutes() {
  void sync(true).then(() => noticeNow());
  timer = setInterval(() => void sync().then(() => (noticeNow(), checkDue() && !checking && void checkDone())), 60_000);
  timer.unref?.();
  // A promise ticked in the meeting view, a summary that just came in: take it over soon.
  onPublish((ev) => {
    if (ev.t === "meetings.changed") void sync(true);
  });
  route("GET", "/api/zusagen", async (req) => {
    await sync();
    const at = Number(req.query.get("at")) || Date.now();
    return { list: listView(at), brief: await currentBrief(at), now: at, checked: file.value.checked ?? null, checking: !!checking };
  });
  route("POST", "/api/zusagen/check", async () => ({ done: await checkDone() }));
  route("POST", "/api/zusagen/:id", async (req) => changeZusage(req.params.id, await req.body()));
  route("POST", "/api/heute/abend", async (req) => saveDump(String((await req.body())?.text ?? "")));
}

export type { Zusage };
