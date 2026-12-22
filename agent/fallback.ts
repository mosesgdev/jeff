// Rate-limit fallback (Alex, 18 + 21 Dec): a T3 thread Jeff started fails on the Claude rate limit of the account
// team-immo → the agent on the MacBook switches T3's provider wrapper to the account team-make and resumes the
// thread with one new turn, so a new Claude process starts on team-make. The session shows one line
// "Rate-Limit team-immo → auf team-make weiter"; the parent session hears that instead of "hängt fest".
//
// The switch is the file ~/.t3-immo-fallback: the wrapper ~/.local/bin/claude-t3-team-immo (T3's provider
// instance claude-team-immo) runs `claude-as "$(cat file)"` when it exists, else team-immo. Its mtime is the
// switch's time stamp (the "limit event"). Back to team-immo: once the reset time from the limit message has
// passed, or, without one (or for a switch set by hand), when an hourly probe on team-immo answers again
// (`claude-as team-immo -p 'antworte nur: ok' --model haiku`). Checked on every list change, start and poll.
//
// At most one automatic resume per thread and limit event (kept in ~/.config/t3-agent/fallback.json, so a
// restart of the agent does not resume again). A thread whose failed run already ran on team-make stays
// failed with "beide Konten am Limit, Reset <Zeit>". Only team-make is ever written: never max20. Worker VMs
// are not touched (they have their own accounts and wait for the reset).
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Procs } from "./claudeproc.ts";
import { splitId, type SessionAdapter, type SessionEvent, type SessionItem, type SessionSummary } from "./types.ts";

export const FALLBACK_ACCOUNT = "team-make";
export const HOME_ACCOUNT = "team-immo";
/** How often team-immo is probed while the switch is on and no reset time is known. */
export const PROBE_EVERY = 3600_000;
/** A switch is never kept longer than this without a successful probe or reset (a weekly limit may be long). */
export const FALLBACK_MAX_AGE = 7 * 86_400_000;
/** A failure older than this (seen first after an agent restart) is not resumed any more. */
export const FRESH_FAILURE = 15 * 60_000;
/** How long a thread's resume and its session line are remembered. */
const KEEP = 14 * 86_400_000;

export const MOVED_TEXT = "Rate-Limit team-immo → auf team-make weiter";

