// What Jeff knows around a conversation, from real sources only:
//   GET /api/context?area=<id>   memory, crons and skills of the Hermes profile behind the Bereich (Jeff's own
//                                profile for the Jeff page), plus the next appointments from Google Calendar.
//   GET /api/sessions/:id/agents the subagents a Hermes session spawned (Hermes' state.db, read-only).
// Everything here is read-only. A source that is not set up gives an empty list, never a made-up one.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { DEFAULT_PROFILE } from "../hermes/runtime.ts";
import { sessionList } from "../sessions/index.ts";

const HERMES = () => process.env.HERMES_ROOT ?? join(homedir(), ".hermes");
const homeOf = (profile: string) => (profile === DEFAULT_PROFILE ? HERMES() : /^[\w.-]+$/.test(profile) ? join(HERMES(), "profiles", profile) : null);

/** The Hermes profile whose memory and crons belong to a Bereich ("" = the Jeff page: Jeff's own profile). */
function profileFor(area: string): string | null {
  if (!area) return DEFAULT_PROFILE;
  return config().areas.find((a) => a.id === area)?.hermes?.profile ?? null;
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
const calCache = new Map<string, { at: number; list: Meeting[]; error?: string }>();

function composioBin() {
  const own = config().mail.composioBin?.replace(/^~/, homedir());
  return own ?? process.env.COMPOSIO_BIN ?? [join(homedir(), ".local", "bin", "composio"), join(homedir(), ".composio", "composio")].find(existsSync) ?? "composio";
}

function fetchCalendar(cal: { id: string; account?: string }): Promise<Meeting[]> {
  const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events`);
  u.searchParams.set("timeMin", new Date().toISOString());
  u.searchParams.set("timeMax", new Date(Date.now() + 7 * 864e5).toISOString());
  u.searchParams.set("singleEvents", "true");
  u.searchParams.set("orderBy", "startTime");
  u.searchParams.set("maxResults", "12");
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

// ---- subagents of a Hermes session (state.db: sessions with source "subagent" whose parent is it) ----
export type SubAgent = { id: string; goal: string; started: number; ended: number | null; tools: number; messages: number; depth: number };
const dbs = new Map<string, DatabaseSync>();
function stateDb(profile: string): DatabaseSync | null {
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
    const profile = profileFor(area);
    const home = profile ? homeOf(profile) : null;
    const cal = await meetings(area).catch(() => null);
    return {
      profile,
      memory: home ? memory(home) : null,
      crons: home ? crons(home) : null,
      skills: home ? skills(home) : null,
      meetings: cal?.list ?? null,
      meetingsError: cal?.error ?? null,
    };
  });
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
