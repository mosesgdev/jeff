// Hermes cron jobs as routines in the Kalender: every profile's jobs.json (read), their runs projected into a range
// (cron.ts), and the switch (hermes cron pause/resume for that profile, read back from jobs.json afterwards).
// Hermes owns the schedule; Jeff only shows it and turns a job on or off on Alex's click.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectRoutine } from "./cron.ts";

export const DEFAULT = "default";
const root = () => process.env.HERMES_ROOT ?? join(homedir(), ".hermes");
export const homeOf = (profile: string) => (profile === DEFAULT ? root() : /^[\w.-]+$/.test(profile) ? join(root(), "profiles", profile) : null);

export type JobState = "ok" | "failing" | "paused" | "done" | "waiting";
export interface RoutineJob {
  key: string; profile: string; id: string; name: string; enabled: boolean; state: JobState;
  schedule: { kind?: string; expr?: string; minutes?: number; run_at?: string }; scheduleDisplay: string;
  nextRun: string | null; lastRun: string | null; lastStatus: string | null; lastError: string | null; failures: number; kind: "agent" | "script";
}
export interface RoutineItem {
  key: string; routineKey: string; profile: string; id: string; name: string; at: number;
  kind: "run" | "next"; status: "ok" | "failed" | "running" | "scheduled" | "paused"; dense: boolean;
}

function profiles(): string[] {
  const out = existsSync(join(root(), "cron", "jobs.json")) ? [DEFAULT] : [];
  try {
    for (const p of readdirSync(join(root(), "profiles"))) if (/^[\w.-]+$/.test(p) && existsSync(join(root(), "profiles", p, "cron", "jobs.json"))) out.push(p);
  } catch {
    /* no profiles */
  }
  return out;
}

function stateOf(j: any): JobState {
  if (j.state === "completed") return "done";
  if (!j.enabled || j.state === "paused") return "paused";
  if (Number(j.failure_streak ?? 0) > 0 || (j.last_status && !["ok", "silent"].includes(String(j.last_status)))) return "failing";
  if (!j.next_run_at) return "waiting";
  return "ok";
}

export function readJobs(profile: string): RoutineJob[] {
  const home = homeOf(profile);
  if (!home) return [];
  const f = join(home, "cron", "jobs.json");
  if (!existsSync(f)) return [];
  const d = JSON.parse(readFileSync(f, "utf8"));
  const list: any[] = Array.isArray(d) ? d : Array.isArray(d.jobs) ? d.jobs : Object.values(d.jobs ?? d);
  return list
    .filter((j) => j && j.id)
    .map((j) => {
      const s = typeof j.schedule === "object" && j.schedule ? j.schedule : {};
      return {
        key: `${profile}/${j.id}`, profile, id: String(j.id), name: String(j.name ?? j.id), enabled: !!j.enabled, state: stateOf(j),
        schedule: { kind: s.kind, expr: s.expr, minutes: s.minutes, run_at: s.run_at }, scheduleDisplay: String(j.schedule_display ?? s.display ?? s.expr ?? ""),
        nextRun: j.next_run_at ?? null, lastRun: j.last_run_at ?? null, lastStatus: j.last_status ?? null, lastError: j.last_error ? String(j.last_error).slice(0, 400) : null,
        failures: Number(j.failure_streak ?? 0), kind: j.script || j.no_agent ? "script" : "agent",
      } satisfies RoutineJob;
    });
}

/** Every profile's jobs (finished ones left out, like Hermes' own list). */
export function allJobs(): RoutineJob[] {
  return profiles().flatMap((p) => {
    try {
      return readJobs(p);
    } catch (e: any) {
      console.error(`[calendar] jobs of ${p}:`, e?.message ?? e);
      return [];
    }
  }).filter((j) => j.state !== "done");
}

/** The last run (jobs.json keeps only that one) and the projected future runs in [from, to). */
export function routineItems(jobs: RoutineJob[], from: number, to: number, now = Date.now()): RoutineItem[] {
  const out: RoutineItem[] = [];
  for (const j of jobs) {
    const last = j.lastRun ? Date.parse(j.lastRun) : NaN;
    if (last >= from && last < to) {
      const bad = j.lastStatus != null && !["ok", "silent"].includes(j.lastStatus);
      out.push({ key: `${j.key}@${last}`, routineKey: j.key, profile: j.profile, id: j.id, name: j.name, at: last, kind: "run", status: bad ? "failed" : "ok", dense: false });
    }
    const job = { state: j.state === "paused" ? "paused" : "scheduled", enabled: j.enabled, schedule: j.schedule, nextRunAt: j.nextRun };
    for (const o of projectRoutine(job, from, to, now)) out.push({ key: `${j.key}@${o.at}`, routineKey: j.key, profile: j.profile, id: j.id, name: j.name, at: o.at, kind: "next", status: o.paused ? "paused" : "scheduled", dense: !!o.dense });
  }
  const seen = new Set<string>();
  return out.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true))).sort((a, b) => a.at - b.at);
}

const hermesBin = () => process.env.HERMES_BIN ?? [join(homedir(), ".local", "bin", "hermes")].find(existsSync) ?? "hermes";

/** Turns a job on or off through Hermes' own CLI (for that profile), then reads it back. Replaceable for tests. */
export let runCron = (profile: string, verb: "pause" | "resume", id: string): Promise<void> =>
  new Promise((ok, bad) => {
    const home = homeOf(profile);
    if (!home || !/^[\w-]+$/.test(id)) return bad(new Error("Unbekannte Routine."));
    execFile(hermesBin(), ["cron", verb, id], { timeout: 30_000, env: { ...process.env, HERMES_HOME: home } }, (e, _so, se) => (e ? bad(new Error(String(se || e.message).trim().split("\n").pop()?.slice(0, 200))) : ok()));
  });
export const setRunCron = (f: typeof runCron) => void (runCron = f);