export const RESUME_TEXT =
  "Weiter, Konto gewechselt: team-immo war am Claude-Rate-Limit, Jeff hat diese Session auf das Konto team-make umgestellt. " +
  "Mach dort weiter, wo du warst. Prüf zuerst git status, git log -5 und den PR-Stand (gh pr view / gh pr list), " +
  "was schon getan ist, und mach nichts doppelt (kein zweiter Commit, Push, PR oder Deploy für dasselbe).";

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
  return f.cls === "usage_limit" || /(^|_)429$/.test(f.code ?? "") || /rate.?limit|usage.?limit|hit your .{0,20}limit|\d+-hour limit|weekly limit/i.test(f.error ?? "");
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The reset time a Claude limit message names, as epoch ms, or null. Knows "…limit reached|1766336400" (epoch
 *  seconds), "resets 3pm", "resets at 5:30 PM", "resets 15:00", "resets Dec 22, 3pm" (the time zone in brackets is
 *  taken as the MacBook's own) and "try again in 2 hours / 45 minutes". A time of day without a date is the next one. */
export function parseReset(text: string | undefined, now = Date.now()): number | null {
  if (!text) return null;
  const epoch = text.match(/\|\s*(\d{10})(?:\d{3})?\b/);
  if (epoch) return Number(epoch[1]) * 1000;
  const rel = text.match(/in\s+(\d+)\s*(h|hours?|stunden?|m|min|minutes?|minuten?)\b/i);
  const at = text.match(/resets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (at) {
    let h = Number(at[3]);
    const m = Number(at[4] ?? 0);
    const ap = at[5]?.toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || m > 59) return null;
    const d = new Date(now);
    const mon = at[1] ? MONTHS.indexOf(at[1].toLowerCase()) : -1;
    if (mon >= 0) {
      d.setMonth(mon, Number(at[2]));
      d.setHours(h, m, 0, 0);
      if (d.getTime() < now - 86_400_000) d.setFullYear(d.getFullYear() + 1);
      return d.getTime();
    }
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  if (rel) return now + Number(rel[1]) * (/^h|^s/i.test(rel[2]) ? 3600_000 : 60_000);
  return null;
}

export const clock = (ms: number | null | undefined, now = Date.now()) => {
  if (!ms) return "unbekannt";
  const d = new Date(ms);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return new Date(now).toDateString() === d.toDateString() ? hm : `${d.getDate()}.${d.getMonth() + 1}. ${hm}`;
};

export type Decision = { act: "switch" | "resume"; why: string } | { act: "none"; why: string; both?: boolean };

type Note = { at: number; text: string; run?: string };
type State = {
  /** native → the switch (event) its one automatic resume belonged to. */
  retried: Record<string, number>;
  /** native → automatic resumes in one limit event (a second only when the first provably did not run on team-make). */
  tries?: Record<string, { event: number; n: number }>;
  started: Record<string, number>;
  /** When team-immo's / team-make's limit resets, from their messages. */
  resetAt?: number | null;
  makeResetAt?: number | null;
  probedAt?: number;
  /** The lines shown in a session (native → notes). */
  notes: Record<string, Note[]>;
};

/** The probe: true = team-immo answers again; a string = still at the limit (its message, for the reset time). */
export type Probe = () => Promise<true | string>;

export interface FallbackOptions {
  /** ~/.t3-immo-fallback */
  flag: string;
  /** ~/.config/t3-agent/fallback.json */
  state: string;
  /** The provider instance the switch applies to. */
  provider?: string;
  probe?: Probe;
  /** A short probe on team-make, before a thread is called "beide Konten am Limit" without a process to prove it. */
  probeMake?: Probe;
  /** The Claude processes behind a thread and their real account (agent/claudeproc.ts). */
  procs?: Procs;
  now?: () => number;
  log?: (...a: unknown[]) => void;
}

export class Fallback {
  private o: Required<FallbackOptions>;
  private s: State;
  private probing = false;

  constructor(o: FallbackOptions) {
    this.o = { provider: "claude-team-immo", probe: async () => "keine Probe", probeMake: async () => "keine Probe", procs: { of: async () => [], kill: () => {} }, now: Date.now, log: () => {}, ...o };
    this.s = this.load();
  }

  private load(): State {
    try {
      const v = JSON.parse(readFileSync(this.o.state, "utf8"));
      return { retried: v.retried ?? {}, started: v.started ?? {}, resetAt: v.resetAt ?? null, makeResetAt: v.makeResetAt ?? null, probedAt: v.probedAt, notes: v.notes ?? {}, tries: v.tries ?? {} };
    } catch {
      return { retried: {}, started: {}, notes: {}, tries: {} };
    }
  }

  private save() {
    const cut = this.o.now() - KEEP;
    for (const m of [this.s.retried, this.s.started]) for (const [k, at] of Object.entries(m)) if (at < cut) delete m[k];
    for (const [k, t] of Object.entries(this.s.tries ?? {})) if (t.event < cut) delete this.s.tries![k];
    for (const [k, ns] of Object.entries(this.s.notes)) {
      const keep = ns.filter((n) => n.at >= cut);
      if (keep.length) this.s.notes[k] = keep;
      else delete this.s.notes[k];
    }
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

  get resetAt() {
    return this.s.resetAt ?? null;
  }

  get makeResetAt() {
    return this.s.makeResetAt ?? null;
  }

  private off(why: string) {
    rmSync(this.o.flag, { force: true });
    this.s.resetAt = null;
    this.s.makeResetAt = null;
    this.s.probedAt = undefined;
    this.save();
    this.o.log("fallback", `zurück auf team-immo (${why})`);
  }

  /** Removes the switch once team-immo's reset time has passed (or after the safety maximum). True when it did. */
  expire(): boolean {
    const a = this.active();
    if (!a) return false;
    const now = this.o.now();
    if (this.s.resetAt && now >= this.s.resetAt && this.s.resetAt > a.since) {
      this.off(`Reset ${clock(this.s.resetAt, now)} erreicht`);
      return true;
    }
    if (now - a.since >= FALLBACK_MAX_AGE) {
      this.off(`Schalter ${a.account || "leer"} seit ${new Date(a.since).toISOString()} abgelaufen`);
      return true;
    }
    return false;
  }

  /** Hourly while the switch is on and no reset time is known (or it is set by hand): asks team-immo once.
   *  It answers → the switch goes. Still limited → its message may name the reset time. True when it switched back. */
  async probe(): Promise<boolean> {
    if (this.expire()) return true;
    const a = this.active();
    const now = this.o.now();
    if (!a || this.probing) return false;
    if (this.s.resetAt && this.s.resetAt > a.since) return false; // the known reset time decides
    if (now - Math.max(a.since, this.s.probedAt ?? 0) < PROBE_EVERY) return false;
    this.probing = true;
    try {
      this.s.probedAt = now;
      const r = await this.o.probe().catch((e: Error) => `Probe fehlgeschlagen: ${e.message}`);
      if (r === true) {
        this.off("Probe auf team-immo ok");
        return true;
      }
      const reset = isRateLimit({ error: r }) ? parseReset(r, now) : null;
      if (reset) this.s.resetAt = reset;
      this.save();
      this.o.log("fallback", "team-immo noch am Limit", reset ? `Reset ${clock(reset, now)}` : r.slice(0, 160));
      return false;
    } finally {
      this.probing = false;
    }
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
   *  but its run started before the switch), or nothing (not ours, not a rate limit, old, resumed once already in
   *  this limit event, or its run already ran on team-make: `both`). Expires a passed switch first. */
  decide(native: string, f: Failure | null | undefined): Decision {
    this.expire();
    if (!f || !isRateLimit(f)) return { act: "none", why: "kein Rate-Limit" };
    if (!this.isJeffs(native)) return { act: "none", why: "nicht von Jeff gestartet" };
    if (f.provider && f.provider !== this.o.provider) return { act: "none", why: `Provider ${f.provider}` };
    if (this.o.now() - f.at > FRESH_FAILURE) return { act: "none", why: "alter Fehler" };
    const a = this.active();
    if (!a) return { act: "switch", why: "team-immo am Limit" };
    if (a.account !== FALLBACK_ACCOUNT) return { act: "none", why: `Schalter steht auf ${a.account || "leer"}` };
    // Its run started after the switch: it ran on team-make, which is at the limit too.
    if (f.runStartedAt && f.runStartedAt >= a.since) return { act: "none", why: "team-make ebenfalls am Limit", both: true };
    if ((this.s.retried[native] ?? -1) >= a.since) return { act: "none", why: "schon einmal automatisch fortgesetzt", both: true };
    return { act: "resume", why: "Schalter steht schon auf team-make" };
  }

  /** Sets the switch to team-make (its mtime is the time stamp) and keeps team-immo's reset time, if named. */
  switchOn(error?: string) {
    writeFileSync(this.o.flag, `${FALLBACK_ACCOUNT}\n`, { mode: 0o644 });
    this.s.resetAt = parseReset(error, this.o.now());
    this.s.makeResetAt = null;
    this.s.probedAt = undefined;
    this.save();
  }

  /** team-make hit its limit as well: its reset time, if named. */
  noteMakeLimit(error?: string) {
    const r = parseReset(error, this.o.now());
    if (r && r !== this.s.makeResetAt) (this.s.makeResetAt = r), this.save();
  }

  /** The earliest time one of the two accounts is free again, as text. */
  resetText() {
    const now = this.o.now();
    const t = [this.s.resetAt, this.s.makeResetAt].filter((x): x is number => !!x && x > now).sort((a, b) => a - b)[0];
    return clock(t, now);
  }

  /** Records the one automatic resume of a thread in this limit event (before it is sent, so nothing sends twice). */
  markRetried(native: string) {
    const event = this.active()?.since ?? this.o.now();
    this.s.retried[native] = Math.max(this.o.now(), event);
    const t = (this.s.tries ??= {})[native];
    this.s.tries[native] = { event, n: t?.event === event ? t.n + 1 : 1 };
    this.save();
  }

  /** How many automatic resumes this thread had in the current limit event. */
  tries(native: string): number {
    const a = this.active();
    if (!a) return 0;
    const t = this.s.tries?.[native];
    if (t?.event === a.since) return t.n;
    return (this.s.retried[native] ?? -1) >= a.since ? 1 : 0;
  }

  get procs() {
    return this.o.procs;
  }

  probeMake() {
    return this.o.probeMake().catch((e: Error) => `Probe fehlgeschlagen: ${e.message}`);
  }

  note(native: string, n: Note) {
    (this.s.notes[native] ??= []).push(n);
    this.save();
  }

  notes(native: string): Note[] {
    return this.s.notes[native] ?? [];
  }
}

/** The probe for real: one tiny question to an account (team-immo, or team-make before "beide am Limit") on haiku,
 *  as the wrapper would run it. Never max20. */
export function claudeProbe(run: (bin: string, args: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<string>, home: string, account: typeof HOME_ACCOUNT | typeof FALLBACK_ACCOUNT = HOME_ACCOUNT): Probe {
  return async () => {
    try {
      const out = await run(`${home}/.local/bin/claude-as`, [account, "-p", "antworte nur: ok", "--model", "haiku"], { timeout: 120_000, env: { CLAUDE_CONFIG_DIR: `${home}/.claude-accounts/${HOME_ACCOUNT}` } });
      return isRateLimit({ error: out }) ? out.trim() : /\bok\b/i.test(out) ? true : out.trim() || "leere Antwort";
    } catch (e) {
      return (e as Error).message;
    }
  };
}

const noteItem = (native: string, n: Note): SessionItem => ({ id: `fallback-${native}-${n.at}`, kind: "notice", level: /beide Konten/.test(n.text) ? "error" : "info", text: n.text, at: n.at });

/** The adapter as the agent serves it: every list change is checked for a rate-limit failure first. A thread that
 *  was moved carries `fallback` (the short note for its parent) while that is still its news, its transcript shows
 *  the line, and a thread where both accounts are at the limit says so as its failure. */
export function withFallback(t3: SessionAdapter, fb: Fallback, log: (...a: unknown[]) => void = () => {}) {
  const moved = new Map<string, { run?: string; at: number; text: string }>();
  /** Failed runs that hit team-make's limit too: native → { run, text }. */
  const both = new Map<string, { run?: string; text: string }>();
  const listeners = new Set<() => void>();
  const followers = new Map<string, Set<(e: SessionEvent) => void>>();
  const changed = () => listeners.forEach((f) => f());
  const busy = new Set<string>();
  const noted = new Set<string>();

  const addNote = (native: string, text: string, run?: string) => {
    const n = { at: Date.now(), text, run };
    fb.note(native, n);
    for (const f of followers.get(native) ?? []) f({ type: "item", item: noteItem(native, n) });
  };

  /** Ends the thread's warm Claude processes that are not on team-make, so T3 starts a fresh one through the
   *  wrapper (team-make) for the next turn. */
  async function freshProcess(native: string) {
    const old = (await fb.procs.of(native).catch(() => [])).filter((p) => p.account !== FALLBACK_ACCOUNT).map((p) => p.pid);
    if (!old.length) return;
    old.forEach((pid) => fb.procs.kill(pid));
    // Until T3 has seen it end (at most 5 s), so the new turn does not go into the dying process.
    for (let i = 0; i < 20; i++) {
      const left = await fb.procs.of(native).catch(() => []);
      if (!left.some((p) => old.includes(p.pid))) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Which account the failed resume really ran on: the thread's process token proves it; without a process, a
   *  short probe on team-make decides whether team-make is at its limit. */
  async function verdict(native: string): Promise<{ both: true; why: string } | { both: false; why: string }> {
    const ps = await fb.procs.of(native).catch(() => []);
    if (ps.some((p) => p.account === FALLBACK_ACCOUNT)) return { both: true, why: "Prozess lief nachweislich auf team-make" };
    if (ps.length) return { both: false, why: `Prozess lief noch auf ${ps.map((p) => p.account ?? "unbekanntem Konto").join(", ")}` };
    const r = await fb.probeMake();
    if (r === true) return { both: false, why: "Probe auf team-make ok" };
    if (isRateLimit({ error: r })) return fb.noteMakeLimit(r), { both: true, why: "Probe: team-make am Limit" };
    return { both: false, why: `Konto unklar (${r.slice(0, 80)})` };
  }

  async function resume(native: string, s: SessionSummary, line: string) {
    fb.markRetried(native);
    await freshProcess(native);
    moved.set(native, { run: s.failure?.run, at: Date.now(), text: MOVED_TEXT });
    addNote(native, line, s.failure?.run);
    changed();
    await t3.send(native, RESUME_TEXT).catch((e: Error) => {
      log("fallback", "fortsetzen fehlgeschlagen", native, e.message);
      const text = `Rate-Limit team-immo: auf team-make umgestellt, aber das automatische Fortsetzen ging nicht (${e.message.slice(0, 120)}). Bitte mit jeff_session_send fortsetzen.`;
      moved.set(native, { run: s.failure?.run, at: Date.now(), text });
      addNote(native, text, s.failure?.run);
      changed();
    });
  }

  async function handle(s: SessionSummary) {
    const native = splitId(s.id)[1];
    if (s.state !== "failed" || busy.has(native)) return;
    const d = fb.decide(native, s.failure);
    const said = [s.failure?.error, s.preview].filter(Boolean).join(" · ");
    const key = `${native}|${s.failure?.run ?? ""}`;
    if (d.act === "none") {
      // Not the run it just handled itself, and each failed run only once.
      if (moved.get(native)?.run === s.failure?.run || noted.has(key)) return;
      if (d.both) {
        noted.add(key);
        busy.add(native);
        try {
          const v = await verdict(native);
          if (v.both) {
            fb.noteMakeLimit(said);
            const text = `beide Konten am Limit, Reset ${fb.resetText()}`;
            both.set(native, { run: s.failure?.run, text });
            addNote(native, text, s.failure?.run);
            log("fallback", "kein automatischer Neustart", native, `„${s.title}“`, d.why, v.why, text);
            changed();
          } else if (fb.tries(native) < 2) {
            // The resume never reached team-make (an old process): once more, in a fresh process.
            log("fallback", "noch einmal auf team-make", native, `„${s.title}“`, v.why);
            await resume(native, s, `${MOVED_TEXT} (alter Prozess auf team-immo beendet)`);
          } else {
            const text = `Rate-Limit: Fortsetzen auf team-make kam nicht an (${v.why}). Bitte mit jeff_session_send fortsetzen.`;
            both.set(native, { run: s.failure?.run, text });
            addNote(native, text, s.failure?.run);
            log("fallback", "kein automatischer Neustart", native, `„${s.title}“`, v.why);
            changed();
          }
        } finally {
          busy.delete(native);
        }
      } else if (isRateLimit(s.failure) && fb.isJeffs(native)) {
        noted.add(key);
        log("fallback", "kein automatischer Neustart", native, `„${s.title}“`, d.why);
      }
      return;
    }
    busy.add(native);
    try {
      if (d.act === "switch") fb.switchOn(said);
      log("fallback", d.act === "switch" ? "team-immo → team-make" : "fortsetzen auf team-make", native, `„${s.title}“`, d.why, fb.resetAt ? `Reset team-immo ${clock(fb.resetAt)}` : "");
      await resume(native, s, MOVED_TEXT);
    } finally {
      busy.delete(native);
    }
  }

  async function check() {
    fb.expire();
    for (const s of await t3.list().catch(() => [])) await handle(s);
    await fb.probe().catch(() => false);
    for (const [k, v] of moved) if (Date.now() - v.at > 2 * 86_400_000) moved.delete(k);
  }

  const decorate = (s: SessionSummary): SessionSummary => {
    const native = splitId(s.id)[1];
    const b = both.get(native);
    if (b && s.state === "failed" && s.failure?.run === b.run) return { ...s, preview: b.text, failure: { at: Date.now(), ...s.failure, error: b.text } };
    const m = moved.get(native);
    return m?.text && (s.state !== "failed" || s.failure?.run === m.run) ? { ...s, fallback: { at: m.at, text: m.text } } : s;
  };

  const withNotes = (native: string, items: SessionItem[]): SessionItem[] => {
    const ns = fb.notes(native).map((n) => noteItem(native, n));
    if (!ns.length) return items;
    const out = items.filter((x) => !ns.some((n) => n.id === x.id));
    for (const n of ns) {
      const i = out.findIndex((x) => x.at > n.at);
      out.splice(i < 0 ? out.length : i, 0, n);
    }
    return out;
  };

  const adapter: SessionAdapter = {
    ...t3,
    list: async () => (await t3.list()).map(decorate),
    watch(onChange) {
      listeners.add(onChange);
      const off = t3.watch(onChange);
      return () => (listeners.delete(onChange), off());
    },
    follow(native, onEvent) {
      const set = followers.get(native) ?? new Set();
      followers.set(native, set);
      set.add(onEvent);
      const off = t3.follow(native, (e) => onEvent(e.type === "snapshot" ? { ...e, session: e.session && decorate(e.session), items: withNotes(native, e.items) } : e.type === "session" ? { ...e, session: decorate(e.session) } : e));
      return () => {
        set.delete(onEvent);
        if (!set.size) followers.delete(native);
        off();
      };
    },
  };
  // Registered first: the check sees a failure before any client re-reads the list.
  t3.watch(() => void check());
  return { adapter, check };
}
