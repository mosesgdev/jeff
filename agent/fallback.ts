// Rate-limit fallback (Alex, 18 Dec): a T3 thread Jeff started fails on the Claude rate limit of the account
// team-immo → the agent on the MacBook switches T3's provider wrapper to the account team-make and resumes the
// thread once. The parent session then only hears "auf team-make umgestellt", not "hängt fest".
//
// The switch is the file ~/.t3-immo-fallback: the wrapper ~/.local/bin/claude-t3-team-immo (T3's provider
// instance claude-team-immo) runs `claude-as "$(cat file)"` when it exists, else team-immo. Its age (mtime) is
// the switch's time stamp, so a switch Hermes set by hand expires the same way: after 5 h the file goes and
// new runs are on team-immo again (checked on every list change, start and poll; no cron).
//
// Never more than one automatic resume per thread (kept in ~/.config/t3-agent/fallback.json, so a restart of
// the agent does not resume again). A thread whose failed run already started on team-make is reported as
// stuck, honestly. Only team-make is ever written: never max20.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { splitId, type SessionAdapter, type SessionSummary } from "./types.ts";

export const FALLBACK_ACCOUNT = "team-make";
export const FALLBACK_MAX_AGE = 5 * 3600_000;
/** A failure older than this (seen first after an agent restart) is not resumed any more. */
export const FRESH_FAILURE = 15 * 60_000;
/** How long a thread's automatic resume is remembered (the loop guard). */
const KEEP = 14 * 86_400_000;

export const RESUME_TEXT =
  "Das Claude-Konto team-immo war am Rate-Limit; Jeff hat diese Session auf das Konto team-make umgestellt. " +
  "Mach bitte dort weiter, wo du warst. Prüf zuerst mit git status (und git log -3), was schon getan ist.";

/** The failure of a thread as the agent's adapter reports it (agent/types.ts SessionSummary.failure). */
export interface Failure {
  error?: string;
  cls?: string;
  code?: string;
  /** T3's run that failed, and when it started and ended. */
  run?: string;
  runStartedAt?: number;
  at: number;
  /** T3's provider instance the thread runs on. */
  provider?: string;
}

export function isRateLimit(f: Pick<Failure, "error" | "cls" | "code"> | null | undefined): boolean {
  if (!f) return false;
  return f.cls === "usage_limit" || /(^|_)429$/.test(f.code ?? "") || /rate.?limit/i.test(f.error ?? "");
}

export type Decision = { act: "switch" | "resume"; why: string } | { act: "none"; why: string };

type State = { retried: Record<string, number>; started: Record<string, number> };

export interface FallbackOptions {
  /** ~/.t3-immo-fallback */
  flag: string;
  /** ~/.config/t3-agent/fallback.json */
  state: string;
  /** The provider instance the switch applies to. */
  provider?: string;
  maxAge?: number;
  now?: () => number;
  log?: (...a: unknown[]) => void;
}

export class Fallback {
  private o: Required<FallbackOptions>;
  private s: State;

  constructor(o: FallbackOptions) {
    this.o = { provider: "claude-team-immo", maxAge: FALLBACK_MAX_AGE, now: Date.now, log: () => {}, ...o };
    this.s = this.load();
  }

  private load(): State {
    try {
      const v = JSON.parse(readFileSync(this.o.state, "utf8"));
      return { retried: v.retried ?? {}, started: v.started ?? {} };
    } catch {
      return { retried: {}, started: {} };
    }
  }

  private save() {
    const cut = this.o.now() - KEEP;
    for (const m of [this.s.retried, this.s.started]) for (const [k, at] of Object.entries(m)) if (at < cut) delete m[k];
    mkdirSync(dirname(this.o.state), { recursive: true });
    writeFileSync(this.o.state, JSON.stringify(this.s, null, 1), { mode: 0o600 });
  }

  /** The switch as it is now: which account and since when (the file's mtime), or null (team-immo). */
  active(): { account: string; since: number } | null {
    if (!existsSync(this.o.flag)) return null;
    try {
      return { account: readFileSync(this.o.flag, "utf8").trim(), since: statSync(this.o.flag).mtimeMs };
    } catch {
      return null;
    }
  }

  /** Removes a switch older than 5 h (back to team-immo). True when it removed one. */
  expire(): boolean {
    const a = this.active();
    if (!a || this.o.now() - a.since < this.o.maxAge) return false;
    rmSync(this.o.flag, { force: true });
    this.o.log("fallback", `zurück auf team-immo (Schalter ${a.account || "leer"} seit ${new Date(a.since).toISOString()} abgelaufen)`);
    return true;
  }

  /** A thread Jeff started: only those are resumed automatically. */
  markStarted(native: string) {
    this.s.started[native] = this.o.now();
    this.save();
  }

  isJeffs(native: string) {
    return native in this.s.started;
  }

