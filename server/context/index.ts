// What Jeff knows around a conversation, from real sources only:
//   GET /api/context?area=<id>   the Bereich's notes and memory from the Obsidian vaults (/ops is the source of
//                                truth; a Bereich is a #channel, not a Hermes profile), its next appointments from
//                                Google Calendar, and on the Jeff page the /ops backlog plus Jeff's own memory,
//                                crons and skills (the one Hermes behind every channel).
//   GET /api/vault/note?path=    one vault note, read-only (the side column opens it in place).
//   GET /api/sessions/:id/agents the subagents a Hermes session spawned (Hermes' state.db, read-only).
// Everything here only reads. /ops is a Git repo that every Mac writes to (server/ops files facts into it).
// A source that is not there gives null or an empty list, never a made-up one.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { DEFAULT_PROFILE } from "../hermes/runtime.ts";
import { sessionList } from "../sessions/index.ts";

const HERMES = () => process.env.HERMES_ROOT ?? join(homedir(), ".hermes");
const homeOf = (profile: string) => (profile === DEFAULT_PROFILE ? HERMES() : /^[\w.-]+$/.test(profile) ? join(HERMES(), "profiles", profile) : null);
export const VAULTS = () => process.env.JEFF_VAULTS ?? join(homedir(), "vaults");
const OPS = "mosesgdev/ops";

// ---- vault (Obsidian, read-only) ----
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
const relOk = (rel: string) => !!rel && !rel.startsWith("/") && !rel.split(/[\\/]/).includes("..");

/** The vault folder of a Bereich ("" = the Jeff page: /ops). `want` is where it should be when it is missing. */
export function vaultOf(area: string): { dir: string | null; want: string } {
  if (!area) return { dir: existsSync(join(VAULTS(), OPS)) ? OPS : null, want: OPS };
  const a = config().areas.find((x) => x.id === area);
  const cands = a?.vault ? [a.vault] : [`mosesgdev/projekte/${area}`, ...(a ? [`mosesgdev/projekte/${slug(a.label)}`] : [])];
  return { dir: cands.find((c) => relOk(c) && existsSync(join(VAULTS(), c))) ?? null, want: cands[0] };
}

export type Note = { path: string; title: string; updated: number };
const SKIP = new Set(["archive", "_archiv", "archiv", "daily", "logs", "log", "inbox", "_inbox", "memory", "claude-memory", "node_modules", "attachments", "assets"]);
const titleOf = (f: string) => basename(f).replace(/\.md$/i, "");

/** The Bereich's notes: context/README first, then the most recently changed. */
function notes(dir: string): Note[] {
  const root = join(VAULTS(), dir);
  const out: Note[] = [];
  const walk = (d: string, depth: number) => {
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith(".") || n.startsWith("_")) continue;
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (depth < 3 && !SKIP.has(n.toLowerCase())) walk(p, depth + 1);
      } else if (/\.md$/i.test(n) && !/^(AGENTS|CLAUDE)\.md$/.test(n))
        // A project's context.md is named after its folder ("kunden-onboarding", not "context" three times).
        out.push({ path: relative(VAULTS(), p), title: /^context\.md$/i.test(n) ? basename(d) : titleOf(n), updated: st.mtimeMs });
    }
  };
  walk(root, 1);
  const first = (x: Note) => (/^(context|readme|home)$/i.test(x.title) && !x.path.slice(dir.length + 1).includes(sep) ? 0 : 1);
  return out.sort((a, b) => first(a) - first(b) || b.updated - a.updated).slice(0, 40);
}

