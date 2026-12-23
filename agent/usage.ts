// How much of the Claude subscriptions is used. First from what running sessions already say: Claude Code reports the
// account's limits with its answers (`rate_limit_event`), and T3 keeps them in its provider logs. A session's account
// comes from its running process, whose token is compared as a SHA-256 (agent/claudeproc.ts). An event of a process that
// is gone, or from before the process started, is not attributed: the account may have been switched (agent/fallback.ts).
//
// An account no session reported on within FRESH is asked itself (Alex, 23 Dec): the smallest possible message to Haiku
// (one token out), whose response headers carry both windows. The cheaper ways do not work: /api/oauth/usage refuses
// these tokens, count_tokens answers without the headers. Such a message can start a new five-hour window on an unused
// account, so it happens only while someone looks (the launcher's GET /api/usage; nothing here runs on a timer) and at
// most once per account in PROBE_EVERY, failed or not. The token goes to Anthropic only: never logged, never in a
// result, an argument or a request to Jeff's server.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { accountHashes, accountOf, ACCOUNTS } from "./claudeproc.ts";

/** One window: used in percent (0 to 100), reset as epoch ms. */
export interface UsageWindow {
  used: number;
  resetsAt: number | null;
  /** When it was said, if earlier than the reading (the newest answer did not name this window). */
  at?: number;
}
/** What was last said about one account, and when (epoch ms). */
export interface UsageReading {
  at: number;
  session: UsageWindow | null;
  week: UsageWindow | null;
}

/** Two readings of one account: per window the newer one wins, whatever its source. */
export function merge(a: UsageReading | null | undefined, b: UsageReading): UsageReading {
  if (!a) return b;
  const [old, now] = b.at >= a.at ? [a, b] : [b, a];
  const pick = (k: "session" | "week"): UsageWindow | null => {
    const [o, n] = [old[k], now[k]];
    if (!o || (n && (n.at ?? now.at) >= (o.at ?? old.at))) return n;
    return { ...o, at: o.at ?? old.at };
  };
  return { at: now.at, session: pick("session"), week: pick("week") };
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
    if (p) out[p.account] = merge(out[p.account], r);
  }
  return out;
}

/** A number younger than this is current: the account is not asked. */
export const FRESH = 10 * 60_000;
/** An account is asked at most this often, also after an error. */
export const PROBE_EVERY = 10 * 60_000;
const PROBE_TIMEOUT = 10_000;

/** The limits in the headers of an answer from /v1/messages, or null. Shares and epoch seconds, like the events. */
export function parseLimitHeaders(h: Headers, at: number): UsageReading | null {
  // A missing or empty header is missing, never 0.
  const n = (name: string) => {
    const v = h.get(`anthropic-ratelimit-unified-${name}`)?.trim();
    return v ? Number(v) : undefined;
  };
  const win = (k: string) => windowOf({ utilization: n(`${k}-utilization`), resetsAt: n(`${k}-reset`) });
  const session = win("5h");
  const week = win("7d");
  return session || week ? { at, session, week } : null;
}

/** Asks one account. Null when it says nothing usable; `why` goes to the log and never carries an error's text, which
 *  could quote the request's headers. */
async function probe(token: string, o: { fetch: typeof fetch; now: () => number; timeout: number }): Promise<{ reading: UsageReading | null; why: string }> {
  try {
    const r = await o.fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "oauth-2025-04-20", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
      signal: AbortSignal.timeout(o.timeout),
    });
    void r.body?.cancel().catch(() => {});
    // At the limit the answer is a 429, and it carries the numbers too.
    const reading = r.status === 200 || r.status === 429 ? parseLimitHeaders(r.headers, o.now()) : null;
    return { reading, why: `HTTP ${r.status}${reading ? "" : ", keine Werte"}` };
  } catch {
    return { reading: null, why: "keine Antwort" };
  }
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

/** Reads the accounts' usage; keeps the last reading of each, so it survives the end of its session. Calls at the same
 *  time share one read, and with it one question per account. */
export function usageReader(o: {
  home: string;
  run: (bin: string, args: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<string>;
  log?: (...a: unknown[]) => void;
  fetch?: typeof fetch;
  now?: () => number;
  timeout?: number;
}) {
  const now = o.now ?? Date.now;
  const dir = join(o.home, ".t3/userdata/logs/provider");
  const kept: Record<string, UsageReading> = {};
  let running: Promise<Record<string, UsageReading>> | null = null;
  const asked: Record<string, number> = {};

  const fromSessions = async () => {
    const events: (UsageReading & { id: string })[] = [];
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".log")) continue;
      try {
        const file = join(dir, f);
        if (now() - statSync(file).mtimeMs > RECENT) continue;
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
      for (const [a, r] of Object.entries(newest(events, parseAccountProcs(out, accountHashes(o.home))))) kept[a] = merge(kept[a], r);
    }
  };

  /** Both windows known, young enough and not reset since. */
  const current = (r: UsageReading | undefined) =>
    !!r && [r.session, r.week].every((w) => w && now() - (w.at ?? r.at) < FRESH && (w.resetsAt == null || w.resetsAt > now()));

  const ask = async (account: string) => {
    if (current(kept[account]) || now() - (asked[account] ?? -Infinity) < PROBE_EVERY) return;
    let token: string;
    try {
      token = readFileSync(join(o.home, ".config/claude-tokens", account), "utf8").trim();
    } catch {
      return; // no token file for it
    }
    if (!token) return;
    asked[account] = now();
    const { reading, why } = await probe(token, { fetch: o.fetch ?? fetch, now, timeout: o.timeout ?? PROBE_TIMEOUT });
    o.log?.("usage", account, why);
    if (reading) kept[account] = merge(kept[account], reading);
  };

  const read = async () => {
    await fromSessions().catch(() => o.log?.("usage", "Sessions nicht lesbar"));
    await Promise.all(ACCOUNTS.map(ask));
    return kept;
  };
  return () => (running ??= read().finally(() => (running = null)));
}