  /** What to do with a thread that failed: switch to team-make and resume it, resume it (already switched,
   *  but its run started before the switch), or nothing (not ours, not a rate limit, old, resumed once already,
   *  or its run already ran on team-make). Expires an old switch first. */
  decide(native: string, f: Failure | null | undefined): Decision {
    this.expire();
    if (!f || !isRateLimit(f)) return { act: "none", why: "kein Rate-Limit" };
    if (!this.isJeffs(native)) return { act: "none", why: "nicht von Jeff gestartet" };
    if (f.provider && f.provider !== this.o.provider) return { act: "none", why: `Provider ${f.provider}` };
    if (this.o.now() - f.at > FRESH_FAILURE) return { act: "none", why: "alter Fehler" };
    if (native in this.s.retried) return { act: "none", why: "schon einmal automatisch fortgesetzt" };
    const a = this.active();
    if (!a) return { act: "switch", why: "team-immo am Limit" };
    if (a.account !== FALLBACK_ACCOUNT) return { act: "none", why: `Schalter steht auf ${a.account || "leer"}` };
    // Its run started after the switch: it ran on team-make, which is at the limit too.
    if (f.runStartedAt && f.runStartedAt >= a.since) return { act: "none", why: "team-make ebenfalls am Limit" };
    return { act: "resume", why: "Schalter steht schon auf team-make" };
  }

  /** Sets the switch to team-make (its mtime is the time stamp). */
  switchOn() {
    writeFileSync(this.o.flag, `${FALLBACK_ACCOUNT}\n`, { mode: 0o644 });
  }

  /** Records the one automatic resume of a thread (before it is sent, so nothing can send it twice). */
  markRetried(native: string) {
    this.s.retried[native] = this.o.now();
    this.save();
  }
}

/** The adapter as the agent serves it: every list change is checked for a rate-limit failure first, and a
 *  thread that was moved carries `fallback` (the short note for its parent) while that is still its news:
 *  until it fails again in a later run. */
export function withFallback(t3: SessionAdapter, fb: Fallback, log: (...a: unknown[]) => void = () => {}) {
  const moved = new Map<string, { run?: string; at: number; text: string }>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((f) => f());
  const busy = new Set<string>();
  const noted = new Set<string>();

  async function handle(s: SessionSummary) {
    const native = splitId(s.id)[1];
    if (s.state !== "failed" || busy.has(native)) return;
    const d = fb.decide(native, s.failure);
    if (d.act === "none") {
      // Logged once per failed run; not for the run it just handled itself.
      const key = `${native}|${s.failure?.run ?? ""}`;
      if (isRateLimit(s.failure) && fb.isJeffs(native) && moved.get(native)?.run !== s.failure?.run && !noted.has(key)) {
        noted.add(key);
        log("fallback", "kein automatischer Neustart", native, `„${s.title}“`, d.why);
      }
      return;
    }
    busy.add(native);
    try {
      fb.markRetried(native);
      if (d.act === "switch") fb.switchOn();
      const text = d.act === "switch" ? "Rate-Limit auf team-immo: auf team-make umgestellt und fortgesetzt." : "Rate-Limit auf team-immo: läuft jetzt auf team-make weiter (Schalter stand schon).";
      log("fallback", d.act === "switch" ? "team-immo → team-make" : "fortsetzen auf team-make", native, `„${s.title}“`, d.why);
      moved.set(native, { run: s.failure?.run, at: Date.now(), text });
      changed();
      await t3.send(native, RESUME_TEXT).catch((e: Error) => {
        log("fallback", "fortsetzen fehlgeschlagen", native, e.message);
        moved.set(native, { run: s.failure?.run, at: Date.now(), text: `Rate-Limit auf team-immo: auf team-make umgestellt, aber das automatische Fortsetzen ging nicht (${e.message.slice(0, 120)}). Bitte mit jeff_session_send fortsetzen.` });
        changed();
      });
    } finally {
      busy.delete(native);
    }
  }

  async function check() {
    fb.expire();
    for (const s of await t3.list().catch(() => [])) await handle(s);
    for (const [k, v] of moved) if (Date.now() - v.at > FALLBACK_MAX_AGE + 3600_000) moved.delete(k);
  }

  const decorate = (s: SessionSummary): SessionSummary => {
    const m = moved.get(splitId(s.id)[1]);
    return m?.text && (s.state !== "failed" || s.failure?.run === m.run) ? { ...s, fallback: { at: m.at, text: m.text } } : s;
  };

  const adapter: SessionAdapter = {
    ...t3,
    list: async () => (await t3.list()).map(decorate),
    watch(onChange) {
      listeners.add(onChange);
      const off = t3.watch(onChange);
      return () => (listeners.delete(onChange), off());
    },
  };
  // Registered first: the check sees a failure before any client re-reads the list.
  t3.watch(() => void check());
  return { adapter, check };
}
