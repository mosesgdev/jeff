// Buzz's Activity for Jeff (Buzz bundled/inbox, features/relay/inbox.ts, reaction-rows.ts, follow-sync.ts):
// direct messages, mentions, replies in threads Alex follows or takes part in, and reactions to his messages,
// newest first. Pure: reads a BuzzStore, never the relay.
//
// Follow choices sync with Buzz the way read state does (NIP-RS "Buzz Thread Follow Choices"): every client keeps
// its own slot, kind 30078 d="thread-follows:<32 hex>" t="thread-follows", NIP-44 encrypted to Alex himself, with
// {"v":1,"client_id":…,"threads":{"<channel>:<root>":{"follow":bool,"at":uint32}}}. Readers take the newest choice
// per thread across all slots (an unfollow wins a tie). Jeff writes only its own slot, keeps every field it does not
// know, and refuses to write over a slot it cannot read.
import type { BuzzStore, Msg } from "./store.ts";

export type FollowEntry = { follow: boolean; at: number; extra?: Record<string, unknown> };
export type FollowPayload = { clientId: string; threads: Record<string, FollowEntry>; extra?: Record<string, unknown> };

export const FOLLOW_TAG = "thread-follows";
const COORD = /^thread-follows:[0-9a-f]{32}$/;
const FOLLOW_KEY = /^[a-zA-Z0-9_-]{1,128}:[0-9a-f]{64}$/;
/** Buzz's plaintext budget for one slot (follow-sync.ts FOLLOW_PLAINTEXT_BYTES). */
export const FOLLOW_PLAINTEXT_BYTES = 40 * 1024;
const rec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const uint32 = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 0xffffffff;

/** The slot of a thread-follows event (exactly one d and one t tag), else undefined (read-state-host.ts). */
export function followCoordinate(ev: { kind: number; tags: string[][] }): string | undefined {
  if (ev.kind !== 30078) return;
  const ds = ev.tags.filter((t) => t[0] === "d");
  const ts = ev.tags.filter((t) => t[0] === "t" && t[1] === FOLLOW_TAG);
  const c = ds[0]?.[1];
  return ds.length === 1 && ts.length === 1 && c && COORD.test(c) ? c : undefined;
}

/** A decrypted slot (follow-sync.ts parseFollowPayload). Throws when it is not the format Buzz writes. */
export function parseFollowPayload(raw: unknown): FollowPayload {
  if (!rec(raw) || raw.v !== 1 || typeof raw.client_id !== "string" || raw.client_id.length < 1 || [...raw.client_id].length > 64) throw new Error("Unreadable follow choices");
  const { v: _v, client_id, threads: rawThreads, ...extra } = raw;
  if (!rec(rawThreads)) throw new Error("Unreadable follow choices");
  const threads: Record<string, FollowEntry> = {};
  for (const [key, value] of Object.entries(rawThreads)) {
    if (!FOLLOW_KEY.test(key) || !rec(value)) throw new Error("Unreadable follow choices");
    const { follow, at, ...rest } = value;
    if (typeof follow !== "boolean" || !uint32(at)) throw new Error("Unreadable follow choices");
    threads[key] = { follow, at, ...(Object.keys(rest).length ? { extra: rest } : {}) };
  }
  return { clientId: client_id as string, threads, ...(Object.keys(extra).length ? { extra } : {}) };
}

/** The slot's plaintext, unknown fields where they were. */
export function followPlaintext(p: FollowPayload): string {
  const threads = Object.fromEntries(Object.entries(p.threads).map(([k, e]) => [k, { ...e.extra, follow: e.follow, at: e.at }]));
  return JSON.stringify({ ...p.extra, v: 1, client_id: p.clientId, threads });
}

/** Newest choice per thread over all slots; an unfollow wins a tie (follow-sync.ts mergeEntries). */
export function mergeFollowSlots(slots: Iterable<Record<string, FollowEntry>>): Map<string, { follow: boolean; at: number }> {
  const out = new Map<string, { follow: boolean; at: number }>();
  for (const s of slots)
    for (const [k, e] of Object.entries(s)) {
      const old = out.get(k);
      if (!old || e.at > old.at || (e.at === old.at && !e.follow)) out.set(k, { follow: e.follow, at: e.at });
    }
  return out;
}

export type ActivityKind = "dm" | "mention" | "thread" | "reaction";
export type ActivityRow = {
  /** stable per conversation: "dm:<ch>", "mention:<msg>", "thread:<root>", "reaction:<msg>:<emoji or person>" */
  key: string;
  kind: ActivityKind;
  ch: string;
  /** the message the row shows (the newest one there, or the one reacted to) */
  msg: Msg;
  at: number;
  /** thread root, when the row is about a thread */
  root: string | null;
  unread: boolean;
  /** further unread messages besides the shown one, and who wrote them (newest first) */
  more: number;
  others: string[];
  /** reaction rows: the emoji and who reacted, newest first */
  emoji?: string[];
  by?: string[];
  /** thread rows: whether Alex follows (by choice or by taking part) */
  following?: boolean;
};

