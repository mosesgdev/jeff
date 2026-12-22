// What Jeff knows about one Buzz community, in Jeff's terms: channels (Bereiche), messages, threads
// (sessions) and people. Pure state: it is fed Nostr events and answers questions; it never talks
// to the relay. That keeps it testable with plain events.
//
// Wire format (Buzz relay, NIP-29 style): a message is kind 9 with an `h` channel tag; replies carry
// NIP-10 `e` tags marked "root" / "reply". Side events: 7 reaction, 5 deletion (own), 9005 relay
// deletion, 40003 edit (own). Channel metadata 39000 (signed by the relay), members 39002, profiles 0.
import type { Event } from "nostr-tools/pure";
import { forwardQuote, readForward, type ForwardSnapshot } from "./forward.ts";
import { pinnedIds } from "./pins.ts";

export type Channel = { id: string; name: string; dm: boolean; priv: boolean; members: string[]; /** the topic (NIP-29 "about") */ about?: string; /** read only, off the sidebar (Buzz 39000 ["archived","true"]) */ archived?: boolean; /** owners and admins (39001) */ roles?: Record<string, "owner" | "admin" | "member"> };
/** A forwarded copy (Buzz "buzz:forward"): who wrote the original, where and when, and its text. */
export type Forwarded = { id: string; ch: string; author: string; name: string; at: number; text: string; workflow?: boolean };
/** An attachment's imeta tag (NIP-92): its address and what the sender said about it (size in pixels, type, bytes). */
export type FileMeta = { url: string; dim?: string; m?: string; size?: number; name?: string; blurhash?: string };
/** A diff message (kind 40008): what the tags say about it; the content stays a raw patch. */
export type DiffMeta = { file?: string; repo?: string; commit?: string; description?: string; truncated?: boolean };
export type Msg = {
  id: string; ch: string; pubkey: string; at: number; text: string; root: string | null; mentions: string[]; /** named without notifying (Buzz "@.", ["mention", pk]) */ refs?: string[]; edited?: number; deleted?: boolean; forward?: Forwarded; files?: FileMeta[];
  /** 40002 (an agent's envelope) or 40008 (a diff); plain 9 leaves it out */ kind?: 40002 | 40008;
  /** Buzz's signed audience tag: "agents" is quiet coordination, "details" fuller material read as a brief */ audience?: "agents" | "details";
  diff?: DiffMeta;
  /** a thread reply also shown in the channel (Buzz "Also send to channel", tag broadcast=1) */ broadcast?: true;
  /** NIP-30 custom emoji the message names: :code: → picture */ emoji?: Record<string, string>;
  /** The signer marked this top-level message as only its thread's title (Buzz thread-title.ts); "edit": an edit did */ title?: "original" | "edit";
};
/** Buzz threadTitleClaim / the edit's decision: one well-formed ["thread-title", "1" | "0"] tag, else none. */
const titleTag = (ev: Pick<Event, "tags">) => {
  const ts = ev.tags.filter((t) => t[0] === "thread-title");
  return ts.length === 1 && ts[0].length === 2 && (ts[0][1] === "1" || ts[0][1] === "0") ? ts[0][1] : undefined;
};
/** An agent envelope's text: the JSON body's "content" when it has one (Buzz fold.ts), else the raw content. */
export function envelopeText(content: string): string {
  try {
    const b = JSON.parse(content);
    if (b && typeof b === "object" && !Array.isArray(b) && typeof b.content === "string") return b.content;
  } catch {}
  return content;
}
const EMOJI_CODE = /^[a-z0-9_-]{1,64}$/;
/** NIP-30 emoji tags: ["emoji", code, https url]. */
export function emojiTags(ev: Pick<Event, "tags">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of ev.tags) if (t[0] === "emoji" && EMOJI_CODE.test((t[1] ?? "").toLowerCase()) && /^https:\/\/\S+$/.test((t[2] ?? "").trim()) && (t[2] ?? "").length <= 2048) out[t[1].toLowerCase()] ??= t[2].trim();
  return out;
}
export type Status = { emoji: string; emojiUrl?: string; text: string; expiresAt?: number; at: number };
export type Person = { name: string; picture?: string; bot: boolean; status?: Status; tz?: string; about?: string; presence?: "online" | "away" };
const validZone = (z: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};
export type ThreadSummary = { root: Msg; replies: number; lastAt: number; lastBy: string; people: string[] };

