// Jeff's reply drafts for Eingang cards (PRODUCT.md §7, DESIGN.md "Steuern"): every card Alex should answer
// (a Buzz DM or mention, mail from a real person, a WhatsApp chat) gets one draft from Jeff, made once on the
// server and kept with the source's stand (the newest message). A new message makes it old; the next pass
// makes a new one. Never made while a list is rendered: a background pass (replies.ts) asks for them.
// Jeff writes text only. Nothing here sends anything anywhere.
//
// This file is the pure part (queue, store, which cards need an answer), so it can be tested without Buzz,
// Gmail, WhatsApp or Hermes. Mail keeps using its own store (mail/jeff.ts, table jeff_note).
import { JsonFile } from "../core/state.ts";

export type ReplyState = "ready" | "working" | "failed";
/** What a card carries about its draft (with the text itself in the source's own `draft` field). */
export type Reply = { key: string; state: ReplyState | "none"; error?: string };

export type Job = { key: string; stamp: string; run: () => Promise<void> };

/** One draft per card at a time, in the background, one after the other (Hermes is one gateway). A failure
 *  stays until the stand changes or Alex asks again (force): no loop of retries against a broken gateway. */
export class DraftQueue {
  private readonly onChange: (key: string) => void;
  private readonly queued: Job[] = [];
  private readonly working = new Set<string>();
  private readonly failed = new Map<string, { stamp: string; error: string }>();
  private running = 0;
  private readonly parallel: number;
  private waiters: (() => void)[] = [];

  constructor(o: { onChange: (key: string) => void; parallel?: number }) {
    this.onChange = o.onChange;
    this.parallel = o.parallel ?? 1;
  }

  /** The card's draft state; `has` = a draft for this stand is stored. null = none and none coming. */
  state(key: string, stamp: string, has: boolean): ReplyState | null {
    if (has) return "ready";
    if (this.working.has(key)) return "working";
    if (this.failed.get(key)?.stamp === stamp) return "failed";
    return null;
  }

  error(key: string) {
    return this.failed.get(key)?.error;
  }

  /** Asks for a draft. Returns whether a job was queued. */
  want(job: Job, has: boolean, force = false): boolean {
    if (has || this.working.has(job.key)) return false;
    const f = this.failed.get(job.key);
    if (f && f.stamp === job.stamp && !force) return false;
    this.failed.delete(job.key);
    this.working.add(job.key);
    this.queued.push(job);
    this.onChange(job.key);
    this.pump();
    return true;
  }

  /** Resolves when nothing is queued or running (tests, shutdown). */
  idle(): Promise<void> {
    if (!this.running && !this.queued.length) return Promise.resolve();
    return new Promise((ok) => this.waiters.push(ok));
  }

  private pump() {
    while (this.running < this.parallel && this.queued.length) {
      const job = this.queued.shift()!;
      this.running++;
      void job
        .run()
        .catch((e: any) => this.failed.set(job.key, { stamp: job.stamp, error: String(e?.message ?? e).slice(0, 200) }))
        .finally(() => {
          this.running--;
          this.working.delete(job.key);
          this.onChange(job.key);
          this.pump();
          if (!this.running && !this.queued.length) this.waiters.splice(0).forEach((f) => f());
        });
    }
  }
}

export type Stored = { text: string; stamp: string; at: string; ms?: number; model?: string; chat?: string };

/** Drafts for chat cards (Buzz, WhatsApp) in data/<name>, by card key. Mail drafts live in mail/jeff.ts. */
export class ChatDrafts {
  readonly name: string;
  private readonly file: JsonFile<{ items: Record<string, Stored> }>;

  constructor(name = "eingang-drafts.json") {
    this.name = name;
    this.file = new JsonFile(name, { items: {} });
  }

  /** The draft for this stand, or null when there is none or it is old. */
  fresh(key: string, stamp: string): string | null {
    const s = this.file.value.items[key];
    return s && s.stamp === stamp && s.text ? s.text : null;
  }

  get(key: string): Stored | undefined {
    return this.file.value.items[key];
  }

  put(key: string, stamp: string, text: string, extra: Partial<Stored> = {}) {
    const t = cleanDraft(text);
    if (!t) throw new Error(`Jeff hat keinen Entwurf geschrieben`);
    this.file.update((v) => {
      v.items[key] = { ...extra, text: t, stamp, at: new Date().toISOString() };
      // Cards that went away a month ago take their drafts with them.
      const cut = Date.now() - 30 * 86_400_000;
      for (const [k, x] of Object.entries(v.items)) if (Date.parse(x.at) < cut) delete v.items[k];
    });
  }

  flush() {
    this.file.flush();
  }
}

/** A draft as it goes into the card: no code fence, no display directives ("::view{…}"), no quotes around it. */
export function cleanDraft(s: string) {
  return s
    .replace(/^```[a-z]*\n?|\n?```$/g, "")
    .replace(/^\s*::[a-z][\w-]*\{[^\n]*\}\s*$/gim, "")
    .replace(/^<entwurf>\s*|\s*<\/entwurf>$/gi, "")
    .trim()
    .replace(/^„([\s\S]*)“$/, "$1")
    .trim();
}

/* ---------- which cards need an answer ---------- */

type BuzzMsgLike = { mine?: boolean; bot?: boolean; jeff?: boolean };
/** A Buzz DM or an @-mention whose newest message is someone else's. A bot's message needs no answer, except
 *  Jeff's own (his account is marked as a bot, but his questions wait for Alex). A followed thread only keeps
 *  Alex informed, so it gets none. */
export function buzzNeedsReply(e: { kind: string; msgs: BuzzMsgLike[] }): boolean {
  if (e.kind !== "dm" && e.kind !== "mention") return false;
  const last = e.msgs.at(-1);
  if (!last || last.mine) return false;
  return !last.bot || !!last.jeff;
}

// Machine senders and machine subjects that slip past mail/needsYou.ts (which only knows Gmail's own marks):
// sign-in codes, alerts, no-reply and automation addresses, newsletters.
const MACHINE_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|system|notifications?|notify|alerts?|mailer(-daemon)?|bounces?|postmaster|newsletter|news|info-?mail|marketing|automation|makeautomation|robot|bot|support-?noreply)([+._-]|$)/i;
const MACHINE_SUBJECT = /\b(log ?-?in|anmelde|verification|verifizierungs|bestätigungs|sicherheits|security|one-?time|einmal)[- ]?(code|kennwort|passwort)\b|\bis your .{0,30}\bcode\b|\bcode:?\s*\d{4,}|\b(n8n|zapier|make)\s+error\b|^\s*\[?(error|alert|failed|failure)\b/i;

/** Mail from a real person (mail/needsYou.ts already decided it needs Alex) that is not a machine's. */
export function mailNeedsReply(t: { last_addr?: string | null; subject?: string | null }): boolean {
  const local = String(t.last_addr ?? "").split("@")[0];
  if (!local || MACHINE_LOCAL.test(local)) return false;
  return !MACHINE_SUBJECT.test(String(t.subject ?? ""));
}

type WaChatLike = { id: string; group: boolean; muted?: boolean; archived?: boolean; last: { body: string; fromMe: boolean } | null; mention?: { id: string } | null };
/** A WhatsApp direct chat whose newest message is the other side's, or a group message that @-mentions Alex.
 *  Muted and archived chats, broadcasts and status updates get none. */
export function waNeedsReply(c: WaChatLike): boolean {
  if (c.muted || c.archived || /@(broadcast|newsletter)$/.test(c.id)) return false;
  if (c.group) return !!c.mention;
  return !!c.last && !c.last.fromMe;
}