/** Whether `me` follows a thread: an explicit choice (Buzz or Jeff), else taking part in it (wrote the root, replied
 *  or was mentioned there), as Buzz follows a thread automatically. */
export function following(s: BuzzStore, root: string, me: string): boolean {
  const choice = s.followChoices.get(root);
  if (choice) return choice.follow;
  if (s.follows.has(root)) return true;
  const t = s.thread(root);
  return t.some((m) => m.pubkey === me || m.mentions.includes(me));
}

/** Alex's activity after `since`, newest first (Buzz features/relay/inbox.ts, reaction-rows.ts). Rows are
 *  conversations, so one DM, one thread, one message mentioning him; reactions to one message group by emoji when
 *  several people chose it, else by person. */
export function activityFor(s: BuzzStore, me: string, since: number, limit = 200): ActivityRow[] {
  const name = s.people.get(me)?.name?.trim().toLowerCase();
  const named = (t: string) => {
    if (!name) return false;
    const i = t.toLowerCase().indexOf("@" + name);
    return i >= 0 && !/[\p{L}\p{N}_]/u.test(t.toLowerCase()[i + 1 + name.length] ?? "");
  };
  const rows: ActivityRow[] = [];
  const byRoot = new Map<string, Msg[]>();
  const shown = new Set<string>();
  const summary = (list: Msg[]) => {
    const unread = list.filter((m) => !s.isRead(m));
    const others: string[] = [];
    for (const m of [...unread].reverse()) if (!others.includes(m.pubkey)) others.push(m.pubkey);
    return { unread: unread.length > 0, more: Math.max(0, unread.length - 1), others };
  };
  for (const [ch, list] of s.lists()) {
    const c = s.channels.get(ch);
    if (!c) continue;
    // Coordination between agents (audience "agents") is quiet: never a notification (Buzz audience.ts).
      const live = list.filter((m) => !m.deleted && m.audience !== "agents");
    if (c.dm) {
      if (!c.members.includes(me)) continue;
      const theirs = live.filter((m) => m.pubkey !== me && m.at > since);
      const last = theirs.at(-1);
      if (!last) continue;
      const { unread, more, others } = summary(theirs);
      rows.push({ key: "dm:" + ch, kind: "dm", ch, msg: last, at: last.at, root: last.root, unread, more, others: others.filter((p) => p !== last.pubkey) });
      continue;
    }
    for (const m of live) {
      if (m.root) byRoot.set(m.root, [...(byRoot.get(m.root) ?? []), m]);
      if (m.at <= since || m.pubkey === me || !(m.mentions.includes(me) || named(m.text))) continue;
      rows.push({ key: "mention:" + m.id, kind: "mention", ch, msg: m, at: m.at, root: m.root, unread: !s.isRead(m), more: 0, others: [] });
      shown.add(m.id);
    }
  }
  for (const [root, replies] of byRoot) {
    const theirs = replies.filter((m) => m.pubkey !== me && m.at > since && !shown.has(m.id));
    const last = theirs.at(-1);
    if (!last || !following(s, root, me)) continue;
    const { unread, more, others } = summary(theirs);
    rows.push({ key: "thread:" + root, kind: "thread", ch: last.ch, msg: last, at: last.at, root, unread, more, others: others.filter((p) => p !== last.pubkey), following: true });
  }
  // Reactions: per message, an emoji several people chose is one row, a person's others another (reaction-rows.ts).
  const per = new Map<string, { target: Msg; list: { emoji: string; by: string; at: number }[] }>();
  for (const r of s.reactionsTo(me, since)) {
    const e = per.get(r.target.id) ?? { target: r.target, list: [] };
    e.list.push(r);
    per.set(r.target.id, e);
  }
  for (const { target, list } of per.values()) {
    const groups = new Map<string, typeof list>();
    for (const r of list) {
      const authors = new Set(list.filter((x) => x.emoji === r.emoji).map((x) => x.by));
      const k = authors.size > 1 ? "emoji:" + r.emoji : "person:" + r.by;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const [k, g] of groups) {
      g.sort((a, b) => b.at - a.at);
      const emoji = [...new Set(g.map((x) => x.emoji))];
      const by = [...new Set(g.map((x) => x.by))];
      rows.push({ key: `reaction:${target.id}:${k}`, kind: "reaction", ch: target.ch, msg: target, at: g[0].at, root: target.root, unread: false, more: 0, others: [], emoji, by });
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key)).slice(0, limit);
}

/** Thread key as Buzz writes it. */
export const followKey = (ch: string, root: string) => `${ch}:${root}`;
