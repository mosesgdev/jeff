// How much of the Claude subscriptions is used, read from what running sessions already say. Claude Code reports the
// account's limits with its answers (`rate_limit_event`), and T3 keeps them in its provider logs. So nothing is asked
// for the display: no request, no model call. A session's account comes from its running process, whose token is
// compared as a SHA-256 (agent/claudeproc.ts); the token is never logged, kept or sent. An event of a process that is
// gone, or from before the process started, is not attributed: the account may have been switched (agent/fallback.ts).
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { accountHashes, accountOf } from "./claudeproc.ts";

/** One window: used in percent (0 to 100), reset as epoch ms. */
export interface UsageWindow {
  used: number;
  resetsAt: number | null;
}
/** What one account's newest event said, and when (epoch ms). */
export interface UsageReading {
  at: number;
  session: UsageWindow | null;
  week: UsageWindow | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** `unifiedWindows` counts utilization as a share (0.42), the reset in epoch seconds. */
function windowOf(w: any): UsageWindow | null {
  const u = num(w?.utilization);
  if (u == null) return null;
  const r = num(w?.resetsAt);
  return { used: Math.min(100, u * 100), resetsAt: r ? r * 1000 : null };
}

/** One line of T3's provider log → the limits it carries, or null. */
export function parseLimitLine(line: string): (UsageReading & { id: string }) | null {
  if (!line.includes('"rate_limit_event"')) return null;
  try {
    const p = JSON.parse(line.slice(line.indexOf("{"))).event?.payload;
    if (p?.type !== "rate_limit_event" || typeof p.session_id !== "string") return null;
    const at = Date.parse(line.match(/^\[([^\]]+)\]/)?.[1] ?? "");
    const w = p.rate_limit_info?.unifiedWindows;
    const session = windowOf(w?.five_hour);
    const week = windowOf(w?.seven_day);
    return Number.isFinite(at) && (session || week) ? { id: p.session_id, at, session, week } : null;
  } catch {
    return null; // the tail starts in the middle of a line
  }
}

export interface AccountProc {
  session: string;
  account: string;
  started: number;
}

/** `ps -E -axww -o lstart=,command=` → the Claude processes with a known account, their session and start. */
export function parseAccountProcs(out: string, hashes: Map<string, string>): AccountProc[] {
  const procs: AccountProc[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(claude\s.*)$/);
    const session = m?.[2].match(/--(?:session-id|resume)=([0-9a-f-]{36})/)?.[1];
    const account = m && accountOf(m[2], hashes);
    if (m && session && account) procs.push({ session, account, started: Date.parse(m[1]) });
  }
  return procs;
}

/** The newest reading per account among events a process of that account wrote. */
export function newest(events: (UsageReading & { id: string })[], procs: AccountProc[]): Record<string, UsageReading> {
  const out: Record<string, UsageReading> = {};
  for (const { id, ...r } of events) {
    const p = procs.find((x) => x.session === id && r.at >= x.started);
    if (p && r.at > (out[p.account]?.at ?? 0)) out[p.account] = r;
  }
  return out;
}

const TAIL = 2 * 1024 * 1024;
/** Logs untouched for longer say nothing current. */
const RECENT = 60 * 60_000;

function tail(file: string): string {
  const size = statSync(file).size;
  const buf = Buffer.alloc(Math.min(size, TAIL));
  const fd = openSync(file, "r");
  try {
    readSync(fd, buf, 0, buf.length, size - buf.length);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8");
}

/** Reads the accounts' usage; keeps the last reading of each, so it survives the end of its session. */
export function usageReader(o: { home: string; run: (bin: string, args: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<string> }) {
  const dir = join(o.home, ".t3/userdata/logs/provider");
  const kept: Record<string, UsageReading> = {};
  let running: Promise<Record<string, UsageReading>> | null = null;
  const read = async () => {
    const events: (UsageReading & { id: string })[] = [];
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".log")) continue;
      try {
        const file = join(dir, f);
        if (Date.now() - statSync(file).mtimeMs > RECENT) continue;
        for (const line of tail(file).split("\n")) {
          const e = parseLimitLine(line);
          if (e) events.push(e);
        }
      } catch {
        /* rotated away */
      }
    }
    if (events.length) {
      const out = await o.run("/bin/ps", ["-E", "-axww", "-o", "lstart=,command="], { timeout: 15_000, env: { LC_ALL: "C" } });
      for (const [a, r] of Object.entries(newest(events, parseAccountProcs(out, accountHashes(o.home))))) if (r.at > (kept[a]?.at ?? 0)) kept[a] = r;
    }
    return kept;
  };
  return () => (running ??= read().finally(() => (running = null)));
}
