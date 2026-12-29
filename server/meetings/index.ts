// Meetings (ported from legacy-app, legacy-app-v2/server/meetings.ts; Alex released the port on 8 Dec): the Recall
// transcripts in a vault's calls/ folder (config meetings.vault), read-only, plus the coming calendar events.
// Nothing is written into the vault. Summaries come from one headless Hermes run (`hermes chat --oneshot
// --source tool`, it stays out of the session lists) and are cached in data/meetings-cache/. What Alex does with
// a meeting (a promise ticked off, the project corrected) lives in data/meetings.json, the same on every device.
//   GET  /api/meetings?area=<id>          the Bereich's meetings (with a project, or Alex's own) and the coming ones
//   GET  /api/meetings/:id                one meeting: transcript, summary, ticked promises; for a coming one the prep
//   POST /api/meetings/:id/summary        summarize again
//   POST /api/meetings/:id/project        { area, project | null }: Alex's correction, kept
//   POST /api/meetings/:id/done           { index, done }: a promise ticked off (or open again)
// Conversations with Jeff (talk.ts, Alex 19 Dec): a Hermes session Alex mostly spoke, or saved as one, is a meeting
// too ("gespraech"): its turns are the transcript, the same headless run summarizes it, its Bereich comes from what
// it is about (several: Persönlich), and it links back to the session and the sessions started from it.
import { execFile } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { config, dataPath } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { knownEvents, VAULTS, weekAhead, type CalEvent } from "../context/index.ts";
import { allProjects, projectOf } from "../projects/index.ts";
import { sessionList, userTurn } from "../sessions/index.ts";
import type { SessionRecord, SessionState } from "../sessions/types.ts";
import { storedRaw } from "../hermes/rest.ts";
import { gatewayClient } from "../hermes/client.ts";
import { stripNote } from "../hermes/note.ts";
import { bereicheIn, carryDone, dropAppNote, dropViewRows, isTalk, isTalkId, maybeTalk, needsSummary, talkArea, talkId, talkLines, talkMarkdown, talkPrompt, TALK, turnsFrom, type Turn } from "./talk.ts";
import { learnPeople, place, type Candidate, type Placed } from "./assign.ts";
import { cleanName, dedupePeople, emailOf, idOf, isMe, mine, nameOf, parseFrontmatter, parseSummary, parseTranscript, parseVaultSummary, seriesOf, setMe, summaryPrompt, type MeetingLine, type MeetingSummary } from "./parse.ts";

export type MeetingRow = {
  id: string;
  title: string;
  start: string;
  end: string | null;
  category: string;
  /** The other people (never Alex), names only. */
  people: string[];
  mine: boolean;
  lines: number;
  /** No recording, nothing to read. */
  empty: boolean;
  series: string;
  area: string | null;
  project: string | null;
  /** How it got its project (manuell, titel, einladung, teilnehmer, bereich). */
  by: Placed["by"] | null;
  /** A coming meeting from the calendar (no note yet): opens with the prep instead of a summary. */
  upcoming?: boolean;
  link?: string | null;
  /** A conversation with Jeff: the session it is. */
  session?: string | null;
  summary: { ready: boolean; origin: "vault" | "hermes" | null; promises: number; mineOpen: number };
};
export type MeetingDetail = {
  meeting: MeetingRow;
  transcript: MeetingLine[];
  summary: MeetingSummary | null;
  done: number[];
  /** A coming meeting: the last one of its series (else of its project) and its promises still open. */
  prep?: { last: MeetingRow | null; open: { index: number; wer: string; text: string; bis: string | null; mine: boolean }[] } | null;
  /** The calendar invite's description (coming meetings). */
  desc?: string | null;
  /** The names that are Alex (config user.name and meetings.me): the page marks his promises with them. */
  me: string[];
  /** A conversation with Jeff: the session itself and the sessions started from it (their state now). */
  talk?: { session: TalkSession; children: TalkSession[]; voice: number; saved: boolean | null; stale: boolean } | null;
};
export type TalkSession = { id: string; title: string; state: SessionState; harness: string; area: string | null; archived?: boolean };