export type MemoryEntry = { title: string; hook?: string; path?: string };
/** The Bereich's memory in the vault: the MEMORY.md index of memory/ (or claude-memory/), else its files. */
function vaultMemory(dir: string): MemoryEntry[] | null {
  for (const sub of ["memory", "claude-memory"]) {
    const d = join(VAULTS(), dir, sub);
    if (!existsSync(d)) continue;
    const idx = join(d, "MEMORY.md");
    const out: MemoryEntry[] = [];
    if (existsSync(idx)) {
      for (const m of readFileSync(idx, "utf8").matchAll(/^\s*[-*]\s*\[([^\]]+)\]\(([^)]+\.md)\)\s*(?:[—–:-]+\s*(.*))?$/gm)) {
        const rel = join(dir, sub, decodeURIComponent(m[2]));
        if (relOk(m[2]) && existsSync(join(VAULTS(), rel))) out.push({ title: m[1].trim(), hook: m[3]?.trim() || undefined, path: rel });
      }
    }
    if (!out.length) {
      for (const n of readdirSync(d).filter((n) => /\.md$/i.test(n) && !/^(MEMORY|_ABOUT|AGENTS|CLAUDE)\.md$/i.test(n)))
        out.push({ title: titleOf(n).replace(/^(project|reference|feedback|fix|handoff)_/, "").replace(/[-_]/g, " "), path: join(dir, sub, n) });
    }
    return out;
  }
  return null;
}

