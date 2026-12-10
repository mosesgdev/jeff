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
};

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
  const notes = await entries();
  const up = (await comingRows(notes)).rows;
  return [...up, ...notes.map((e) => e.row)].filter((m) => m.area === area && (m.project || m.mine || m.upcoming));
}

async function detail(id: string): Promise<MeetingDetail> {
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

export function summarize(id: string): Promise<MeetingSummary> {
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
    if (!cfg()) return { meetings: [], configured: false };
    const area = req.query.get("area") ?? "";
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
    publish({ t: "meetings.changed" });
    return { ok: true };
  });
  route("POST", "/api/meetings/:id/done", async (req) => {
    const b = await req.body();
    const i = Number(b.index);
    if (!Number.isInteger(i) || i < 0 || i > 500) throw new HttpError(400, "index");
    const id = req.params.id;
    state.update((v) => {
      const cur = new Set(v.done[id] ?? []);
      if (b.done === false) cur.delete(i);
      else cur.add(i);
      v.done[id] = [...cur].sort((x, y) => x - y);
    });
    const e = list?.entries.find((x) => x.row.id === id);
    if (e) e.row.summary = summaryState(id, e.vault ?? (await cached(id)));
    publish({ t: "meetings.changed" });
    return { done: state.value.done[id] };
  });
}