const KEEP_PER_CHANNEL = 600;
const tag = (ev: Event, k: string) => ev.tags.find((t) => t[0] === k)?.[1];
const HEX64 = /^[0-9a-f]{64}$/;

const forwarded = (s: ForwardSnapshot): Forwarded => ({ id: s.id, ch: s.channelId, author: s.authorId, name: s.authorName, at: s.createdAt, text: s.content, ...(s.workflow ? { workflow: true } : {}) });

/** imeta tags: ["imeta", "url …", "dim 1200x800", "m image/png", "size 1234", …]. Only https addresses. */
export function imeta(ev: Pick<Event, "tags">): FileMeta[] {
  const out: FileMeta[] = [];
  for (const t of ev.tags) {
    if (t[0] !== "imeta") continue;
    const kv = new Map(t.slice(1).map((x) => [x.slice(0, x.indexOf(" ")), x.slice(x.indexOf(" ") + 1)] as const));
    const url = kv.get("url");
    if (!url || !/^https:\/\//.test(url)) continue;
    const dim = kv.get("dim");
    const size = Number(kv.get("size"));
    out.push({ url, ...(dim && /^\d{1,5}x\d{1,5}$/.test(dim) ? { dim } : {}), ...(kv.get("m") ? { m: kv.get("m")!.slice(0, 100) } : {}), ...(Number.isSafeInteger(size) && size > 0 ? { size } : {}), ...(kv.get("filename") ? { name: kv.get("filename")!.slice(0, 200) } : {}) });
  }
  return out.slice(0, 64);
}

export function rootOf(ev: Event): string | null {
  const es = ev.tags.filter((t) => t[0] === "e" && HEX64.test(t[1] ?? ""));
  return es.find((t) => t[3] === "root")?.[1] ?? es.find((t) => t[3] === "reply")?.[1] ?? null;
}

export class BuzzStore {
  channels = new Map<string, Channel>();
  people = new Map<string, Person>();
  private msgs = new Map<string, Msg[]>(); // per channel, oldest first
  private byId = new Map<string, Msg>();
  private reactions = new Map<string, Map<string, Set<string>>>(); // target → emoji → pubkeys
  private reactionIds = new Map<string, [string, string, string, number]>(); // reaction event → target, emoji, author, time
  bots = new Set<string>();
  /** Threads Alex follows in Jeff (roots): a new reply from someone else waits in the Eingang like a mention. */
  follows = new Set<string>();
  /** Explicit thread choices synced with Buzz (kind 30078 "thread-follows", every slot of Alex's, newest wins):
   *  root → follow or unfollow, and when. A choice outranks Jeff's own list and automatic participation. */
  followChoices = new Map<string, { follow: boolean; at: number }>();

  /** Whether Alex explicitly follows a thread: his newest synced choice, else Jeff's own list. */
  followed(root: string): boolean {
    return this.followChoices.get(root)?.follow ?? this.follows.has(root);
  }

  /** Roots Alex explicitly follows (for the Eingang; Activity adds the threads he takes part in). */
  followedRoots(): string[] {
    return [...new Set([...this.follows, ...this.followChoices.keys()])].filter((r) => this.followed(r));
  }
  /** Buzz's read state for Alex, max-merged over all his clients' slots (NIP-RS, kind 30078): keys are a
   *  channel id, "thread:<root>" or "msg:<id>", values the time (s) up to which it counts as read. */
  read: Record<string, number> = {};

  /** Merges read marks; true if anything moved forward. */
  mergeRead(marks: Record<string, unknown>): boolean {
    let changed = false;
    for (const [k, v] of Object.entries(marks)) if (typeof v === "number" && !(this.read[k] >= v)) (this.read[k] = v), (changed = true);
    return changed;
  }

  /** Read in Buzz or in Jeff: the channel's mark, its thread's mark (which covers the root too) or the message's own. */
  isRead(m: Msg): boolean {
    // A channel mark covers its top-level messages, a thread mark the thread (root included).
    const mark = this.unreadMarks["thread:" + (m.root ?? m.id)] ?? (m.root ? undefined : this.unreadMarks[m.ch]);
    if (mark !== undefined && m.at >= mark) return false;
    return m.at <= Math.max(this.read[m.ch] ?? 0, this.read["thread:" + (m.root ?? m.id)] ?? 0, this.read["msg:" + m.id] ?? 0);
  }

  /** Alex's "Als ungelesen markieren" (Buzz keeps message and thread marks on the device, never in the read state):
   *  a channel id or "thread:<root>" → the time from which its messages count as unread again, until he reads
   *  the place once more. Kept by Jeff only. */
  unreadMarks: Record<string, number> = {};
  private quotes?: Map<string, string>;
  /** Relay-signed pin lists (kind 30623), per channel, newest pin first; and the list's time (newest wins). */
  pins = new Map<string, string[]>();
  private pinsAt = new Map<string, number>();

  /** A pin list, if the relay (`self`) signed it and it is newer than the one held. Returns the channel it changed. */
  pinList(ev: Event, self: string | undefined): string | null {
    const got = pinnedIds(ev, self);
    if (!got || (this.pinsAt.get(got.channel) ?? -1) > ev.created_at) return null;
    this.pins.set(got.channel, got.ids);
    this.pinsAt.set(got.channel, ev.created_at);
    return got.channel;
  }

  pinned(m: Msg): boolean {
    return this.pins.get(m.ch)?.includes(m.id) ?? false;
  }

  /** Someone else's messages in a channel that are not read yet. */
  unreadIn(ch: string, me: string): number {
    return (this.msgs.get(ch) ?? []).filter((m) => !m.deleted && m.pubkey !== me && m.audience !== "agents" && !this.isRead(m)).length;
  }

  /** Newest time in a thread (root and replies), for a thread read mark. */
  threadNewest(root: string): number {
    return this.thread(root).reduce((t, m) => Math.max(t, m.at), 0);
  }

  channelMeta(ev: Event) {
    const id = tag(ev, "d");
    if (!id) return;
    const old = this.channels.get(id);
    const about = tag(ev, "about")?.trim();
    const archived = tag(ev, "archived") === "true";
    this.channels.set(id, { id, name: tag(ev, "name") ?? "", dm: ev.tags.some((t) => t[0] === "hidden" || (t[0] === "t" && t[1] === "dm")), priv: ev.tags.some((t) => t[0] === "private"), members: old?.members ?? [], ...(about ? { about } : {}), ...(archived ? { archived } : {}), ...(old?.roles ? { roles: old.roles } : {}) });
  }

  /** Owners and admins (NIP-29 39001, relay-signed). */
  channelRoles(ev: Event) {
    const c = this.channels.get(tag(ev, "d") ?? "");
    if (!c) return;
    c.roles = {};
    for (const t of ev.tags) if (t[0] === "p" && t[1]) c.roles[t[1]] = t[2] === "owner" || t[2] === "admin" ? t[2] : "member";
  }

  /** A channel as a confirmed command left it (channels.ts channelState). */
  channelState(st: { id: string; name: string; about: string; dm: boolean; priv: boolean; archived: boolean; members: string[]; roles: Record<string, "owner" | "admin" | "member"> }) {
    this.channels.set(st.id, { id: st.id, name: st.name, dm: st.dm, priv: st.priv, members: st.members, roles: st.roles, ...(st.about.trim() ? { about: st.about.trim() } : {}), ...(st.archived ? { archived: true } : {}) });
  }

  /** Alex left: the channel stays known (it may be open to rejoin), without him. */
  leave(id: string, me: string) {
    const c = this.channels.get(id);
    if (c) c.members = c.members.filter((p) => p !== me);
  }

  channelMembers(ev: Event) {
    const c = this.channels.get(tag(ev, "d") ?? "");
    if (c) c.members = ev.tags.filter((t) => t[0] === "p").map((t) => t[1]);
    for (const t of ev.tags) if (t[0] === "p" && t[3] === "bot") this.bots.add(t[1]);
  }

  /** A person's status (kind 30315, d "general"), read as Buzz does (features/relay/user-status.ts): text in the
   *  content, emoji in the emoji tag (a :code: one with its picture URL), optional expiration. Newest wins. */
  status(ev: Event): boolean {
    if (ev.kind !== 30315 || tag(ev, "d") !== "general") return false;
    const [, emoji = "", url = ""] = ev.tags.find((t) => t[0] === "emoji") ?? [];
    const text = ev.content.trim();
    if (text.length > 100 || emoji.length > 100 || /[\r\n]/.test(text + emoji)) return false;
    const exp = ev.tags.find((t) => t[0] === "expiration")?.[1];
    const expiresAt = exp === undefined ? undefined : Number(exp);
    if (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt < 0)) return false;
    const old = this.statuses.get(ev.pubkey);
    if (old && old.at >= ev.created_at) return false;
    const e = emoji.trim();
    this.statuses.set(ev.pubkey, { emoji: e, text, at: ev.created_at, ...(/^:[a-z0-9_-]{1,64}:$/i.test(e) && /^https?:\/\/\S/i.test(url.trim()) ? { emojiUrl: url.trim() } : {}), ...(expiresAt === undefined ? {} : { expiresAt }) });
    return true;
  }
  statuses = new Map<string, Status>();

  /** Presence as Buzz reads it (presence.ts): a person's kind 20001, content "online" | "away" | "offline" (or JSON
   *  with status), good for 75 s after it arrived. True when it changed what Jeff shows. */
  presenceOf(ev: Event, at = Date.now()): boolean {
    if (ev.kind !== 20001 || !this.people.has(ev.pubkey)) return false;
    let st: unknown = ev.content;
    if (ev.content.startsWith("{")) {
      try {
        st = JSON.parse(ev.content).status;
      } catch {
        st = undefined;
      }
    }
    const status = st === "online" || st === "away" || st === "offline" ? st : undefined;
    const before = this.presenceView(ev.pubkey, at);
    if (status) this.presence.set(ev.pubkey, { status, until: at + 75_000 });
    else this.presence.delete(ev.pubkey);
    return this.presenceView(ev.pubkey, at) !== before;
  }
  presence = new Map<string, { status: "online" | "away" | "offline"; until: number }>();
  presenceView(pk: string, at = Date.now()) {
    const p = this.presence.get(pk);
    return p && p.until > at && p.status !== "offline" ? p.status : undefined;
  }

  /** The person with a status that is set and not expired. */
  personView(pk: string): Person | undefined {
    const p = this.people.get(pk);
    const st = this.statuses.get(pk);
    const live = st && (st.text || st.emoji) && (st.expiresAt === undefined || st.expiresAt > Date.now() / 1000);
    const presence = this.presenceView(pk);
    return p && (live || presence) ? { ...p, ...(live ? { status: st } : {}), ...(presence ? { presence } : {}) } : p;
  }

  profile(ev: Event) {
    try {
      const j = JSON.parse(ev.content);
      const name = String(j.display_name || j.name || ev.pubkey.slice(0, 8));
      // An agent: relay role "bot", a NIP-OA owner tag, or a profile that says so.
      const bot = this.bots.has(ev.pubkey) || ev.tags.some((t) => t[0] === "auth") || /\b(agent|bot|hermes|assistant)\b/i.test(`${j.about ?? ""} ${name}`);
      // Buzz ProfilePeek: the profile's own time zone (tz, kept only when it is one) and its short about.
      const tz = typeof j.tz === "string" && j.tz.length <= 64 && validZone(j.tz) ? j.tz : undefined;
      const about = typeof j.about === "string" && j.about.trim() ? j.about.trim().slice(0, 500) : undefined;
      this.people.set(ev.pubkey, { name, picture: j.picture || undefined, bot, ...(tz ? { tz } : {}), ...(about ? { about } : {}) });
    } catch {
      /* a broken profile is ignored */
    }
  }

  /** A kind 9 message. Returns it if it is new. */
  /** A message event read, without keeping it (search results from the relay stay out of the channel lists). */
  parse(ev: Event): Msg | null {
    const ch = tag(ev, "h");
    if (!ch) return null;
    const m: Msg = { id: ev.id, ch, pubkey: ev.pubkey, at: ev.created_at, text: ev.kind === 40002 ? envelopeText(ev.content) : ev.content, root: rootOf(ev), mentions: ev.tags.filter((t) => t[0] === "p").map((t) => t[1]) };
    const refs = ev.tags.filter((t) => t[0] === "mention" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]);
    if (refs.length) m.refs = refs;
    if (ev.kind === 40002 || ev.kind === 40008) m.kind = ev.kind;
    const aud = ev.tags.some((t) => t[0] === "audience" && t[1] === "agents") ? "agents" : ev.tags.some((t) => t[0] === "audience" && t[1] === "details") ? "details" : undefined;
    if (aud) m.audience = aud;
    if (ev.kind === 40008) m.diff = { file: tag(ev, "file"), repo: tag(ev, "repo"), commit: tag(ev, "commit"), description: tag(ev, "description"), ...(ev.tags.some((t) => t[0] === "truncated" && t[1] === "true") ? { truncated: true } : {}) };
    if (m.root && ev.tags.some((t) => t[0] === "broadcast" && t[1] === "1")) m.broadcast = true;
    if (ev.kind === 9 && !m.root && titleTag(ev) === "1") m.title = "original";
    const emoji = emojiTags(ev);
    if (Object.keys(emoji).length) m.emoji = emoji;
    const files = imeta(ev);
    if (files.length) m.files = files;
    // A forward shows its note as the text and the original as a card (the quote in the content is for other clients).
    const fwd = readForward(ev);
    if (fwd) (m.text = fwd.note), (m.forward = forwarded(fwd.snapshot));
    return m;
  }

  /** Every message Jeff holds, newest channel lists first (for search on the device). */
  *all(): Generator<Msg> {
    for (const list of this.msgs.values()) yield* list;
  }

  message(ev: Event): Msg | null {
    if (this.byId.has(ev.id)) return null;
    const m = this.parse(ev);
    if (!m) return null;
    const fwd = m.forward && readForward(ev);
    if (fwd) (this.quotes ??= new Map()).set(m.id, forwardQuote(fwd.snapshot));
    const ch = m.ch;
    this.byId.set(m.id, m);
    const list = this.msgs.get(ch) ?? [];
    // Insert in order (live events are almost always the newest; bulk loads arrive newest first).
    let i = list.length;
    while (i > 0 && list[i - 1].at > m.at) i--;
    list.splice(i, 0, m);
    // Trim the oldest only: cutting from the wrong end once hid a channel's newest messages in the predecessor.
    if (list.length > KEEP_PER_CHANNEL) for (const old of list.splice(0, list.length - KEEP_PER_CHANNEL)) this.byId.delete(old.id);
    this.msgs.set(ch, list);
    return m;
  }

  /** The id of `author`'s reaction `emoji` on `target`, if there is one (to take it back). */
  /** Community emoji (NIP-30 sets, kind 30030 d="buzz:custom-emoji", one per member, newest wins): code → picture. */
  private emojiSets = new Map<string, { at: number; list: Record<string, string> }>();
  /** Pictures named by reactions and messages, for codes no set holds (any more). */
  emojiSeen = new Map<string, string>();
  emojiSet(ev: Event) {
    if (ev.kind !== 30030 || tag(ev, "d") !== "buzz:custom-emoji") return false;
    const old = this.emojiSets.get(ev.pubkey);
    if (old && old.at >= ev.created_at) return false;
    this.emojiSets.set(ev.pubkey, { at: ev.created_at, list: emojiTags(ev) });
    return true;
  }
  /** The community's emoji: every member's set (the first to name a code keeps it), then pictures seen elsewhere. */
  emojiDirectory(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const { list } of [...this.emojiSets.values()].sort((a, b) => a.at - b.at)) for (const [k, v] of Object.entries(list)) out[k] ??= v;
    for (const [k, v] of this.emojiSeen) out[k] ??= v;
    return out;
  }

  reactionOf(target: string, emoji: string, author: string): string | undefined {
    for (const [id, [t, e, a]] of this.reactionIds) if (t === target && e === emoji && a === author) return id;
    return undefined;
  }

  /** Reactions, edits, deletions. Returns the message (or reaction target) that changed. */
  side(ev: Event): { changed: Msg | null; reactionTarget: string | null } {
    const target = [...ev.tags].reverse().find((t) => t[0] === "e")?.[1];
    const none = { changed: null, reactionTarget: null };
    if (!target) return none;
    if (ev.kind === 7) {
      const emoji = !ev.content || ev.content === "+" ? "👍" : ev.content;
      // A community emoji reaction (":code:" with its emoji tag): its picture, for the directory.
      const own = /^:([a-z0-9_-]{1,64}):$/i.exec(emoji)?.[1]?.toLowerCase();
      if (own) {
        const url = emojiTags(ev)[own];
        if (url) this.emojiSeen.set(own, url);
      }
      const per = this.reactions.get(target) ?? new Map<string, Set<string>>();
      per.set(emoji, (per.get(emoji) ?? new Set()).add(ev.pubkey));
      this.reactions.set(target, per);
      this.reactionIds.set(ev.id, [target, emoji, ev.pubkey, ev.created_at]);
      return { changed: null, reactionTarget: target };
    }
    if (ev.kind === 5) {
      let changed: Msg | null = null;
      let reactionTarget: string | null = null;
      for (const t of ev.tags.filter((x) => x[0] === "e")) {
        const m = this.byId.get(t[1]);
        if (m && m.pubkey === ev.pubkey) (m.deleted = true), (changed = m);
        const rx = this.reactionIds.get(t[1]);
        if (rx) {
          this.reactionIds.delete(t[1]);
          this.reactions.get(rx[0])?.get(rx[1])?.delete(rx[2]);
          reactionTarget = rx[0];
        }
      }
      return { changed, reactionTarget };
    }
    const m = this.byId.get(target);
    if (!m) return none;
    if (ev.kind === 9005 && !m.deleted) return (m.deleted = true), { changed: m, reactionTarget: null };
    if (ev.kind === 40003 && m.pubkey === ev.pubkey && (m.edited ?? 0) <= ev.created_at) {
      const q = this.quotes?.get(m.id);
      // An edited forward keeps its card: only the note changes.
      const text = m.kind === 40002 ? envelopeText(ev.content) : ev.content;
      m.text = q && text.endsWith(q) ? text.slice(0, -q.length).replace(/\n\n$/, "") : text;
      const emoji = emojiTags(ev);
      if (Object.keys(emoji).length) m.emoji = emoji;
      // An edit by the author decides the thread-title claim when it carries one (Buzz threadTitleSource).
      const tt = !m.root && !m.kind ? titleTag(ev) : undefined;
      if (tt === "1") m.title = "edit";
      else if (tt === "0") delete m.title;
      m.edited = ev.created_at;
      return { changed: m, reactionTarget: null };
    }
    return none;
  }

  get(id: string) {
    return this.byId.get(id);
  }

  /** Reactions by others to `me`'s messages after `since` (Buzz Activity "Reactions"): one entry per reaction. */
  reactionsTo(me: string, since: number): { id: string; target: Msg; emoji: string; by: string; at: number }[] {
    const out: { id: string; target: Msg; emoji: string; by: string; at: number }[] = [];
    for (const [id, [t, emoji, by, at]] of this.reactionIds) {
      if (at <= since || by === me) continue;
      const m = this.byId.get(t);
      if (m && !m.deleted && m.pubkey === me) out.push({ id, target: m, emoji, by, at });
    }
    return out;
  }

  /** Every channel's messages, oldest first (Activity reads them once per request). */
  lists(): IterableIterator<[string, Msg[]]> {
    return this.msgs.entries();
  }

  reactionsOf(id: string): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [emoji, who] of this.reactions.get(id) ?? []) if (who.size) out[emoji] = [...who];
    return out;
  }

  /** Top-level messages of a channel, newest last. */
  channelMessages(ch: string, limit = 80): Msg[] {
    return (this.msgs.get(ch) ?? []).filter((m) => (!m.root || m.broadcast) && !m.deleted).slice(-limit);
  }

  /** Root plus replies, oldest first. */
  thread(root: string): Msg[] {
    const r = this.byId.get(root);
    if (!r) return [];
    return [r, ...(this.msgs.get(r.ch) ?? []).filter((m) => m.root === root && !m.deleted)];
  }

  /** Per thread root in a channel: reply count, the repliers (newest first, distinct, at most 4) and whether a
   *  reply from someone other than `me` is unread. One pass over the channel, for the reply line under a message. */
  replyLines(ch: string, me: string | null): Map<string, { replies: number; repliers: string[]; people: Set<string>; unread: boolean }> {
    const out = new Map<string, { replies: number; repliers: string[]; people: Set<string>; unread: boolean }>();
    const list = this.msgs.get(ch) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (!m.root || m.deleted) continue;
      const r = out.get(m.root) ?? { replies: 0, repliers: [], people: new Set<string>(), unread: false };
      r.replies++;
      r.people.add(m.pubkey);
      if (r.repliers.length < 4 && !r.repliers.includes(m.pubkey)) r.repliers.push(m.pubkey);
      if (m.pubkey !== me && !this.isRead(m)) r.unread = true;
      out.set(m.root, r);
    }
    return out;
  }

  /** Threads (sessions) of a channel, most recently active first. */
  threads(ch: string): ThreadSummary[] {
    const list = this.msgs.get(ch) ?? [];
    const byRoot = new Map<string, Msg[]>();
    for (const m of list) if (m.root && !m.deleted) byRoot.set(m.root, [...(byRoot.get(m.root) ?? []), m]);
    const out: ThreadSummary[] = [];
    for (const m of list) {
      if (m.root || m.deleted) continue;
      const replies = byRoot.get(m.id) ?? [];
      const last = replies.at(-1) ?? m;
      out.push({ root: m, replies: replies.length, lastAt: last.at, lastBy: last.pubkey, people: [...new Set([m.pubkey, ...replies.map((r) => r.pubkey)])] });
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
  }

  newestAt(ch: string) {
    return this.msgs.get(ch)?.at(-1)?.at ?? 0;
  }

  /** Every pubkey we see but have no profile for. */
  unknownPeople(): string[] {
    const want = new Set<string>();
    for (const c of this.channels.values()) c.members.forEach((p) => want.add(p));
    for (const list of this.msgs.values()) list.forEach((m) => want.add(m.pubkey));
    return [...want].filter((p) => !this.people.has(p));
  }

  /** What waits for `me` (Alex) after `since`, for the Eingang:
   *  - each DM `me` is in whose newest messages are someone else's (all of them after his own last word);
   *  - each channel message that @-mentions `me` (p tag, or "@Name" in the text) to which he has not
   *    written anything since in that thread. */
  inboxFor(me: string, since: number): { dms: { ch: string; msgs: Msg[] }[]; mentions: Msg[]; threads: Msg[] } {
    const name = this.people.get(me)?.name?.trim().toLowerCase();
    const named = (t: string) => {
      if (!name) return false;
      const low = t.toLowerCase();
      const i = low.indexOf("@" + name);
      return i >= 0 && !/[\p{L}\p{N}_]/u.test(low[i + 1 + name.length] ?? "");
    };
    const dms: { ch: string; msgs: Msg[] }[] = [];
    const mentions: Msg[] = [];
    const threads: Msg[] = [];
    for (const [id, list] of this.msgs) {
      const ch = this.channels.get(id);
      if (!ch) continue;
      // Coordination between agents (audience "agents") is quiet: never a notification (Buzz audience.ts).
      const live = list.filter((m) => !m.deleted && m.audience !== "agents");
      if (ch.dm) {
        if (!ch.members.includes(me)) continue;
        let i = live.length;
        while (i > 0 && live[i - 1].pubkey !== me) i--;
        const after = live.slice(i).filter((m) => m.at > since && !this.isRead(m));
        if (after.length) dms.push({ ch: id, msgs: after });
        continue;
      }
      for (const m of live) {
        if (m.at <= since || m.pubkey === me || this.isRead(m) || !(m.mentions.includes(me) || (named(m.text) && !m.refs?.includes(me)))) continue;
        const thread = m.root ?? m.id;
        if (live.some((x) => x.pubkey === me && x.at >= m.at && (x.root ?? x.id) === thread)) continue;
        mentions.push(m);
      }
    }
    // A followed thread: its newest reply from someone else that Alex has neither read nor answered.
    for (const root of this.followedRoots()) {
      const r = this.byId.get(root);
      if (!r || r.deleted) continue;
      const replies = this.thread(root).slice(1);
      const last = replies.filter((m) => m.at > since && m.pubkey !== me && !this.isRead(m)).at(-1);
      if (!last || mentions.some((m) => m.id === last.id)) continue;
      if (replies.some((x) => x.pubkey === me && x.at >= last.at)) continue;
      threads.push(last);
    }
    return { dms, mentions, threads };
  }

  /** Messages mentioning `me` (or replying in a thread I started) after `since`. */
  mentionsOf(me: string, since: number): Msg[] {
    const out: Msg[] = [];
    for (const list of this.msgs.values())
      for (const m of list) {
        if (m.at <= since || m.pubkey === me || m.deleted) continue;
        if (m.mentions.includes(me) || (m.root && this.byId.get(m.root)?.pubkey === me)) out.push(m);
      }
    return out.sort((a, b) => a.at - b.at);
  }
}