/** The open points of /ops (offen.md): one entry per top-level list item, bold and links stripped. */
function offen(): string[] | null {
  const f = join(VAULTS(), OPS, "offen.md");
  if (!existsSync(f)) return null;
  return readFileSync(f, "utf8")
    .split("\n")
    .filter((l) => /^(\d+\.|[-*])\s+/.test(l) && !/erledigt/i.test(l))
    .map((l) =>
      l
        .replace(/^(\d+\.|[-*])\s+/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
        .trim(),
    )
    .filter(Boolean);
}

function readNote(rel: string) {
  if (!relOk(rel) || !/\.md$/i.test(rel)) throw new HttpError(400, "not a note");
  const root = realpathSync(VAULTS());
  let f: string;
  try {
    f = realpathSync(join(root, rel));
  } catch {
    throw new HttpError(404, "no such note");
  }
  if (!f.startsWith(root + sep)) throw new HttpError(400, "outside the vaults");
  const text = readFileSync(f, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
  return { path: rel, title: titleOf(f), text: text.slice(0, 200_000), updated: statSync(f).mtimeMs };
}

// ---- memory ----
function memory(home: string): string[] {
  const f = join(home, "memories", "MEMORY.md");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split(/\n?§\n?/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---- crons ----
export type Cron = { name: string; schedule: string; next: string | null; last: string | null; lastOk: boolean | null; on: boolean };
function crons(home: string): Cron[] {
  const f = join(home, "cron", "jobs.json");
  if (!existsSync(f)) return [];
  try {
    const d = JSON.parse(readFileSync(f, "utf8"));
    const list: any[] = Array.isArray(d) ? d : Array.isArray(d.jobs) ? d.jobs : Object.values(d.jobs ?? d);
    return list
      .filter((j) => j && j.state !== "completed")
      .map((j) => ({
        name: String(j.name ?? j.id ?? "Cron"),
        schedule: String(j.schedule_display ?? j.schedule?.display ?? j.schedule?.expr ?? ""),
        next: j.enabled && j.next_run_at ? String(j.next_run_at) : null,
        last: j.last_run_at ? String(j.last_run_at) : null,
        lastOk: j.last_status ? j.last_status === "ok" : null,
        on: !!j.enabled && j.state !== "paused",
      }))
      .sort((a, b) => Number(b.on) - Number(a.on) || String(a.next ?? "~").localeCompare(String(b.next ?? "~")));
  } catch {
    return [];
  }
}

// ---- skills: every folder with a SKILL.md, two levels deep (skills/<name> or skills/<group>/<name>) ----
function skills(home: string): string[] {
  const root = join(home, "skills");
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const n of readdirSync(dir)) {
      if (n.startsWith(".")) continue;
      const p = join(dir, n);
      try {
        if (!statSync(p).isDirectory()) continue;
      } catch {
        continue;
      }
      if (existsSync(join(p, "SKILL.md"))) out.push(n);
      else if (depth < 2) walk(p, depth + 1);
    }
  };
  walk(root, 1);
  return [...new Set(out)].sort((a, b) => a.localeCompare(b, "de"));
}

// ---- calendar (Google Calendar through Composio, like the mailboxes) ----
export type Meeting = { id: string; title: string; start: string; end: string | null; allDay: boolean; link: string | null; where: string | null };
/** An event for the calendar page: a Meeting plus what the inspector shows. */
export type CalEvent = Meeting & { cal: string; area: string | null; html: string | null; desc: string | null; organizer: string | null; attendees: { name: string; email: string; status: string; self: boolean }[]; /** A focus block Jeff wrote (server/plan): its marks. */ jeff?: { area: string | null; kind: string | null; ref: string | null } | null };
const calCache = new Map<string, { at: number; list: Meeting[]; error?: string }>();
const rangeCache = new Map<string, { at: number; list: CalEvent[] }>();

function composioBin() {
  const own = config().mail.composioBin?.replace(/^~/, homedir());
  return own ?? process.env.COMPOSIO_BIN ?? [join(homedir(), ".local", "bin", "composio"), join(homedir(), ".composio", "composio")].find(existsSync) ?? "composio";
}

/** One Google Calendar API call through Composio's proxy (the connected account; the body goes in on stdin). */
export function composioCall(url: string, method: "GET" | "POST" | "PATCH" | "DELETE", body?: unknown, account?: string): Promise<any> {
  const args = ["proxy", url, "-t", "googlecalendar", "--skip-connection-check", "-X", method, ...(body !== undefined ? ["-H", "content-type: application/json", "-d", "-"] : []), ...(account ? ["--account", account] : [])];
  return new Promise((ok, bad) => {
    const p = execFile(composioBin(), args, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (e, so, se) => {
      if (e && !so) return bad(new Error(String(se || e.message).slice(0, 300)));
      const i = so.search(/[{[]/);
      if (i < 0) return method === "DELETE" ? ok({}) : bad(new Error(String(so || se).slice(0, 300)));
      try {
        const d = JSON.parse(so.slice(i));
        // The proxy wraps the API's answer ({ status, data }) in some versions; take the answer either way.
        const r = d && typeof d === "object" && "data" in d && ("status" in d || "status_code" in d) ? d.data : d;
        if (r?.error) return bad(Object.assign(new Error(String(r.error.message ?? r.error).slice(0, 300)), { code: r.error.code }));
        ok(r ?? {});
      } catch (err) {
        bad(err as Error);
      }
    });
    if (body !== undefined) p.stdin?.end(JSON.stringify(body));
    else p.stdin?.end();
  });
}

/** Listeners for every range fetched from a calendar (server/plan keeps its blocks in step with Google). */
const rangeFns: ((cal: string, from: number, to: number, list: CalEvent[]) => void)[] = [];
export const onCalendarRange = (fn: (cal: string, from: number, to: number, list: CalEvent[]) => void) => void rangeFns.push(fn);
/** A range read elsewhere (the Kalender page, server/calendar): its listeners hear about it too. */
export const emitCalendarRange = (cal: string, from: number, to: number, list: CalEvent[]) => rangeFns.forEach((fn) => fn(cal, from, to, list));
/** Forget what was fetched (a block was written): the next look asks Google again. */
export function forgetCalendar() {
  calCache.clear();
  rangeCache.clear();
}

function fetchCalendar(cal: { id: string; account?: string; area?: string }, from = new Date(), to = new Date(Date.now() + 7 * 864e5), max = 12): Promise<CalEvent[]> {
  const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events`);
  u.searchParams.set("timeMin", from.toISOString());
  u.searchParams.set("timeMax", to.toISOString());
  u.searchParams.set("singleEvents", "true");
  u.searchParams.set("orderBy", "startTime");
  u.searchParams.set("maxResults", String(max));
  const args = ["proxy", u.toString(), "-t", "googlecalendar", "--skip-connection-check", "-X", "GET", ...(cal.account ? ["--account", cal.account] : [])];
  return new Promise((ok, bad) => {
    const p = execFile(composioBin(), args, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (e, so, se) => {
      if (e && !so) return bad(new Error(String(se || e.message).slice(0, 200)));
      try {
        const i = so.search(/[{[]/);
        const d = JSON.parse(so.slice(i));
        if (d?.error) return bad(new Error(String(d.error.message ?? d.error).slice(0, 200)));
        ok(
          ((d.items ?? []) as any[])
            .filter((x) => x.status !== "cancelled" && !(x.attendees ?? []).some((a: any) => a.self && a.responseStatus === "declined"))
            .map((x) => ({
              id: String(x.id),
              title: String(x.summary ?? "Termin"),
              start: String(x.start?.dateTime ?? x.start?.date ?? ""),
              end: x.end?.dateTime ?? x.end?.date ?? null,
              allDay: !x.start?.dateTime,
              link: x.hangoutLink ?? x.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === "video")?.uri ?? null,
              where: x.location ?? null,
              cal: cal.id,
              area: (x.extendedProperties?.private?.jeff === "1" ? x.extendedProperties.private.area : null) ?? cal.area ?? null,
              jeff: x.extendedProperties?.private?.jeff === "1" ? { area: x.extendedProperties.private.area ?? null, kind: x.extendedProperties.private.kind ?? null, ref: x.extendedProperties.private.ref ?? null } : null,
              html: x.htmlLink ?? null,
              desc: x.description ? String(x.description).slice(0, 4000) : null,
              organizer: x.organizer?.displayName ?? x.organizer?.email ?? null,
              attendees: ((x.attendees ?? []) as any[]).filter((a) => !a.resource).slice(0, 40).map((a) => ({ name: String(a.displayName ?? ""), email: String(a.email ?? ""), status: String(a.responseStatus ?? ""), self: !!a.self })),
            })),
        );
      } catch (err) {
        bad(err as Error);
      }
    });
    p.stdin?.end(); // the CLI waits for stdin when it is an open pipe
  });
}

async function meetings(area: string): Promise<{ list: Meeting[]; error?: string } | null> {
  const cals = (config().calendar?.calendars ?? []).filter((c) => !area || c.area === area);
  if (!cals.length) return null;
  const out: Meeting[] = [];
  let error: string | undefined;
  for (const c of cals) {
    const key = `${c.account ?? ""}|${c.id}`;
    let hit = calCache.get(key);
    if (!hit || Date.now() - hit.at > 5 * 60_000) {
      try {
        hit = { at: Date.now(), list: await fetchCalendar(c) };
      } catch (e: any) {
        hit = { at: Date.now() - 4 * 60_000, list: hit?.list ?? [], error: "Kalender nicht erreichbar" }; // retry in a minute
        console.error("[context] calendar:", e?.message ?? e);
      }
      calCache.set(key, hit);
    }
    out.push(...hit.list);
    error ??= hit.error;
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  return { list: out.slice(0, 8), ...(error ? { error } : {}) };
}

/** Every calendar event the server fetched lately (the coming week, the Kalender page's ranges), one per id. */
export function knownEvents(): CalEvent[] {
  const by = new Map<string, CalEvent>();
  for (const h of [...calCache.values(), ...rangeCache.values()]) for (const e of h.list as CalEvent[]) by.set(e.id, e);
  return [...by.values()];
}
/** The coming week of every calendar (cached for 5 minutes, like the side column's Termine). */
export async function weekAhead(): Promise<CalEvent[]> {
  await meetings("").catch(() => null);
  const by = new Map<string, CalEvent>();
  for (const h of calCache.values()) for (const e of h.list as CalEvent[]) by.set(e.id, e);
  return [...by.values()];
}

// ---- subagents of a Hermes session (state.db: sessions with source "subagent" whose parent is it) ----
export type SubAgent = { id: string; goal: string; started: number; ended: number | null; tools: number; messages: number; depth: number };
const dbs = new Map<string, DatabaseSync>();
export function stateDb(profile: string): DatabaseSync | null {
  const home = homeOf(profile);
  if (!home) return null;
  const f = join(home, "state.db");
  if (!existsSync(f)) return null;
  let db = dbs.get(f);
  if (!db) {
    db = new DatabaseSync(f, { readOnly: true });
    dbs.set(f, db);
  }
  return db;
}
const goalOf = (raw: string | null | undefined) => {
  const t = String(raw ?? "");
  const i = t.indexOf("\n\nTASK:\n");
  return (t.startsWith("CONTEXT:") && i >= 0 ? t.slice(i + 8) : t).trim();
};

function subagents(native: string, profile: string): SubAgent[] {
  const db = stateDb(profile);
  if (!db) return [];
  // Children and their children; a compressed parent continues under a new id (also a child, not a subagent).
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id, depth) AS (
         SELECT ?, 0
         UNION SELECT s.id, CASE WHEN s.source = 'subagent' THEN t.depth + 1 ELSE t.depth END
           FROM sessions s JOIN tree t ON s.parent_session_id = t.id WHERE t.depth < 3)
       SELECT s.id, s.started_at, s.ended_at, s.tool_call_count, s.message_count, t.depth,
              (SELECT content FROM messages m WHERE m.session_id = s.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first
         FROM sessions s JOIN tree t ON t.id = s.id
        WHERE s.source = 'subagent' ORDER BY s.started_at LIMIT 60`,
    )
    .all(native) as any[];
  return rows.map((r) => ({
    id: String(r.id),
    goal: goalOf(r.first).split("\n")[0].slice(0, 200) || "Subagent",
    started: Number(r.started_at) * 1000,
    ended: r.ended_at ? Number(r.ended_at) * 1000 : null,
    tools: Number(r.tool_call_count ?? 0),
    messages: Number(r.message_count ?? 0),
    depth: Number(r.depth ?? 1),
  }));
}

export function contextRoutes() {
  route("GET", "/api/context", async (req) => {
    const area = req.query.get("area") ?? "";
    const v = vaultOf(area);
    // A project filter (the Bereich narrowed to one project): its folder's notes and memory.
    const proj = req.query.get("project") ?? "";
    if (proj && v.dir && relOk(proj) && !proj.includes("/") && existsSync(join(VAULTS(), v.dir, proj))) v.dir = join(v.dir, proj);
    const jeff = area ? null : HERMES(); // Jeff's own memory, crons and skills belong to the Jeff page only
    const cal = await meetings(area).catch(() => null);
    const own: MemoryEntry[] | null = jeff ? memory(jeff).map((t) => ({ title: t })) : null;
    return {
      vault: v.dir,
      vaultWant: v.want,
      offen: area ? null : offen(),
      notes: v.dir ? notes(v.dir) : null,
      memory: area ? (v.dir ? vaultMemory(v.dir) : null) : own,
      crons: jeff ? crons(jeff) : null,
      skills: jeff ? skills(jeff) : null,
      meetings: cal?.list ?? null,
      meetingsError: cal?.error ?? null,
    };
  });
  route("GET", "/api/calendar", async (req) => {
    const from = new Date(req.query.get("from") ?? Date.now());
    const to = new Date(req.query.get("to") ?? Date.now() + 7 * 864e5);
    return calendarRange(from, to);
  });
  route("GET", "/api/vault/note", (req) => readNote(req.query.get("path") ?? ""));
  route("GET", "/api/sessions/:id/agents", (req) => {
    const s = sessionList().find((x) => x.id === req.params.id);
    if (!s) throw new HttpError(404, "unknown session");
    if (s.harness !== "hermes") return { agents: [] };
    try {
      return { agents: subagents(s.native, s.profile ?? DEFAULT_PROFILE) };
    } catch (e: any) {
      console.error("[context] subagents:", e?.message ?? e);
      return { agents: [] };
    }
  });
}

/** Events of all configured calendars between from and to (at most 62 days), cached for a minute. The page's
 *  calendar and the agent tool jeff_calendar both read through here. */
export async function calendarRange(from: Date, to: Date) {
  if (isNaN(+from) || isNaN(+to) || +to <= +from || +to - +from > 62 * 864e5) throw new HttpError(400, "bad range");
  const cals = config().calendar?.calendars ?? [];
  const events: CalEvent[] = [];
  const errors: string[] = [];
  for (const c of cals) {
    const key = `${c.account ?? ""}|${c.id}|${+from}|${+to}`;
    const hit = rangeCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) {
      events.push(...hit.list);
      continue;
    }
    try {
      const list = await fetchCalendar(c, from, to, 250);
      rangeCache.set(key, { at: Date.now(), list });
      for (const fn of rangeFns) fn(c.id, +from, +to, list);
      events.push(...list);
    } catch (e: any) {
      console.error("[context] calendar range:", e?.message ?? e);
      errors.push(c.id);
    }
  }
  if (rangeCache.size > 40) rangeCache.clear();
  events.sort((a, b) => a.start.localeCompare(b.start));
  return { calendars: cals.map((c) => ({ id: c.id, area: c.area ?? null })), events, error: errors.length ? "Kalender nicht erreichbar" : null };
}