type Entry = { row: MeetingRow; file: string; mtime: number; vault: MeetingSummary | null; people: string[]; emails: string[]; allPeople: string[] };
type State = { done: Record<string, number[]>; place: Record<string, { area: string; project: string | null }> };
const state = new JsonFile<State>("meetings.json", { done: {}, place: {} });

const cfg = () => config().meetings ?? null;
const callsDir = () => (cfg() ? join(VAULTS(), cfg()!.vault, "calls") : null);
const cacheFile = (id: string) => dataPath("meetings-cache", `${id}.json`);
const hermesBin = () => config().hermes.bin?.replace(/^~/, homedir()) ?? join(homedir(), ".local", "bin", "hermes");
const isNotFound = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

let list: { at: number; entries: Entry[] } | null = null;
let building: Promise<Entry[]> | null = null;
const summaries = new Map<string, MeetingSummary | null>();
const pending = new Map<string, Promise<MeetingSummary>>();

async function cached(id: string): Promise<MeetingSummary | null> {
  if (summaries.has(id)) return summaries.get(id)!;
  let s: MeetingSummary | null = null;
  try {
    s = { origin: "hermes", ...JSON.parse(await readFile(cacheFile(id), "utf8")) } as MeetingSummary;
  } catch {
    /* none yet */
  }
  summaries.set(id, s);
  return s;
}

const summaryState = (id: string, s: MeetingSummary | null): MeetingRow["summary"] => {
  const done = new Set(state.value.done[id] ?? []);
  return s
    ? { ready: true, origin: s.origin ?? "hermes", promises: s.zusagen.length, mineOpen: s.zusagen.filter((z, i) => mine(z) && !done.has(i)).length }
    : { ready: false, origin: null, promises: 0, mineOpen: 0 };
};

