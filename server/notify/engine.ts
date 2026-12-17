// Dedupe and throttle for notifications (pure: time and delivery are passed in, so tests drive them).
//
// - Dedupe: an event id is told once (ids are remembered for a week, across restarts).
// - Gather: an event waits GATHER_MS, so a burst (three sessions asking at once) becomes one notice.
// - Throttle: at most one notice per THROTTLE_MS; what comes in between is collected and told as one summary
//   ("3 Sessions brauchen dich") when the window ends, never as a flood.
// - Right before delivery an event is checked again: a session that moved on meanwhile (Alex answered on the
//   other device) or that Alex has open in front is dropped.
import { summarize, type Notice, type NotifyEvent } from "./rules.ts";

export const GATHER_MS = 2_500;
export const THROTTLE_MS = 30_000;
const KEEP_MS = 7 * 86_400_000;

export type NotifierOpts = {
  deliver: (n: Notice, evs: NotifyEvent[]) => void;
  now?: () => number;
  /** Alex has this event's session open in front on some device: no notification. */
  isOpen?: (ev: NotifyEvent) => boolean;
  /** Whether the event may notify now (quiet hours). A held-back event is not told later. */
  allow?: (ev: NotifyEvent) => boolean;
  /** The event still describes the current state (checked right before delivery). */
  stillValid?: (ev: NotifyEvent) => boolean;
  /** Ids already told (id → time), e.g. from data/notify.json. Mutated in place. */
  sent?: Record<string, number>;
  onSent?: (sent: Record<string, number>) => void;
  gatherMs?: number;
  throttleMs?: number;
  agent?: string;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

export class Notifier {
  readonly sent: Record<string, number>;
  private pending: NotifyEvent[] = [];
  private timer: unknown = null;
  private lastSent = 0;
  private o: Required<Pick<NotifierOpts, "now" | "gatherMs" | "throttleMs" | "setTimer" | "clearTimer">> & NotifierOpts;

  constructor(o: NotifierOpts) {
    this.o = {
      now: Date.now,
      gatherMs: GATHER_MS,
      throttleMs: THROTTLE_MS,
      setTimer: (fn, ms) => {
        const t = setTimeout(fn, ms);
        t.unref?.();
        return t;
      },
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      ...o,
    };
    this.sent = o.sent ?? {};
  }

  /** Offers an event. `dup` = told before (or already waiting), `queued` = will be told (maybe in a summary). */
  offer(ev: NotifyEvent): "dup" | "queued" {
    if (this.sent[ev.id] || this.pending.some((p) => p.id === ev.id)) return "dup";
    // A newer event of the same session replaces the waiting older one (asked, then answered: tell the answer).
    if (ev.target.session) this.pending = this.pending.filter((p) => p.target.session !== ev.target.session);
    this.pending.push(ev);
    this.schedule();
    return "queued";
  }

  /** Remembers ids as told without telling them (the first look after a start: what is already there is old). */
  remember(ids: string[]) {
    const now = this.o.now();
    for (const id of ids) this.sent[id] ??= now;
    this.prune();
  }

  private schedule() {
    if (this.timer) return;
    const now = this.o.now();
    const at = Math.max(now + this.o.gatherMs, this.lastSent + this.o.throttleMs);
    this.timer = this.o.setTimer(() => this.flush(), at - now);
  }

  /** Tells what is waiting (as one notice). Called by the timer; tests call it directly. */
  flush() {
    if (this.timer) this.o.clearTimer(this.timer);
    this.timer = null;
    const now = this.o.now();
    const evs = this.pending.filter((e) => (this.o.stillValid?.(e) ?? true) && !(this.o.isOpen?.(e) ?? false) && (this.o.allow?.(e) ?? true));
    // Every waiting id counts as handled, told or not: a dropped one must not come back later.
    for (const e of this.pending) this.sent[e.id] = now;
    this.pending = [];
    this.prune();
    this.o.onSent?.(this.sent);
    const n = summarize(evs, this.o.agent);
    if (!n) return null;
    this.lastSent = now;
    this.o.deliver(n, evs);
    return n;
  }

  private prune() {
    const old = this.o.now() - KEEP_MS;
    for (const [id, t] of Object.entries(this.sent)) if (t < old) delete this.sent[id];
  }
}