function read(file: string, path: string, dir: string, mtime: number, text: string): Entry | null {
  const fm = parseFrontmatter(text);
  const start = typeof fm.date === "string" ? fm.date : path.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
  if (!start) return null;
  const heading = text.replace(/^---\n[\s\S]*?\n---/, "").match(/^# (.+)$/m)?.[1]?.trim();
  const title = (typeof fm.title === "string" && fm.title ? fm.title : heading || path.split("/").pop()!.replace(/^\d{4}-\d{2}-\d{2}_/, "").replace(/--\w+\.md$|\.md$/, "")).replace(/([\w.%+-]+)@[\w-]+(\.[\w-]+)+/g, "$1");
  const raw = Array.isArray(fm.participants) ? fm.participants : [];
  const listed = raw.map(nameOf);
  if (typeof fm.salesperson === "string") listed.push(cleanName(fm.salesperson));
  const people = dedupePeople(listed);
  const lines = parseTranscript(text);
  const speakers = new Set(lines.map((l) => l.who).filter(Boolean));
  const vault = parseVaultSummary(text, new Date(mtime).toISOString());
  const owners = vault?.zusagen.flatMap((z) => z.wer.split(/,\s*/)) ?? [];
  const id = idOf(path);
  return {
    file,
    mtime,
    vault,
    allPeople: people,
    people: people.filter((p) => !isMe(p)),
    emails: raw.map(emailOf).filter(Boolean),
    row: {
      id,
      title,
      start,
      end: typeof fm.end === "string" ? fm.end : null,
      category: typeof fm.category === "string" ? fm.category : dir,
      people: people.filter((p) => !isMe(p)),
      mine: people.some(isMe) || [...speakers].some(isMe) || owners.some(isMe),
      lines: lines.length,
      empty: lines.length <= 1 && !vault,
      series: seriesOf(title, people),
      area: null,
      project: null,
      by: null,
      summary: { ready: false, origin: null, promises: 0, mineOpen: 0 },
    },
  };
}

/** The calendar invite of a note: a known event that starts in the same minute. */
function inviteOf(start: string, events: CalEvent[]) {
  if (!/T\d/.test(start)) return null;
  const t = Date.parse(start);
  const e = events.find((x) => /T\d/.test(x.start) && Math.abs(Date.parse(x.start) - t) < 120_000);
  return e ? { text: `${e.title}\n${e.desc ?? ""}`, people: e.attendees.filter((a) => !a.self).map((a) => a.name || a.email) } : null;
}

const candidates = (): Candidate[] => allProjects().map((p) => ({ id: p.id, area: p.area, name: p.name, aliases: p.aliases, people: p.people, closed: p.closed }));
const areaNames = () => config().areas.map((a) => ({ id: a.id, name: a.label }));

/** Projects for every entry: first by title, invite and listed people; then by the guests that taught. */
function placeAll(entries: Entry[]) {
  const projects = candidates();
  const events = knownEvents();
  const fallback = cfg()?.area ?? null;
  const first = entries.map((e) => {
    const manual = state.value.place[e.row.id];
    const facts = { title: e.row.title, people: e.people, emails: e.emails, invite: inviteOf(e.row.start, events) };
    return { e, facts, manual, p: place(facts, projects, { manual }) };
  });
  const learned = learnPeople(first.map((x) => ({ people: x.e.people, key: x.p?.project ? `${x.p.area}/${x.p.project}` : null })));
  for (const x of first) {
    const p = x.p ?? place(x.facts, projects, { learned, areas: areaNames(), fallback });
    x.e.row.area = p?.area ?? null;
    x.e.row.project = p?.project ?? null;
    x.e.row.by = p?.by ?? null;
  }
}

const meNames = () => [config().user.name, ...(cfg()?.me ?? [])].filter(Boolean);

async function scan(): Promise<Entry[]> {
  const root = callsDir();
  setMe(meNames());
  if (!root) return [];
  const prev = new Map((list?.entries ?? []).map((e) => [e.file, e]));
  const out: Entry[] = [];
  // Every note below calls/, sub folders included (sales/close-transcripts); top-level files are not meetings.
  const walk = async (rel: string): Promise<void> => {
    let items: import("node:fs").Dirent[] = [];
    try {
      items = await readdir(join(root, rel), { withFileTypes: true });
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
    for (const f of items) {
      if (f.name.startsWith(".")) continue;
      const path = rel ? `${rel}/${f.name}` : f.name;
      if (f.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!rel || !f.isFile() || !f.name.endsWith(".md") || f.name === "AGENTS.md" || f.name === "STATUS.md") continue;
      const file = join(root, path);
      const mtime = (await stat(file)).mtimeMs;
      const old = prev.get(file);
      const entry = old && old.mtime === mtime ? old : read(file, path, rel.split("/")[0], mtime, await readFile(file, "utf8"));
      if (!entry) continue;
      entry.row.summary = summaryState(entry.row.id, entry.vault ?? (await cached(entry.row.id)));
      out.push(entry);
    }
  };
  await walk("");
  out.sort((a, b) => b.row.start.localeCompare(a.row.start));
  canonicalPeople(out);
  placeAll(out);
  list = { at: Date.now(), entries: out };
  return out;
}

/** A bare first name becomes the full name when the vault knows exactly one person by it. */
function canonicalPeople(entries: Entry[]) {
  const full = new Map<string, Set<string>>();
  for (const e of entries)
    for (const p of e.allPeople)
      if (p.includes(" ")) {
        const first = p.split(" ")[0].toLowerCase();
        full.set(first, (full.get(first) ?? new Set()).add(p));
      }
  for (const e of entries) {
    e.people = dedupePeople(
      e.people.map((p) => {
        const only = !p.includes(" ") ? full.get(p.toLowerCase()) : undefined;
        return only?.size === 1 ? [...only][0] : p;
      }),
    );
    e.row.people = e.people;
  }
}

export async function entries(): Promise<Entry[]> {
  if (list && Date.now() - list.at < 20_000) return list.entries;
  building ??= scan().finally(() => (building = null));
  return building;
}

/** Coming meetings from the calendar: not yet over, with no note of their own. */
async function coming(notes: Entry[]): Promise<MeetingRow[]> {
  const events = await weekAhead().catch(() => [] as CalEvent[]);
  const now = Date.now();
  const projects = candidates();
  const fallback = cfg()?.area ?? null;
  return events
    .filter((e) => !e.allDay && Date.parse(e.end ?? e.start) > now)
    .filter((e) => !notes.some((n) => /T\d/.test(n.row.start) && Math.abs(Date.parse(n.row.start) - Date.parse(e.start)) < 120_000))
    .map((e) => {
      const id = `cal-${e.id.replace(/[^\w-]/g, "").slice(0, 70)}`;
      const people = dedupePeople(e.attendees.filter((a) => !a.self).map((a) => cleanName(a.name) || nameOf(a.email))).filter((p) => p && !isMe(p));
      const p = place({ title: e.title, people, emails: e.attendees.map((a) => a.email.toLowerCase()), invite: { text: `${e.title}\n${e.desc ?? ""}`, people } }, projects, { manual: state.value.place[id], areas: areaNames(), fallback: e.area ?? fallback });
      return {
        id,
        title: e.title,
        start: e.start,
        end: e.end,
        category: "kalender",
        people,
        mine: true,
        lines: 0,
        empty: true,
        series: seriesOf(e.title, people),
        area: p?.area ?? null,
        project: p?.project ?? null,
        by: p?.by ?? null,
        upcoming: true,
        link: e.link,
        summary: { ready: false, origin: null, promises: 0, mineOpen: 0 },
      } satisfies MeetingRow;
    });
}

let comingCache: { at: number; rows: MeetingRow[]; desc: Map<string, string | null> } | null = null;
async function comingRows(notes: Entry[]) {
  if (comingCache && Date.now() - comingCache.at < 60_000) return comingCache;
  const rows = await coming(notes);
  const desc = new Map((await weekAhead().catch(() => [] as CalEvent[])).map((e) => [`cal-${e.id.replace(/[^\w-]/g, "").slice(0, 70)}`, e.desc]));
  comingCache = { at: Date.now(), rows, desc };
  return comingCache;
}

/** The Bereich's meetings: every one with a project there, Alex's own without one, and the coming ones. */
export async function meetingsOf(area: string): Promise<MeetingRow[]> {
  const notes = cfg() ? await entries() : [];
  const up = cfg() ? (await comingRows(notes)).rows : [];
  const talks = (await talkEntries()).map((t) => t.row);
  return [...up, ...notes.map((e) => e.row), ...talks].filter((m) => m.area === area && (m.project || m.mine || m.upcoming));
}

/* ---------- conversations with Jeff (talk.ts) ---------- */

type TalkEntry = { row: MeetingRow; s: SessionRecord; turns: Turn[] };
const turnCache = new Map<string, { at: number; turns: Turn[] }>();
let talks: { at: number; entries: TalkEntry[] } | null = null;
let talkBuilding: Promise<TalkEntry[]> | null = null;
const tried = new Map<string, number>();
const PERSONAL = () => config().areas.find((a) => a.id === "personal")?.id ?? cfg()?.area ?? config().areas[0]?.id ?? "personal";
const agentName = () => config().agent.name || "Jeff";
const userName = () => config().user.name || "Alex";

/** A session's turns as Hermes keeps them (REST with its key, else the gateway, as the session view does). */
async function readTurns(s: SessionRecord): Promise<Turn[]> {
  const raw = process.env[config().hermes.apiKeyEnv] ? await storedRaw(s.native) : (((await gatewayClient(s.profile || undefined).rpc<any>("session.resume", { session_id: s.native })).messages ?? []) as any[]);
  return turnsFrom(raw, { user: (t) => dropAppNote(userTurn(t).text), jeff: (t) => dropViewRows(dropAppNote(stripNote(t))) });
}
let readTurnsFn = readTurns;
export const _testTalks = (fn: typeof readTurns) => ((readTurnsFn = fn), (talks = null), turnCache.clear());

async function turnsOf(s: SessionRecord): Promise<Turn[]> {
  const c = turnCache.get(s.id);
  if (c && c.at === s.updatedAt) return c.turns;
  const turns = await readTurnsFn(s);
  turnCache.set(s.id, { at: s.updatedAt, turns });
  return turns;
}

const asTalkSession = (s: SessionRecord): TalkSession => ({ id: s.id, title: s.title, state: s.state, harness: s.harness, area: s.area, ...(s.archived ? { archived: true } : {}) });

async function buildTalks(): Promise<TalkEntry[]> {
  setMe(meNames());
  const out: TalkEntry[] = [];
  for (const s of sessionList().filter((s) => !s.ghost && maybeTalk(s))) {
    let turns: Turn[];
    try {
      turns = await turnsOf(s);
    } catch {
      continue;
    }
    if (!isTalk(s, turns.filter((t) => t.role === "user").length) || !turns.length) continue;
    const id = talkId(s.id);
    const summary = await cached(id);
    const p = talkArea({ manual: state.value.place[id], bereiche: summary?.bereiche, session: s.area, personal: PERSONAL() });
    const first = turns.find((t) => t.at)?.at ?? s.createdAt;
    const last = [...turns].reverse().find((t) => t.at)?.at ?? s.updatedAt;
    out.push({
      s,
      turns,
      row: {
        id,
        title: s.title,
        start: new Date(first).toISOString(),
        end: new Date(Math.max(last, first)).toISOString(),
        category: TALK,
        people: [],
        mine: true,
        lines: turns.length,
        empty: false,
        series: "",
        area: p.area,
        project: p.project,
        by: p.by,
        session: s.id,
        summary: summaryState(id, summary),
      },
    });
  }
  out.sort((a, b) => b.row.start.localeCompare(a.row.start));
  talks = { at: Date.now(), entries: out };
  autoSummarize(out);
  return out;
}

async function talkEntries(): Promise<TalkEntry[]> {
  if (talks && Date.now() - talks.at < 20_000) return talks.entries;
  talkBuilding ??= buildTalks().finally(() => (talkBuilding = null));
  return talkBuilding;
}

/** Each conversation gets its summary by itself (one run at a time), and a new one once it grew and went quiet. */
let autoQ: Promise<unknown> = Promise.resolve();
function autoSummarize(list: TalkEntry[]) {
  for (const t of list) {
    const lastAt = Date.parse(t.row.end ?? t.row.start);
    const summary = summaries.get(t.row.id) ?? null;
    if (!needsSummary({ summary, turns: t.turns.length, running: t.s.state === "running", lastAt, now: Date.now(), tried: tried.get(t.row.id) })) continue;
    tried.set(t.row.id, t.turns.length);
    autoQ = autoQ.then(() => summarize(t.row.id).catch(() => {}));
  }
}

async function talkDetail(id: string): Promise<MeetingDetail> {
  const t = (await talkEntries()).find((x) => x.row.id === id);
  if (!t) throw new HttpError(404, "Dieses Gespräch gibt es nicht (mehr).");
  const all = sessionList();
  const s = all.find((x) => x.id === t.s.id) ?? t.s;
  const children = all.filter((x) => x.parent === s.id && !x.branch).sort((a, b) => a.createdAt - b.createdAt).map(asTalkSession);
  const summary = await cached(id);
  return {
    meeting: t.row,
    transcript: talkLines(t.turns, userName(), agentName()),
    summary,
    done: state.value.done[id] ?? [],
    me: meNames(),
    talk: { session: asTalkSession(s), children, voice: s.voice ?? 0, saved: s.conversation ?? null, stale: !!summary && (summary.turns ?? 0) < t.turns.length },
  };
}

function summarizeTalk(id: string): Promise<MeetingSummary> {
  const running = pending.get(id);
  if (running) return running;
  const p = (async () => {
    const t = (await talkEntries()).find((x) => x.row.id === id);
    if (!t) throw new HttpError(404, "Dieses Gespräch gibt es nicht (mehr).");
    const file = dataPath("meetings-cache", `${id}.gespraech.md`);
    await writeFile(file, talkMarkdown(t.row.title, talkLines(t.turns, userName(), agentName())), { mode: 0o600 });
    const areas = areaNames();
    const out = await hermes(talkPrompt(file, userName(), agentName(), areas));
    const summary: MeetingSummary = { ...parseSummary(out), bereiche: bereicheIn(out, areas.map((a) => a.id)), turns: t.turns.length };
    const old = await cached(id);
    const done = carryDone(old, summary, state.value.done[id] ?? []);
    await writeFile(cacheFile(id), JSON.stringify(summary, null, 1), { mode: 0o600 });
    summaries.set(id, summary);
    state.update((v) => void (done.length ? (v.done[id] = done) : delete v.done[id]));
    talks = null;
    publish({ t: "meetings.changed" });
    return summary;
  })().finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}

async function detail(id: string): Promise<MeetingDetail> {
  if (isTalkId(id)) return talkDetail(id);
  const notes = await entries();
  const e = notes.find((x) => x.row.id === id);
  if (e) {
    const transcript = parseTranscript(await readFile(e.file, "utf8"));
    return { meeting: e.row, transcript, summary: e.vault ?? (await cached(id)), done: state.value.done[id] ?? [], me: meNames() };
  }
  const c = await comingRows(notes);
  const m = c.rows.find((x) => x.id === id);
  if (!m) throw new HttpError(404, "Dieses Meeting gibt es nicht (mehr).");
  // The prep: the last meeting of the same series, else of the same project, and its promises still open.
  const past = notes.filter((x) => x.row.start < m.start && !x.row.empty);
  const last = (m.series ? past.find((x) => x.row.series === m.series) : undefined) ?? (m.project ? past.find((x) => x.row.area === m.area && x.row.project === m.project) : undefined) ?? null;
  let open: NonNullable<MeetingDetail["prep"]>["open"] = [];
  if (last) {
    const s = last.vault ?? (await cached(last.row.id));
    const done = new Set(state.value.done[last.row.id] ?? []);
    open = (s?.zusagen ?? []).map((z, index) => ({ index, wer: z.wer, text: z.text, bis: z.bis, mine: mine(z) })).filter((z) => !done.has(z.index));
  }
  return { meeting: m, transcript: [], summary: null, done: [], prep: { last: last?.row ?? null, open }, desc: c.desc.get(id) ?? null, me: meNames() };
}

/** One headless Hermes run. `--source tool` keeps it out of the session lists. */
function runHermes(prompt: string): Promise<string> {
  return new Promise((ok, bad) =>
    execFile(hermesBin(), ["chat", "-Q", "--oneshot", "--source", "tool", "-q", prompt], { timeout: 240_000, maxBuffer: 16 * 1024 * 1024 }, (err, so, se) => {
      if (err) return bad(new Error(String(se || err.message).trim().split("\n").pop() || "Die Zusammenfassung ist fehlgeschlagen."));
      ok(so);
    }),
  );
}
let hermes = runHermes;
export const _testHermes = (fn: typeof runHermes) => (hermes = fn);
/** One headless Jeff run for other modules (server/zusagen: what is already done). */
export const oneshot = (prompt: string) => hermes(prompt);

export function summarize(id: string): Promise<MeetingSummary> {
  if (isTalkId(id)) return summarizeTalk(id);
  const running = pending.get(id);
  if (running) return running;
  const p = (async () => {
    const e = (await entries()).find((x) => x.row.id === id);
    if (!e) throw new HttpError(404, "Dieses Meeting gibt es nicht (mehr).");
    if (e.row.empty) throw new HttpError(400, "Keine Aufnahme, nichts zusammenzufassen.");
    const summary = parseSummary(await hermes(summaryPrompt(e.file)));
    await writeFile(cacheFile(id), JSON.stringify(summary, null, 1), { mode: 0o600 });
    summaries.set(id, summary);
    // Ticks belong to the old list of promises: a new summary starts without them.
    state.update((v) => void delete v.done[id]);
    e.row.summary = summaryState(id, e.vault ?? summary);
    publish({ t: "meetings.changed" });
    return summary;
  })().finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}

export function meetingRoutes() {
  route("GET", "/api/meetings", async (req) => {
    const area = req.query.get("area") ?? "";
    if (!cfg()) return { meetings: await meetingsOf(area).catch(() => []), configured: false };
    try {
      return { meetings: await meetingsOf(area), configured: true };
    } catch (e) {
      throw new HttpError(502, `Meetings nicht lesbar: ${(e as Error).message}`);
    }
  });
  route("GET", "/api/meetings/:id", (req) => detail(req.params.id));
  route("POST", "/api/meetings/:id/summary", async (req) => ({ summary: await summarize(req.params.id) }));
  route("POST", "/api/meetings/:id/project", async (req) => {
    const b = await req.body();
    const area = typeof b.area === "string" && b.area ? b.area : null;
    if (!area || !config().areas.some((a) => a.id === area)) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
    const project = typeof b.project === "string" && b.project ? b.project : null;
    if (project && !projectOf(area, project)) throw new HttpError(400, "Dieses Projekt gibt es in dem Bereich nicht.");
    const id = req.params.id;
    state.update((v) => void (v.place[id] = { area, project }));
    list = null;
    comingCache = null;
    talks = null;
    publish({ t: "meetings.changed" });
    return { ok: true };
  });
  route("POST", "/api/meetings/:id/done", async (req) => {
    const b = await req.body();
    const i = Number(b.index);
    if (!Number.isInteger(i) || i < 0 || i > 500) throw new HttpError(400, "index");
    return { done: await setPromiseDone(req.params.id, i, b.done !== false) };
  });
}

/** A promise ticked off (or open again): the meeting view and the Zusagen (server/zusagen) both go through here. */
export async function setPromiseDone(id: string, i: number, done: boolean): Promise<number[]> {
  state.update((v) => {
    const cur = new Set(v.done[id] ?? []);
    if (done) cur.add(i);
    else cur.delete(i);
    v.done[id] = [...cur].sort((x, y) => x - y);
  });
  const e = list?.entries.find((x) => x.row.id === id) ?? talks?.entries.find((x) => x.row.id === id);
  if (e) e.row.summary = summaryState(id, ("vault" in e ? e.vault : null) ?? (await cached(id)));
  publish({ t: "meetings.changed" });
  return state.value.done[id] ?? [];
}

/** Every meeting and conversation with promises, for server/zusagen: its people, series and ticked promises. */
export async function promiseSources(): Promise<{ id: string; title: string; start: string; category: string; series: string; area: string | null; people: string[]; zusagen: { index: number; wer: string; text: string; bis: string | null; mine: boolean }[]; done: number[] }[]> {
  const out = [];
  const rows: { row: MeetingRow; vault: MeetingSummary | null }[] = [...(cfg() ? (await entries()).map((e) => ({ row: e.row, vault: e.vault })) : []), ...(await talkEntries()).map((t) => ({ row: t.row, vault: null }))];
  for (const { row, vault } of rows) {
    const s = vault ?? (await cached(row.id));
    if (!s?.zusagen?.length) continue;
    out.push({ id: row.id, title: row.title, start: row.start, category: row.category, series: row.series, area: row.area, people: row.people, zusagen: s.zusagen.map((z, index) => ({ index, wer: z.wer, text: z.text, bis: z.bis, mine: mine(z) })), done: state.value.done[row.id] ?? [] });
  }
  return out;
}

/** The coming meetings from the calendar (with their people and series), for the card before a meeting. */
export async function comingMeetings(): Promise<MeetingRow[]> {
  return (await comingRows(cfg() ? await entries() : [])).rows;
}

