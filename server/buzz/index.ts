// Buzz for Jeff: one Relay + one BuzzStore per community, loaded once and then followed live.
// New and changed messages go out on the live stream (buzz.msg, buzz.react, buzz.status).
// Two keys, both from 1Password, neither leaves this process:
//  - Alex's own (JEFF_BUZZ_USER_KEY, the account in config user.buzz) reads: Jeff's Buzz pages and the
//    Eingang show what Alex sees (all his DMs and mentions, not only those Jeff is in). It also signs
//    everything Alex does on those pages: send, edit, delete, react, and only on his click.
//  - Jeff's (JEFF_BUZZ_KEY) is the reader only while Alex's key is missing (then nothing can be sent),
//    and removes Jeff's own messages when Alex clicks delete on one. Jeff never posts on his own.
import type { Event, EventTemplate } from "nostr-tools/pure";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import { createHash, randomBytes } from "node:crypto";
import { JsonFile } from "../core/state.ts";
import * as nip19 from "nostr-tools/nip19";
import { config, type Community } from "../core/config.ts";
import { onHello, publish } from "../core/live.ts";
import { HttpError } from "../core/http.ts";
import { Relay, now, type Filter } from "./relay.ts";
import { BuzzStore, type Msg } from "./store.ts";
import { forwardBody, forwardTag, type ForwardSnapshot } from "./forward.ts";
import { PIN_LIST_KIND, pinCommand, refusedPin, relayInfo } from "./pins.ts";
import { ABOUT_RULE, NAME_RULE, aboutOk, channelName, channelState, confirmed, createTemplate, detailsTemplate, dmIdFrom, dmTemplate, lifecycleRefusal, lifecycleTemplate, type ChannelState } from "./channels.ts";
import { matchTerms, parseQuery } from "./fuzzy.ts";
import { isViewerHandle, normalizeFromHandle, normalizeInChannel, parseAuthorKindFilter, parseSearchOperators, prefixSearchable, searchTextSyntax } from "./searchOps.ts";
import { FOLLOW_PLAINTEXT_BYTES, FOLLOW_TAG, activityFor, followCoordinate, followKey, followPlaintext, following, mergeFollowSlots, parseFollowPayload, type FollowPayload } from "./activity.ts";
import { SAVED_KIND, SavedList, isLabelId, randomD, readSaved, savedDeletion, savedEvent, savedPreview } from "./saved.ts";
import { TYPING_KIND, TYPING_THROTTLE_MS, typingScope, typingTemplate } from "./typing.ts";
import { BuzzSidebar, COORDINATES as SIDEBAR_COORDS, isSidebarCoordinate } from "./sidebar/sync.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dataPath } from "../core/config.ts";

/** Messages: plain (9), an agent's envelope (40002) and a diff (40008), as Buzz's channel shows them (channel-kinds.ts). */
const MESSAGE_KINDS = [9, 40002, 40008];
const DAY = 86_400;
/** Jeff's own read-state slot in Buzz (NIP-RS), so reading in Jeff counts as read in Buzz Desktop and mobile. */
const readSlot = new JsonFile<{ slot: string; client: string; ctx: Record<string, Record<string, number>>; last: Record<string, number> }>("buzz-read.json", {
  slot: "jeff-" + randomBytes(12).toString("hex"),
  client: "jeff-" + randomBytes(6).toString("hex"),
  ctx: {},
  last: {},
});
/** Threads Alex follows in Jeff, per community (roots). */
const followSlot = new JsonFile<Record<string, string[]>>("buzz-follows.json", {});
/** Jeff's own thread-follows slot in Buzz (NIP-RS "Buzz Thread Follow Choices"): 32 hex, like Buzz's own. */
/** Buzz isChannelCanvas: a kind 40100 with exactly one h tag, naming this channel. */
const isChannelCanvas = (e: Event, channel: string) => {
  const hs = e.tags.filter((t) => t[0] === "h");
  return e.kind === 40100 && hs.length === 1 && hs[0].length === 2 && hs[0][1] === channel;
};
const followSync = new JsonFile<{ slot: string; client: string; last: Record<string, number>; saved: Record<string, boolean> }>("buzz-follow-sync.json", {
  slot: randomBytes(16).toString("hex"),
  client: "jeff-" + randomBytes(6).toString("hex"),
  last: {},
  saved: {},
});
const SIDE_KINDS = [7, 5, 9005, 40003];
/** Alex's "Als ungelesen markieren", per community: place → from when (Jeff only, like Buzz keeps it on the device). */
const unreadSlot = new JsonFile<Record<string, Record<string, number>>>("buzz-unread.json", {});
/** Buzz lets such a mark lapse after 30 days (read-state UNREAD_LIFETIME). */
const UNREAD_LIFETIME = 30 * DAY;

function loadKey(env: string): Uint8Array | null {
  const raw = (process.env[env] ?? "").trim().replace(/^["']|["']$/g, "");
  if (!raw) return null;
  try {
    if (raw.startsWith("nsec1")) return nip19.decode(raw).data as Uint8Array;
  } catch {}
  if (/^[0-9a-f]{64}$/i.test(raw)) return Uint8Array.from(Buffer.from(raw, "hex"));
  console.warn(`[buzz] ${env} is neither nsec nor hex; ignored`);
  return null;
}

/** Alex's own Buzz pubkey (config user.buzz, hex or npub). */
export function userPubkey(): string | null {
  let pk = config().user.buzz ?? "";
  if (pk.startsWith("npub1")) {
    try {
      pk = nip19.decode(pk).data as string;
    } catch {
      return null;
    }
  }
  return /^[0-9a-f]{64}$/.test(pk) ? pk : null;
}

/** Alex's key, only if it really is the account in user.buzz (a wrong key would post as someone else). */
function loadUserKey(): Uint8Array | null {
  const env = config().buzz.userKeyEnv ?? "JEFF_BUZZ_USER_KEY";
  const sk = loadKey(env);
  if (!sk) return (console.warn(`[buzz] no key in ${env}: Alex cannot send from Jeff's Buzz pages`), null);
  const pk = getPublicKey(sk);
  if (pk !== userPubkey()) return (console.warn(`[buzz] ${env} is not the key of user.buzz (${pk.slice(0, 8)}…): sending is off`), null);
  return sk;
}

/** Thrown when Alex writes but his own key is not loaded. The page shows the message; nothing is sent as Jeff. */
/** Buzz refused the file's codec or container (415): the message is for Alex, routes.ts may remux and retry. */
export class UnsupportedMedia extends HttpError {
  constructor(msg: string) {
    super(415, msg);
  }
}

export class NoUserKey extends HttpError {
  constructor() {
    super(409, "Nicht gesendet: Jeff hat deinen eigenen Buzz-Schlüssel nicht. Er sendet nie als Jeff an deiner Stelle.");
  }
}

/** A file in the relay's Blossom store, ready to go into a message. `dim` is "WxH" for pictures. */
export type BuzzFile = { url: string; type: string; size: number; sha256: string; name: string; dim?: string; blurhash?: string };

export class BuzzCommunity {
  readonly info: Community;
  readonly relay: Relay;
  readonly store = new BuzzStore();
  /** Jeff's pubkey. */
  readonly me: string;
  /** The account that reads: Alex when his key is loaded, else Jeff. */
  readonly reader: string;
  /** Jeff's own connection: only to remove one of Jeff's messages on Alex's click. */
  private readonly jeffRelay: Relay;
  /** Alex's secret key: decrypts and signs his read state (NIP-44 to himself). Null without his key. */
  private readonly userSk: Uint8Array | null;
  private readTimer: ReturnType<typeof setTimeout> | null = null;
  /** Channels the live subscription covers (a channel that appears later gets its own). */
  private followed = new Set<string>();
  /** Alex's thread-follows slots as last read: per coordinate the newest event and its choices (null: unreadable). */
  private followHeads = new Map<string, { ev: Event; payload: FollowPayload | null }>();
  private chansTimer: ReturnType<typeof setTimeout> | undefined;
  /** Alex's own connection and pubkey; null when his key is missing (then nothing can be sent). */
  readonly userRelay: Relay | null;
  readonly user: string | null;
  loaded = false;
  /** Alex's sidebar order, the same records Buzz Desktop reads and writes (sidebar/sync.ts). Null without his key. */
  readonly sidebar: BuzzSidebar | null;
  private sidebarTimer: ReturnType<typeof setTimeout> | null = null;
  private catchUpTimer: ReturnType<typeof setInterval> | null = null;
  /** The relay's own key (NIP-11 `self`, signs pin lists) and whether it takes pins (NIP-CL listed, never refused). */
  private relaySelf: string | undefined;
  pins = false;
  /** NIP-29 listed: channels can be created (Buzz native.ts:548). */
  groups = false;
  /** NIP-50 search on the relay (with Buzz's sort and author-kind filter when listed); undefined without. */
  private searchCaps: { sort: boolean; from: boolean } | undefined;
  /** Alex's saved messages in Buzz (kind 30300), read with his key; empty without it. */
  readonly saved = new SavedList();
  /** Buzz's 2 s quiet after someone's message: their typing events in that time are swallowed. */
  private spoke = new Map<string, number>();
  /** When Alex's last typing event went out, per place (3 s throttle). */
  private typed = new Map<string, number>();

  constructor(info: Community, sk: Uint8Array, userSk: Uint8Array | null) {
    this.info = info;
    this.me = getPublicKey(sk);
    this.user = userSk ? getPublicKey(userSk) : null;
    this.userSk = userSk;
    this.reader = this.user ?? this.me;
    // One connection as Alex reads and writes; without his key Jeff's reads and nothing is sent.
    this.relay = new Relay(info.relay, userSk ?? sk);
    this.userRelay = userSk ? this.relay : null;
    this.jeffRelay = userSk ? new Relay(info.relay, sk) : this.relay;
    this.relay.onConnect = () => this.load();
    this.sidebar = userSk
      ? new BuzzSidebar(userSk, {
          query: (f) => this.relay.query(f),
          publish: (ev) => this.relay.publishSigned(ev),
          // Raw heads before Jeff's first change, outside the repo (data/), so Alex's order can be restored.
          backup: (evs) => {
            const dir = dataPath("buzz-sidebar-backup");
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            writeFileSync(`${dir}/${info.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(evs, null, 1), { mode: 0o600 });
          },
        }, info.relay)
      : null;
    if (this.sidebar) this.sidebar.onChange = () => publish({ t: "buzz.sidebar", community: this.info.id });
    this.relay.onStatus = () => publish({ t: "buzz.status", status: buzzStatus() });
  }

  /** Channels, members, recent messages, side events and profiles; then one live subscription. */
  private async load() {
    const s = this.store;
    const nip11 = await relayInfo(this.info.relay).catch(() => ({ self: undefined, pins: false, groups: false }));
    this.relaySelf = nip11.self;
    this.pins = nip11.pins;
    this.groups = nip11.groups;
    this.searchCaps = "search" in nip11 ? nip11.search : undefined;
    const meta = await this.relay.query([{ kinds: [39000], limit: 1000 }]);
    meta.forEach((ev) => s.channelMeta(ev));
    const ids = [...s.channels.keys()];
    const [members, msgs] = await Promise.all([
      this.relay.query([{ kinds: [39001, 39002], "#d": ids, limit: 2000 }]),
      this.relay.query([{ kinds: MESSAGE_KINDS, "#h": ids, limit: 2000 }]),
    ]);
    members.forEach((ev) => (ev.kind === 39001 ? s.channelRoles(ev) : s.channelMembers(ev)));
    msgs.forEach((ev) => s.message(ev));
    const oldest = Math.min(now(), ...msgs.map((m) => m.created_at));
    const side = await this.relay.query([{ kinds: SIDE_KINDS, "#h": ids, since: oldest - 60, limit: 5000 }]);
    side.sort((a, b) => a.created_at - b.created_at).forEach((ev) => s.side(ev));
    await this.loadPeople();
    // Community emoji: every member's set (Buzz emoji.ts EMOJI_SET_KIND, EMOJI_SET).
    (await this.relay.query([{ kinds: [30030], "#d": ["buzz:custom-emoji"], limit: 500 }]).catch(() => [])).forEach((ev) => s.emojiSet(ev));
    if (this.user) {
      const rs = await this.relay.query([{ kinds: [30078], authors: [this.user], "#t": ["read-state"], since: now() - 7 * DAY, limit: 500 }]);
      rs.forEach((ev) => this.mergeReadState(ev));
      this.store.mergeRead(readSlot.value.ctx[this.info.id] ?? {});
      const fs = await this.relay.query([{ kinds: [30078], authors: [this.user], "#t": [FOLLOW_TAG], limit: 200 }]).catch(() => []);
      fs.forEach((ev) => this.takeFollows(ev, false));
      this.applyFollows();
    }
    this.store.follows = new Set(followSlot.value[this.info.id] ?? []);
    this.store.unreadMarks = Object.fromEntries(Object.entries(unreadSlot.value[this.info.id] ?? {}).filter(([, at]) => at > now() - UNREAD_LIFETIME));
    // Pinned messages: the lists the relay signs (Buzz names the channel by h; d alone misses unlisted ones).
    if (this.relaySelf) (await this.relay.query([{ kinds: [PIN_LIST_KIND], authors: [this.relaySelf], "#h": ids, limit: 1000 }]).catch(() => [])).forEach((ev) => this.store.pinList(ev, this.relaySelf));
    await this.loadSaved();
    await this.sidebar?.load();
    this.loaded = true;
    for (const f of loadedFns) f(this);
    // Everything new from here on, in every channel we can see.
    this.followed = new Set(ids);
    this.relay.follow([{ kinds: [...MESSAGE_KINDS, ...SIDE_KINDS, TYPING_KIND], "#h": ids, since: now() - 5 }, { kinds: [39000, 39001, 39002], since: now() - 5 }, { kinds: [30030], "#d": ["buzz:custom-emoji"], since: now() - 5 }, ...(this.relaySelf ? [{ kinds: [PIN_LIST_KIND], authors: [this.relaySelf], "#h": ids, since: now() - 5 }] : []), ...(this.user ? [{ kinds: [SAVED_KIND], authors: [this.user], since: now() - 5 }, { kinds: [5], authors: [this.user], "#k": [String(SAVED_KIND)], since: now() - 5 }, { kinds: [30078], authors: [this.user], "#t": ["read-state", FOLLOW_TAG], since: now() - 5 }, { kinds: [30078], authors: [this.user], "#d": [...SIDEBAR_COORDS, ...(this.sidebar?.soloCoordinate ? [this.sidebar.soloCoordinate] : [])], since: now() - 5 }] : [])], (ev) => this.live(ev));
    // Statuses and presence live (Buzz user-status.ts, presence.ts), apart: a relay that refuses either changes
    // nothing else. Presence is ephemeral (kind 20001) for at most 256 people, as Buzz asks for it; Jeff only reads.
    const watched = [...s.people.keys()].filter((pk) => pk !== this.user).slice(0, 256);
    this.relay.follow([{ kinds: [30315], "#d": ["general"], since: now() - 5 }, ...(watched.length ? [{ kinds: [20001], authors: watched }] : [])], (ev) => this.live(ev), { optional: true });
    // Belt and braces: re-ask for the last minutes every minute; known ids are skipped.
    this.catchUpTimer ??= setInterval(() => this.catchUp().catch(() => {}), 60_000);
    this.catchUpTimer.unref?.();
    publish({ t: "buzz.status", status: buzzStatus() });
  }

  /** Closes the connections and timers, for a restart with other keys. */
  stop() {
    this.relay.stop();
    if (this.jeffRelay !== this.relay) this.jeffRelay.stop();
    if (this.catchUpTimer) clearInterval(this.catchUpTimer);
    if (this.readTimer) clearTimeout(this.readTimer);
  }

  private async loadPeople(extra: string[] = []) {
    const missing = [...new Set([...this.store.unknownPeople(), ...extra])];
    if (!missing.length) return;
    const evs = await this.relay.query([{ kinds: [0], authors: missing, limit: 2000 }]);
    evs.sort((a, b) => a.created_at - b.created_at).forEach((ev) => this.store.profile(ev));
    // Statuses (emoji next to the name) only if the relay serves them; a refusal changes nothing else.
    const st = await this.relay.query([{ kinds: [30315], authors: missing, "#d": ["general"], limit: 2000 }]).catch(() => []);
    st.forEach((ev) => this.store.status(ev));
  }

  private peopleTimer?: ReturnType<typeof setTimeout>;
  private live(ev: Event) {
    const s = this.store;
    if (ev.kind === SAVED_KIND || (ev.kind === 5 && ev.tags.some((t) => t[0] === "k" && t[1] === String(SAVED_KIND)))) return void this.takeSaved([ev]);
    if (ev.kind === 30315 || ev.kind === 20001) {
      if (!(ev.kind === 30315 ? s.status(ev) : s.presenceOf(ev))) return;
      // Names, statuses and presence in the open views follow, once per burst.
      clearTimeout(this.peopleTimer);
      this.peopleTimer = setTimeout(() => publish({ t: "buzz.people", community: this.info.id }), 1000);
      return;
    }
    if (ev.kind === TYPING_KIND) {
      const at = typingScope(ev, now());
      if (!at || ev.pubkey === this.user || !s.channels.has(at.channel) || (this.spoke.get(ev.pubkey) ?? 0) > Date.now() - 2000) return;
      const bot = s.bots.has(ev.pubkey) || !!s.people.get(ev.pubkey)?.bot;
      publish({ t: "buzz.typing", community: this.info.id, channel: at.channel, root: at.root, pubkey: ev.pubkey, at: ev.created_at, bot });
      return;
    }
    if (ev.kind === PIN_LIST_KIND) {
      const ch = s.pinList(ev, this.relaySelf);
      if (ch) publish({ t: "buzz.pins", community: this.info.id, channel: ch });
      return;
    }
    if (ev.kind === 30078) {
      // Alex changed his sidebar order (in Buzz Desktop, on the phone or here): read it again, once per burst.
      const d = ev.tags.find((t) => t[0] === "d")?.[1] ?? "";
      if (this.sidebar && ev.pubkey === this.user && (isSidebarCoordinate(d) || d === this.sidebar.soloCoordinate)) {
        if (this.sidebarTimer) clearTimeout(this.sidebarTimer);
        this.sidebarTimer = setTimeout(() => void this.sidebar!.load(), 300);
        return;
      }
      if (followCoordinate(ev)) {
        if (this.takeFollows(ev, true)) publish({ t: "buzz.read", community: this.info.id });
        return;
      }
      if (this.mergeReadState(ev)) publish({ t: "buzz.read", community: this.info.id });
      return;
    }
    if (ev.kind === 39000 || ev.kind === 39001 || ev.kind === 39002) {
      if (this.relaySelf && ev.pubkey !== this.relaySelf) return;
      if (ev.kind === 39000) s.channelMeta(ev);
      else if (ev.kind === 39001) s.channelRoles(ev);
      else s.channelMembers(ev);
      const id = ev.tags.find((t) => t[0] === "d")?.[1];
      if (id && s.channels.has(id) && !this.followed.has(id)) void this.addChannel(id).catch(() => {});
      // A name, an archive, a join or leave elsewhere: the channel list follows (once per burst).
      else if (ev.kind !== 39001) {
        clearTimeout(this.chansTimer);
        this.chansTimer = setTimeout(() => publish({ t: "buzz.channels", community: this.info.id }), 200);
      }
      return;
    }
    if (ev.kind === 30030) {
      if (s.emojiSet(ev)) publish({ t: "buzz.emoji", community: this.info.id });
      return;
    }
    if (MESSAGE_KINDS.includes(ev.kind)) {
      this.spoke.set(ev.pubkey, Date.now());
      const m = s.message(ev);
      if (!m) return;
      for (const f of messageFns) f(this, m);
      if (!s.people.has(m.pubkey)) this.loadPeople([m.pubkey]).then(() => this.push(m)).catch(() => this.push(m));
      else this.push(m);
      return;
    }
    const { changed, reactionTarget } = s.side(ev);
    if (changed) this.push(changed);
    if (reactionTarget) publish({ t: "buzz.react", community: this.info.id, target: reactionTarget, reactions: s.reactionsOf(reactionTarget) });
  }

  /** Alex's saved items: every head (status is encrypted, so all are read), then his deletions of them. */
  private async loadSaved() {
    if (!this.user || !this.userSk) return;
    const [items, dels] = await Promise.all([
      this.relay.query([{ kinds: [SAVED_KIND], authors: [this.user], limit: 2000 }]).catch(() => []),
      this.relay.query([{ kinds: [5], authors: [this.user], "#k": [String(SAVED_KIND)], limit: 2000 }]).catch(() => []),
    ]);
    this.takeSaved([...items, ...dels], true);
  }

  /** Saved items and their deletions, read; the messages they name are pushed again so the mark updates. */
  private takeSaved(evs: Event[], quiet = false) {
    if (!this.user || !this.userSk) return;
    const touched = new Set<string>();
    const before = (d: string) => this.saved.heads.get(d)?.target?.eventId;
    for (const ev of evs.filter((e) => e.kind === SAVED_KIND)) {
      const item = readSaved(ev, this.userSk, this.user);
      const old = item && before(item.id);
      if (item && this.saved.add(item)) [old, item.target?.eventId].forEach((x) => x && touched.add(x));
    }
    for (const ev of evs.filter((e) => e.kind === 5)) {
      const del = savedDeletion(ev, this.user);
      if (!del) continue;
      const olds = [...del.ds.map(before), ...[...this.saved.heads.values()].filter((x) => del.ids.includes(x.eventId)).map((x) => x.target?.eventId)];
      if (this.saved.delete(del, ev.created_at)) olds.forEach((x) => x && touched.add(x));
    }
    if (quiet) return;
    publish({ t: "buzz.saved", community: this.info.id });
    for (const id of touched) {
      const m = this.store.get(id);
      if (m) this.push(m);
    }
  }

  /** Save or unsave a message the way Buzz's bookmark does (SaveToggle): saving reopens the message's last
   *  closed item (its label and note stay) or writes a new one; unsaving dismisses every pending item for it.
   *  Each item is Alex's own event, encrypted to him; no other item is touched. `opts` are Buzz's Remind me
   *  (a due time and a note) and the label picker; "Save and mark unread" passes `unread`. */
  async save(id: string, on: boolean, opts: { notBefore?: number | null; note?: string; label?: string; unread?: boolean } = {}) {
    const m = this.store.get(id);
    if (!m) throw new HttpError(404, "unknown message");
    this.asUser();
    if (on) {
      const note = opts.note?.trim() || undefined;
      const pending = this.saved.pendingFor(id)[0];
      if (pending) {
        if (opts.notBefore !== undefined || note !== undefined || opts.label !== undefined)
          await this.savedChange(pending.id, { ...(opts.notBefore !== undefined ? { notBefore: opts.notBefore } : {}), ...(note !== undefined ? { note } : {}), ...(opts.label !== undefined ? { label: opts.label } : {}) });
      } else {
        const closed = this.saved.closedFor(id);
        const target = { eventId: m.id, channelId: m.ch, preview: savedPreview(m.text), authorPubkey: m.pubkey };
        if (closed) await this.savedChange(closed.id, { status: "pending", notBefore: opts.notBefore ?? null, ...(note !== undefined ? { note } : {}), ...(opts.label !== undefined ? { label: opts.label } : {}) });
        else await this.writeSaved({ id: randomD(), createdAt: now(), status: "pending", target, note, label: opts.label, notBefore: opts.notBefore ?? undefined });
      }
      if (opts.unread && m.pubkey !== this.user) this.markUnread(id);
      return;
    }
    for (const it of this.saved.pendingFor(id)) await this.savedChange(it.id, { status: "cancelled" });
  }

  private async writeSaved(item: Parameters<typeof savedEvent>[2]) {
    const ev = savedEvent(this.userSk!, this.user!, item);
    await this.asUser().publishSigned(ev);
    this.takeSaved([ev]);
  }

  /** The relay's newest version of one item, read before any change to it (another device may have edited it
   *  since). Undefined when the relay has none; an error when its newest version is one Jeff cannot read. */
  private async freshSaved(d: string) {
    const evs = await this.asUser().query([{ kinds: [SAVED_KIND], authors: [this.user!], "#d": [d], limit: 5 }]);
    const head = evs.sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0];
    if (!head) return undefined;
    const item = readSaved(head, this.userSk!, this.user!);
    if (!item) throw new HttpError(409, "Gespeichert: dieser Eintrag hat ein Format, das Jeff nicht lesen kann. Jeff schreibt nichts, bitte in Buzz ändern.");
    this.takeSaved([head]);
    return this.saved.heads.get(d) ?? item;
  }

  /** One saved item's next state, as Buzz's store writes it (complete, cancel, restore, snooze, edit, relabel):
   *  status, due time (null removes it), note ("" removes it) and label (null removes it). Everything else the
   *  item carries stays as the relay has it now. */
  async savedChange(d: string, patch: { status?: "pending" | "done" | "cancelled"; notBefore?: number | null; note?: string; label?: string | null }) {
    if (!/^[0-9a-f]{32}$/.test(d)) throw new HttpError(400, "unknown item");
    this.asUser();
    const cur = await this.freshSaved(d);
    if (!cur) throw new HttpError(404, "Gespeichert: diesen Eintrag gibt es nicht mehr.");
    if (patch.label != null && !isLabelId(patch.label)) throw new HttpError(400, "unknown label");
    const status = patch.status ?? (patch.notBefore !== undefined && patch.notBefore !== null ? "pending" : cur.status);
    const note = patch.note === undefined ? cur.note : patch.note.trim() || (cur.target ? undefined : cur.note);
    const label = patch.label === undefined ? cur.label : (patch.label ?? undefined);
    // A due time only on a pending item: a reopened one starts undated unless one is given.
    const notBefore = status !== "pending" ? undefined : patch.notBefore === undefined ? (cur.status === "pending" ? cur.notBefore : undefined) : (patch.notBefore ?? undefined);
    await this.writeSaved({ id: d, createdAt: Math.max(now(), cur.createdAt + 1), status, target: cur.target, note, label, notBefore });
  }

  /** Buzz's Delete and Delete all on Completed: one NIP-09 deletion per closed item (kind 5 naming
   *  30300:<Alex>:<d>, k 30300). A pending item, or one changed on another device meanwhile, is kept. */
  async savedDelete(ds: string[]): Promise<{ deleted: string[]; kept: string[] }> {
    const relay = this.asUser();
    const deleted: string[] = [], kept: string[] = [];
    for (const d of [...new Set(ds)]) {
      if (!/^[0-9a-f]{32}$/.test(d)) continue;
      const cur = await this.freshSaved(d).catch(() => undefined);
      if (!cur) {
        if (!this.saved.heads.has(d)) deleted.push(d);
        else kept.push(d);
        continue;
      }
      if (cur.status === "pending") {
        kept.push(d);
        continue;
      }
      const ev = finalizeEvent({ kind: 5, created_at: Math.max(now(), cur.createdAt), content: "", tags: [["a", `${SAVED_KIND}:${this.user}:${d}`], ["k", String(SAVED_KIND)]] }, this.userSk!);
      await relay.publishSigned(ev);
      this.takeSaved([ev]);
      deleted.push(d);
    }
    return { deleted, kept };
  }

  /** Alex's saved items for Jeff's Saved view: each with the message as the store has it (if loaded), else
   *  the preview the item keeps, plus who wrote it and where. */
  savedItems() {
    const s = this.store;
    return [...this.saved.heads.values()].map((it) => {
      const m = it.target ? s.get(it.target.eventId) : undefined;
      const ch = it.target ? s.channels.get(it.target.channelId) : undefined;
      const author = it.target?.authorPubkey;
      const p = author ? s.people.get(author) : undefined;
      return {
        id: it.id,
        status: it.status,
        createdAt: it.createdAt,
        ...(it.notBefore !== undefined ? { notBefore: it.notBefore } : {}),
        ...(it.label !== undefined ? { label: it.label } : {}),
        ...(it.note !== undefined ? { note: it.note } : {}),
        ...(it.target ? { target: it.target } : {}),
        msg: m && !m.deleted ? this.view(m) : undefined,
        ch: ch ? { id: ch.id, name: ch.name, dm: ch.dm || undefined } : undefined,
        author: author ? { pubkey: author, name: p?.name ?? author.slice(0, 8), picture: p?.picture, bot: p?.bot ?? false } : undefined,
      };
    });
  }

  /** Search messages the way Buzz reads a query (parseSearchOperators: from:, in:, before:, after:, on:, during:,
   *  "phrase", -word). Jeff's own messages answer at once; the relay's NIP-50 search adds older ones. Only reads:
   *  relay hits are not kept in the channel lists. Channels Alex is not in are left out. */
  async search(query: string, inChannel?: string): Promise<{ messages: Msg[]; ambiguous?: "from" | "in" }> {
    const p = parseSearchOperators(query);
    const s = this.store;
    const mine = (ch: string) => !!s.channels.get(ch)?.members.includes(this.reader);
    // from: me, people/agents, a name (exactly one person) or a key.
    let author: string | undefined;
    let kind: "people" | "agents" | undefined;
    if (p.from) {
      const v = normalizeFromHandle(p.from);
      kind = parseAuthorKindFilter(p.from.startsWith("@") ? "" : v);
      if (!kind && v) {
        if (isViewerHandle(p.from)) author = this.reader;
        else if (/^[0-9a-f]{64}$/i.test(v)) author = v.toLowerCase();
        else {
          const f = fold(v);
          const hits = [...s.people].filter(([, x]) => fold(x.name) === f);
          const loose = hits.length ? hits : [...s.people].filter(([, x]) => fold(x.name).startsWith(f));
          if (loose.length !== 1) return { messages: [], ambiguous: "from" };
          author = loose[0][0];
        }
      }
    }
    // in: #channel, @person (their DM with Alex), or the channel the view is in.
    let ch = inChannel;
    if (p.in) {
      const v = normalizeInChannel(p.in);
      if (v) {
        const f = fold(v.replace(/^@/, ""));
        const chans = [...s.channels.values()].filter((c) => mine(c.id));
        const hits = v.startsWith("@")
          ? chans.filter((c) => c.dm && c.members.length === 2 && c.members.some((m) => m !== this.reader && fold(s.people.get(m)?.name ?? "").startsWith(f)))
          : chans.filter((c) => !c.dm && fold(c.name) === f).concat(chans.filter((c) => !c.dm && fold(c.name) !== f && fold(c.name).startsWith(f)));
        if (!hits.length || (hits.length > 1 && fold(hits[0].name) !== f)) return { messages: [], ambiguous: "in" };
        ch = hits[0].id;
      }
    }
    const syntax = searchTextSyntax(p.text);
    const filtered = !!(author || kind || ch || p.since !== null || p.until !== null);
    if (!(p.text ? (syntax.fullText ? syntax.positive : prefixSearchable(p.text)) : filtered && !kind)) return { messages: [] };
    const terms = searchTerms(p.text);
    const isBot = (pk: string) => s.bots.has(pk) || !!s.people.get(pk)?.bot;
    const fits = (m: Msg) =>
      !m.deleted && mine(m.ch) && (!ch || m.ch === ch) && (!author || m.pubkey === author) && (!kind || (kind === "agents") === isBot(m.pubkey)) && (p.since === null || m.at >= p.since) && (p.until === null || m.at <= p.until) && terms(m.text);
    const found = new Map<string, Msg>();
    for (const m of s.all()) if (fits(m)) found.set(m.id, m);
    if (this.searchCaps && (p.text || filtered)) {
      const filter: Record<string, unknown> = {
        kinds: MESSAGE_KINDS,
        ...(p.text ? { search: p.text, search_mode: syntax.fullText ? "fulltext" : "prefix", ...(this.searchCaps.sort ? { search_sort: "newest" } : {}), ...(kind && this.searchCaps.from ? { search_from: kind } : {}) } : {}),
        limit: 40,
        ...(ch ? { "#h": [ch] } : {}),
        ...(author ? { authors: [author] } : {}),
        ...(p.since !== null ? { since: p.since } : {}),
        ...(p.until !== null ? { until: p.until } : {}),
      };
      const evs = await this.relay.query([filter as Filter], 6000).catch(() => []);
      for (const ev of evs) {
        if (found.has(ev.id)) continue;
        const m = s.get(ev.id) ?? s.parse(ev);
        // The relay matched words Jeff may fold differently; filters are checked again here.
        if (m && !m.deleted && mine(m.ch) && (!kind || (kind === "agents") === isBot(m.pubkey))) found.set(m.id, m);
      }
      await this.loadPeople();
    }
    const exact = [...found.values()].sort((a, b) => b.at - a.at).slice(0, 60);
    // Buzz's device index (search/device-index.ts, fuzzy/corpus.ts): messages Jeff already holds, found also by
    // letters in order ("dplyrlbk" finds "deploy rollback"), named by who wrote them and where; the best 20 the
    // word search missed follow its hits.
    const fq = !syntax.fullText && p.text ? parseQuery(p.text) : [];
    if (!fq.length) return { messages: exact };
    const fuzzy: [number, Msg][] = [];
    for (const m of s.all()) {
      if (found.has(m.id) || m.deleted || !mine(m.ch) || (ch && m.ch !== ch) || (author && m.pubkey !== author) || (kind && (kind === "agents") !== isBot(m.pubkey)) || (p.since !== null && m.at < p.since) || (p.until !== null && m.at > p.until)) continue;
      const c = s.channels.get(m.ch);
      const hay = `${s.people.get(m.pubkey)?.name ?? ""} ${c ? (c.dm ? c.name : "#" + c.name) : ""} ${m.text.replace(/\s+/g, " ").trim()}`;
      const score = matchTerms(fq, hay, hay.toLowerCase());
      if (score !== undefined) fuzzy.push([score, m]);
    }
    fuzzy.sort((a, b) => b[0] - a[0] || b[1].at - a[1].at);
    return { messages: [...exact, ...fuzzy.slice(0, 20).map(([, m]) => m)] };
  }

  /** A channel that appeared after the load (a new DM, say): its recent messages, then a live subscription
   *  of its own (the first one only names the channels known at load). */
  private async addChannel(id: string) {
    this.followed.add(id);
    const [members, msgs] = await Promise.all([this.relay.query([{ kinds: [39002], "#d": [id], limit: 5 }]), this.relay.query([{ kinds: MESSAGE_KINDS, "#h": [id], limit: 300 }])]);
    members.forEach((ev) => this.store.channelMembers(ev));
    msgs.sort((a, b) => a.created_at - b.created_at).forEach((ev) => this.store.message(ev));
    await this.loadPeople();
    this.relay.follow([{ kinds: [...MESSAGE_KINDS, ...SIDE_KINDS, TYPING_KIND], "#h": [id], since: now() - 5 }], (ev) => this.live(ev));
    publish({ t: "buzz.channels", community: this.info.id });
    const last = this.store.channelMessages(id, 1)[0];
    if (last) this.push(last);
  }

  /** One read-state slot of Alex's (Buzz Desktop, mobile, Jeff): encrypted to himself. */
  private mergeReadState(ev: Event): boolean {
    if (!this.userSk || ev.pubkey !== this.user || !(ev.tags.find((t) => t[0] === "d")?.[1] ?? "").startsWith("read-state:")) return false;
    try {
      const blob = JSON.parse(nip44.v2.decrypt(ev.content, nip44.v2.utils.getConversationKey(this.userSk, this.user)));
      return this.store.mergeRead(blob.contexts ?? {});
    } catch {
      return false;
    }
  }

  /** Marks as read in Jeff at once and in Buzz shortly after (Jeff's own slot, debounced). Only with Alex's key. */
  markRead(keys: Record<string, number>) {
    if (!this.userSk || !this.user) return;
    const ctx = (readSlot.value.ctx[this.info.id] ??= {});
    let changed = this.store.mergeRead(keys);
    readSlot.update(() => {
      for (const [k, v] of Object.entries(keys)) if (!(ctx[k] >= v)) (ctx[k] = v), (changed = true);
    });
    if (!changed) return;
    publish({ t: "buzz.read", community: this.info.id });
    if (this.readTimer) clearTimeout(this.readTimer);
    this.readTimer = setTimeout(() => void this.publishRead().catch((e) => console.warn(`[buzz] read state ${this.info.id}: ${e.message}`)), 2000);
  }

  private async publishRead() {
    const sk = this.userSk!;
    const v = readSlot.value;
    const t = now();
    // Buzz reads read state from the last 7 days only; keep the newest 250 marks (its size budget).
    let ctx = Object.fromEntries(Object.entries(v.ctx[this.info.id] ?? {}).filter(([, x]) => x >= t - 8 * DAY));
    if (Object.keys(ctx).length > 250) ctx = Object.fromEntries(Object.entries(ctx).sort((a, b) => b[1] - a[1]).slice(0, 250));
    const created = Math.max(t, (v.last[this.info.id] ?? 0) + 1);
    const content = nip44.v2.encrypt(JSON.stringify({ v: 1, client_id: v.client, contexts: ctx }), nip44.v2.utils.getConversationKey(sk, this.user!));
    const ev = finalizeEvent({ kind: 30078, created_at: created, tags: [["d", `read-state:${v.slot}`], ["t", "read-state"]], content }, sk);
    await this.relay.publishSigned(ev);
    readSlot.update((x) => ((x.ctx[this.info.id] = ctx), (x.last[this.info.id] = created)));
  }

  /** A channel (all of it) or a thread read up to now. */
  readPlace(o: { channel?: string; root?: string; msg?: string }) {
    const t = now();
    // Reading the place again ends Alex's "ungelesen" mark there.
    const place = o.root ? "thread:" + (this.store.get(o.root)?.root ?? o.root) : o.channel;
    if (place && place in this.store.unreadMarks) this.setUnread(place, null);
    if (o.root) this.markRead({ ["thread:" + o.root]: Math.max(t, this.store.threadNewest(o.root)) });
    else if (o.msg) this.markRead({ ["msg:" + o.msg]: Math.max(t, this.store.get(o.msg)?.at ?? 0) });
    else if (o.channel) this.markRead({ [o.channel]: Math.max(t, this.store.newestAt(o.channel)) });
  }

  /** "Als ungelesen markieren" on someone else's message: its channel (or its thread, for a reply) counts as
   *  unread from that message on. Jeff only: Buzz keeps message marks on the device and never syncs them. */
  markUnread(id: string) {
    const m = this.store.get(id);
    if (!m) throw new HttpError(404, "unknown message");
    this.setUnread(m.root ? "thread:" + m.root : m.ch, m.at);
  }

  private setUnread(place: string, at: number | null) {
    if (at === null) delete this.store.unreadMarks[place];
    else this.store.unreadMarks[place] = at;
    unreadSlot.update((v) => (v[this.info.id] = { ...this.store.unreadMarks }));
    publish({ t: "buzz.read", community: this.info.id });
  }

  /** What waits for Alex in this community (see BuzzStore.inboxFor), shaped for the Eingang. */
  inbox(days = 14) {
    const u = this.user ?? userPubkey();
    if (!u) return [];
    const { dms, mentions, threads } = this.store.inboxFor(u, now() - days * 86_400);
    const chName = (id: string) => {
      const ch = this.store.channels.get(id);
      if (!ch) return id.slice(0, 8);
      return ch.dm ? ch.members.filter((p) => p !== u).map((p) => this.store.people.get(p)?.name ?? p.slice(0, 8)).join(", ") || ch.name : ch.name;
    };
    const area = (ch: string) => config().areas.find((a) => a.buzz?.community === this.info.id && a.buzz.channel === ch)?.id ?? null;
    return [
      ...dms.map((d) => ({ kind: "dm" as const, community: this.info.id, ch: d.ch, channel: chName(d.ch), area: area(d.ch), msgs: d.msgs.slice(-3).map((m) => this.view(m)), count: d.msgs.length })),
      ...mentions.map((m) => ({ kind: "mention" as const, community: this.info.id, ch: m.ch, channel: chName(m.ch), area: area(m.ch), msgs: [this.view(m)], count: 1 })),
      ...threads.map((m) => ({ kind: "thread" as const, community: this.info.id, ch: m.ch, channel: chName(m.ch), area: area(m.ch), msgs: [this.view(m)], count: 1 })),
    ];
  }

  private push(m: Msg) {
    publish({ t: "buzz.msg", community: this.info.id, msg: this.view(m) });
  }

  private async catchUp() {
    if (!this.relay.online) return;
    const ids = [...this.store.channels.keys()];
    const evs = await this.relay.query([{ kinds: MESSAGE_KINDS, "#h": ids, since: now() - 600, limit: 500 }]);
    evs.sort((a, b) => a.created_at - b.created_at).forEach((ev) => this.live(ev));
  }

  view(m: Msg) {
    const p = this.store.people.get(m.pubkey);
    return { ...m, from: p?.name ?? m.pubkey.slice(0, 8), picture: p?.picture, bot: p?.bot ?? false, mine: !!this.user && m.pubkey === this.user, jeff: m.pubkey === this.me, reactions: this.store.reactionsOf(m.id), followed: (!m.root && (this.user ? following(this.store, m.id, this.user) : this.store.follows.has(m.id))) || undefined, pinned: this.store.pinned(m) || undefined, saved: this.saved.markOf(m.id), forward: m.forward ? { ...m.forward, picture: this.store.people.get(m.forward.author)?.picture, chName: this.store.channels.get(m.forward.ch)?.name, chDm: this.store.channels.get(m.forward.ch)?.dm } : undefined };
  }

  /** Alex's connection, or NoUserKey. Never Jeff's: what Alex writes goes out under his own name or not at all. */
  private asUser(): Relay {
    if (!this.userRelay) throw new NoUserKey();
    return this.userRelay;
  }

  /** A file into the relay's Blossom store as Alex (kind-24242 "upload" token, like the Buzz CLI). Returns
   *  what a message needs to carry it (see send). */
  async upload(data: Buffer, type: string, name: string): Promise<BuzzFile> {
    const relay = this.asUser();
    const hash = createHash("sha256").update(data).digest("hex");
    const t = now();
    const auth = relay.sign({ kind: 24242, created_at: t, content: `Upload ${name}`, tags: [["t", "upload"], ["x", hash], ["expiration", String(t + 300)]] });
    const base = new URL(this.info.relay.replace(/^ws/, "http")).origin;
    let last = "";
    let status = 0;
    for (const path of ["/media/upload", "/upload"]) {
      const r = await fetch(base + path, {
        method: "PUT",
        body: new Uint8Array(data),
        headers: { Authorization: "Nostr " + Buffer.from(JSON.stringify(auth)).toString("base64"), "Content-Type": type || "application/octet-stream", "X-SHA-256": hash },
        signal: AbortSignal.timeout(10 * 60_000),
      });
      if (r.ok) {
        const d = (await r.json().catch(() => ({}))) as { url?: string; type?: string; dim?: string; blurhash?: string };
        if (!d.url) throw new Error("Buzz hat keine Adresse für die Datei geliefert");
        return { url: d.url, type: d.type || type, size: data.length, sha256: hash, name, dim: /^\d+x\d+$/.test(d.dim ?? "") ? d.dim : undefined, blurhash: d.blurhash || undefined };
      }
      status = r.status;
      last = `${r.status} ${r.headers.get("x-reason") ?? (await r.text().catch(() => "")).slice(0, 160)}`.trim();
      if (r.status !== 404 && r.status !== 405) break;
    }
    if (status === 415) throw new UnsupportedMedia(`Buzz nimmt ${name} nicht an: nur H.264-Video und AAC-Audio gehen.`);
    throw new Error(`Buzz-Upload ging nicht (${last})`);
  }

  /** Posts as Alex (his own key). `root` makes it a reply in that thread (NIP-10 root + reply markers).
   *  Files (uploaded first) go in like Buzz Desktop does it: a Markdown link per file and an imeta tag. */
  async send(channel: string, text: string, root?: string, files: BuzzFile[] = [], broadcast = false, who: { mentions?: string[]; quiet?: string[]; add?: string[] } = {}): Promise<Msg> {
    const relay = this.asUser();
    const ch = this.store.channels.get(channel);
    if (!ch) throw new Error(`unknown Buzz channel ${channel}`);
    text = text.trim();
    if (!text && !files.length) throw new Error("empty message");
    const tags: string[][] = [["h", channel]];
    if (files.length) {
      const md = files.map((f) => `${/^image\//.test(f.type) ? "!" : ""}[${f.name.replace(/[[\]]/g, "")}](<${f.url}>)`);
      text = [text, ...md].filter(Boolean).join("\n\n");
      for (const f of files) tags.push(["imeta", `url ${f.url}`, `m ${f.type}`, `size ${f.size}`, `x ${f.sha256}`, `filename ${f.name}`, ...(f.dim ? [`dim ${f.dim}`] : []), ...(f.blurhash ? [`blurhash ${f.blurhash}`] : [])]);
    }
    if (root) {
      const top = this.store.get(root)?.root ?? root;
      if (top === root) tags.push(["e", root, "", "root"]);
      else tags.push(["e", top, "", "root"], ["e", root, "", "reply"]);
    }
    // "Auch im Kanal": a thread reply also shown in the channel (Buzz messages.ts, ["broadcast","1"]).
    if (root && broadcast) tags.push(["broadcast", "1"]);
    // Community emoji named in the text travel with their picture (NIP-30), so every client draws them.
    const dir = this.store.emojiDirectory();
    for (const code of new Set([...text.matchAll(/:([a-z0-9_-]{1,64}):/gi)].map((x) => x[1].toLowerCase()))) if (dir[code]) tags.push(["emoji", code, dir[code]]);
    // Who the message names (Buzz mention-draft): people picked in the composer notify (p), people named with "@."
    // are references only (["mention", pk], Buzz quiet-mentions, at most 32), and people outside the channel
    // Alex chose to add are added first (kind 9000, as Buzz's "Add when I send"), then notified.
    const hex = (l?: string[]) => [...new Set((l ?? []).filter((k) => /^[0-9a-f]{64}$/.test(k) && k !== this.user))];
    const quiet = hex(who.quiet);
    if (quiet.length > 32) throw new HttpError(400, "Höchstens 32 Personen ohne Benachrichtigung nennen.");
    const add = hex(who.add).filter((k) => !ch.members.includes(k) && !quiet.includes(k));
    if (add.length && ch.dm) throw new HttpError(400, "In einer DM kann Jeff niemanden hinzufügen.");
    for (const pk of add) await relay.publish({ kind: 9000, created_at: now(), tags: [["h", channel], ["p", pk]], content: "" });
    const notify = new Set([...hex(who.mentions).filter((k) => !quiet.includes(k) && (ch.members.includes(k) || add.includes(k))), ...add]);
    // @Name in the text mentions that member (word boundary, case-insensitive), like Buzz Desktop.
    const low = text.toLowerCase();
    for (const pk of ch.members) {
      const name = this.store.people.get(pk)?.name?.trim().toLowerCase();
      if (!name || pk === this.user || quiet.includes(pk)) continue;
      const i = low.indexOf("@" + name);
      if (i >= 0 && !/[\p{L}\p{N}_]/u.test(low[i + 1 + name.length] ?? "")) notify.add(pk);
    }
    for (const pk of notify) tags.push(["p", pk]);
    for (const pk of quiet) tags.push(["mention", pk]);
    const ev = await relay.publish({ kind: 9, created_at: now(), tags, content: text });
    // The relay may echo the event on the live subscription before OK arrives: then it is already stored.
    const m = this.store.message(ev) ?? this.store.get(ev.id);
    if (!m) throw new Error("Buzz hat die Nachricht nicht bestätigt");
    this.push(m);
    return m;
  }

  async edit(id: string, text: string) {
    const relay = this.asUser();
    const m = this.store.get(id);
    if (!m || m.pubkey !== this.user) throw new Error("only your own messages can be edited");
    await relay.publish({ kind: 40003, created_at: now(), tags: [["h", m.ch], ["e", id]], content: text.trim() });
  }

  /** Alex's own message with his key; one of Jeff's with Jeff's key (Alex clicked it, it only removes). */
  async remove(id: string) {
    const m = this.store.get(id);
    if (!m || (m.pubkey !== this.user && m.pubkey !== this.me)) throw new Error("only your own or Jeff's messages can be deleted");
    const relay = m.pubkey === this.me ? this.jeffRelay : this.asUser();
    await relay.publish({ kind: 5, created_at: now(), tags: [["h", m.ch], ["e", id]], content: "" });
  }

  /** Alex's reaction: a toggle. The same emoji again takes his reaction back (kind 5 on the reaction). */
  async react(target: string, emoji: string) {
    const m = this.store.get(target);
    if (!m) throw new Error("unknown message");
    const relay = this.asUser();
    const mine = this.user ? this.store.reactionOf(target, emoji, this.user) : undefined;
    if (mine) await relay.publish({ kind: 5, created_at: now(), tags: [["h", m.ch], ["e", mine]], content: "" });
    else {
      // A community emoji goes as ":code:" with its picture (NIP-30), as Buzz sends it.
      const code = /^:([a-z0-9_-]{1,64}):$/i.exec(emoji)?.[1]?.toLowerCase();
      const url = code ? this.store.emojiDirectory()[code] : undefined;
      if (code && !url) throw new HttpError(400, "unbekanntes Emoji");
      await relay.publish({ kind: 7, created_at: now(), tags: [["h", m.ch], ["e", target], ["p", m.pubkey], ...(code ? [["emoji", code, url!]] : [])], content: code ? `:${code}:` : emoji });
    }
  }

  /** One of Alex's thread-follows slots (his own key, NIP-44 to himself). Keeps the newest event per slot; one
   *  Jeff cannot read stays known as unreadable, so Jeff never writes over it. True if the choices changed. */
  private takeFollows(ev: Event, apply: boolean): boolean {
    const coord = followCoordinate(ev);
    if (!coord || !this.userSk || ev.pubkey !== this.user) return false;
    const old = this.followHeads.get(coord);
    if (old && (old.ev.created_at > ev.created_at || old.ev.id === ev.id)) return false;
    let payload: FollowPayload | null = null;
    try {
      payload = parseFollowPayload(JSON.parse(nip44.v2.decrypt(ev.content, nip44.v2.utils.getConversationKey(this.userSk, this.user))));
    } catch {
      payload = null;
    }
    this.followHeads.set(coord, { ev, payload });
    return apply ? this.applyFollows() : true;
  }

  /** The newest choice per thread over all of Alex's slots, into the store (keys "<channel>:<root>" → root). */
  private applyFollows(): boolean {
    const merged = mergeFollowSlots([...this.followHeads.values()].flatMap((h) => (h.payload ? [h.payload.threads] : [])));
    const next = new Map([...merged].map(([k, v]) => [k.slice(k.indexOf(":") + 1), v]));
    const same = next.size === this.store.followChoices.size && [...next].every(([k, v]) => this.store.followChoices.get(k)?.follow === v.follow && this.store.followChoices.get(k)?.at === v.at);
    this.store.followChoices = next;
    return !same;
  }

  /** Follow or unfollow a thread, on Alex's click: at once in Jeff, and in Buzz through Jeff's own thread-follows
   *  slot (read fresh first; unknown fields kept; an unreadable slot is not written but reported). */
  async follow(root: string, on: boolean): Promise<{ root: string; followed: boolean; synced: boolean; note?: string }> {
    const m = this.store.get(root);
    if (!m) throw new HttpError(404, "unknown message");
    const id = m.root ?? m.id;
    if (on) this.store.follows.add(id);
    else this.store.follows.delete(id);
    followSlot.update((v) => (v[this.info.id] = [...this.store.follows]));
    let synced = false;
    let note: string | undefined;
    if (this.userSk && this.user) {
      try {
        await this.publishFollow(m.ch, id, on);
        synced = true;
      } catch (e) {
        note = (e as Error).message;
        // Jeff's choice still counts here, newer than any synced one.
        this.store.followChoices.set(id, { follow: on, at: Math.max(now(), (this.store.followChoices.get(id)?.at ?? 0) + 1) });
      }
    }
    publish({ t: "buzz.read", community: this.info.id });
    return { root: id, followed: on, synced, ...(note ? { note } : {}) };
  }

  private async publishFollow(ch: string, root: string, on: boolean) {
    const sk = this.userSk!;
    const me = this.user!;
    const v = followSync.value;
    const coord = `thread-follows:${v.slot}`;
    // The newest state of Jeff's slot from the relay, not from memory.
    const got = await this.relay.query([{ kinds: [30078], authors: [me], "#d": [coord], limit: 10 }]);
    for (const ev of got) this.takeFollows(ev, false);
    const head = this.followHeads.get(coord);
    if (head && !head.payload) throw new Error("Buzz-Folgen: Jeffs Eintrag hat ein unbekanntes Format. Jeff schreibt nichts, nur hier gefolgt.");
    // Before Jeff's first write in Buzz: every slot as it is, raw, outside the repo.
    if (!followSync.value.saved[this.info.id]) {
      const all = await this.relay.query([{ kinds: [30078], authors: [me], "#t": [FOLLOW_TAG], limit: 200 }]);
      const dir = dataPath("buzz-follows-backup");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(`${dir}/${this.info.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(all, null, 1), { mode: 0o600 });
      followSync.update((x) => (x.saved[this.info.id] = true));
    }
    const prev = head?.payload ?? { clientId: v.client, threads: {} };
    const key = followKey(ch, root);
    const newest = this.store.followChoices.get(root)?.at ?? 0;
    const at = Math.max(now(), newest + 1, (prev.threads[key]?.at ?? 0) + 1);
    const payload: FollowPayload = { ...prev, threads: { ...prev.threads, [key]: { ...prev.threads[key], follow: on, at } } };
    const text = followPlaintext(payload);
    if (Buffer.byteLength(text) > FOLLOW_PLAINTEXT_BYTES) throw new Error("Buzz-Folgen: Jeffs Eintrag ist voll. Nur hier gefolgt.");
    const created = Math.max(now(), (v.last[this.info.id] ?? 0) + 1, (head?.ev.created_at ?? 0) + 1);
    const ev = finalizeEvent({ kind: 30078, created_at: created, tags: [["d", coord], ["t", FOLLOW_TAG]], content: nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(sk, me)) }, sk);
    await this.relay.publishSigned(ev);
    followSync.update((x) => (x.last[this.info.id] = created));
    this.followHeads.set(coord, { ev, payload });
    this.applyFollows();
  }

  /** The community's emoji for the pickers and the text (code → picture). */
  emoji() {
    return Object.entries(this.store.emojiDirectory()).map(([code, url]) => ({ code, url }));
  }

  /** Buzz's Activity for Alex (activity.ts), shaped for the page. */
  activity(days = 30) {
    const u = this.user ?? userPubkey();
    if (!u) return [];
    const chName = (id: string) => {
      const ch = this.store.channels.get(id);
      if (!ch) return id.slice(0, 8);
      return ch.dm ? ch.members.filter((p) => p !== u).map((p) => this.store.people.get(p)?.name ?? p.slice(0, 8)).join(", ") || ch.name : ch.name;
    };
    const who = (pk: string) => {
      const p = this.store.people.get(pk);
      return { pubkey: pk, name: p?.name ?? pk.slice(0, 8), picture: p?.picture, bot: p?.bot ?? false };
    };
    return activityFor(this.store, u, now() - days * DAY).map((r) => ({
      key: r.key,
      kind: r.kind,
      community: this.info.id,
      ch: r.ch,
      channel: chName(r.ch),
      dm: this.store.channels.get(r.ch)?.dm ?? false,
      at: r.at,
      root: r.root,
      unread: r.unread,
      more: r.more,
      others: r.others.slice(0, 3).map(who),
      msg: this.view(r.msg),
      ...(r.emoji ? { emoji: r.emoji, by: r.by!.map(who) } : {}),
      // A thread row, or a reply's row: whether Alex follows it now (Buzz's menu shows Follow or Unfollow).
      ...(r.root || r.kind === "thread" ? { following: following(this.store, r.root ?? r.msg.id, u) } : {}),
    }));
  }

  /** Buzz's own link to one message (message-copy.ts, buzz-links.ts): https://<relay host>/open/message?channel=…&id=…
   *  [&thread=<root>], which opens it in Buzz Desktop, mobile or the web. */
  link(id: string) {
    const m = this.store.get(id);
    if (!m) throw new HttpError(404, "unknown message");
    const origin = new URL(this.info.relay.replace(/^ws/, "http")).origin.replace(/^http:/, "https:");
    return `${origin}/open/message?${new URLSearchParams({ channel: m.ch, id: m.id, ...(m.root ? { thread: m.root } : {}) })}`;
  }

  /** Alex is typing here (Buzz kind 20002): at most one event per place every 3 s, only with his key, never
   *  the text. Failures are dropped, as Buzz gives up after 1 s. */
  async typing(channel: string, root: string | null) {
    if (!this.userRelay || !this.store.channels.has(channel)) return;
    const place = `${channel}:${root ?? ""}`;
    const t = Date.now();
    if (t - (this.typed.get(place) ?? 0) < TYPING_THROTTLE_MS) return;
    this.typed.set(place, t);
    const top = root ? (this.store.get(root)?.root ?? root) : null;
    await Promise.race([this.userRelay.publish({ ...typingTemplate(channel, top), created_at: now() }).catch(() => {}), new Promise((r) => setTimeout(r, 1000).unref?.())]);
  }

  /** Pin or unpin as Alex (Buzz NIP-PM: kind 40010/40011, h + e). The relay re-signs the list; the live list
   *  shows the change. A relay that refuses the kind does not take pins: the item goes away. */
  async pin(id: string, on: boolean) {
    const m = this.store.get(id);
    if (!m) throw new HttpError(404, "unknown message");
    if (!this.pins) throw new HttpError(409, "Diese Community nimmt keine Pins an.");
    const relay = this.asUser();
    try {
      await relay.publish({ ...pinCommand(m.ch, id, on), created_at: now() });
    } catch (e) {
      const why = refusedPin(String((e as Error).message ?? e));
      if (why?.unsupported) (this.pins = false), publish({ t: "buzz.status", status: buzzStatus() });
      throw why ? new HttpError(409, why.text) : e;
    }
  }

  /** The pinned messages of a channel, newest pin first (those Jeff holds; older ones are asked for). */
  async pinnedIn(channel: string) {
    const ids = this.store.pins.get(channel) ?? [];
    const missing = ids.filter((x) => !this.store.get(x));
    if (missing.length) {
      (await this.relay.query([{ kinds: MESSAGE_KINDS, ids: missing, limit: missing.length }]).catch(() => [])).forEach((ev) => this.store.message(ev));
      await this.loadPeople();
    }
    return ids.map((x) => this.store.get(x)).filter((m): m is Msg => !!m && !m.deleted);
  }

  // ---- Channels and DMs as Buzz writes them (channels.ts): only on Alex's click, re-read before and after ----

  /** The relay-signed state of one channel, read fresh. */
  async channelState(id: string): Promise<ChannelState | null> {
    const evs = await this.relay.query([{ kinds: [39000, 39001, 39002], "#d": [id], ...(this.relaySelf ? { authors: [this.relaySelf] } : {}), limit: 10 }], 8000);
    return channelState(id, evs, this.relaySelf);
  }

  /** Re-read until the relay shows the change (Buzz: 0/250/750/1500 ms, then a little longer for a slow relay). */
  private async confirm(action: Parameters<typeof confirmed>[0], id: string, me: string): Promise<ChannelState | null> {
    let st: ChannelState | null = null;
    for (const wait of [0, 250, 500, 750, 1500, 2500]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      st = await this.channelState(id);
      if (confirmed(action, st, me)) return st;
    }
    throw new HttpError(504, "Das Relay hat den Befehl angenommen, die Änderung ist aber noch nicht bestätigt.");
  }

  private async command(t: EventTemplate): Promise<string> {
    try {
      return (await this.asUser().publishAnswered({ ...t, created_at: now() })).message;
    } catch (e) {
      // Buzz transport.ts: the relay's reason without its NIP-01 prefix, first letter up.
      const why = String((e as Error).message ?? e).replace(/^[a-z-]+:\s*/, "");
      throw new HttpError(409, why ? why[0].toUpperCase() + why.slice(1) : "Das Relay hat den Befehl abgelehnt.");
    }
  }

  /** Take a channel from the confirmed state into the store, follow it, and tell the clients. */
  private takeChannel(st: ChannelState) {
    this.store.channelState(st);
    if (!this.followed.has(st.id)) void this.addChannel(st.id).catch(() => {});
    else publish({ t: "buzz.channels", community: this.info.id });
  }

  /** New channel (Buzz CreateChannelDialog): open or private, with an optional description. Returns its id. */
  async createChannel(o: { name: string; about?: string; priv: boolean }): Promise<string> {
    const me = this.asUser() && this.user!;
    if (!this.groups) throw new HttpError(409, "Diese Community kann noch keine Kanäle anlegen.");
    const name = channelName(o.name);
    if (!name) throw new HttpError(400, NAME_RULE);
    if (!aboutOk(o.about)) throw new HttpError(400, ABOUT_RULE);
    const t = createTemplate({ name, about: o.about, priv: o.priv });
    const { id, ...tpl } = t;
    await this.command(tpl);
    this.takeChannel((await this.confirm("create", id, me))!);
    return id;
  }

  /** Join, leave, archive, unarchive (Buzz ChannelLifecycleActions): the rules on fresh state first. */
  async lifecycle(action: "join" | "leave" | "archive" | "unarchive", id: string): Promise<void> {
    const me = this.asUser() && this.user!;
    const why = lifecycleRefusal(action, await this.channelState(id), me);
    if (why) throw new HttpError(409, why);
    await this.command(lifecycleTemplate(action, id));
    const st = await this.confirm(action, id, me);
    if (action === "leave") return (this.store.leave(id, me), publish({ t: "buzz.channels", community: this.info.id }));
    if (st) this.takeChannel(st);
  }

  /** Name and description (Buzz ChannelDetailsEditor): owners and admins of a channel that is not archived. */
  async editDetails(id: string, o: { name: string; about: string }): Promise<void> {
    const me = this.asUser() && this.user!;
    const name = channelName(o.name);
    if (!name) throw new HttpError(400, NAME_RULE);
    if (!aboutOk(o.about)) throw new HttpError(400, ABOUT_RULE);
    const why = lifecycleRefusal("edit", await this.channelState(id), me);
    if (why) throw new HttpError(409, why);
    await this.command(detailsTemplate(id, name, o.about));
    for (const wait of [0, 250, 750, 1500, 2500]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const st = await this.channelState(id);
      if (st && st.name === name && st.about === o.about.trim()) return this.takeChannel(st);
    }
    throw new HttpError(504, "Die Änderung ist vielleicht gespeichert. Prüfe den Kanal, bevor du es nochmal versuchst.");
  }

  /** Details for the panel: the fresh relay state with Alex's role. */
  async details(id: string) {
    const st = await this.channelState(id);
    if (!st) throw new HttpError(404, "Diesen Kanal gibt es auf dem Relay nicht mehr.");
    const me = this.user ?? this.reader;
    return { ...st, role: st.roles[me] ?? (st.members.includes(me) ? "member" : null), canEdit: !lifecycleRefusal("edit", st, me), canArchive: !lifecycleRefusal(st.archived ? "unarchive" : "archive", st, me), canLeave: !lifecycleRefusal("leave", st, me) };
  }

  /** Open (or find) the DM with these people (Buzz NewMessage, kind 41010); the relay names the DM. */
  async openDm(people: string[]): Promise<string> {
    const me = this.asUser() && this.user!;
    let tpl: EventTemplate;
    try {
      tpl = dmTemplate(people, me);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    let message: string;
    try {
      message = await this.command(tpl);
    } catch (e) {
      const m = (e as Error).message;
      throw new HttpError(409, /at most 9 people/i.test(m) ? "Eine Direktnachricht fasst höchstens 9 Personen, Agenten nicht mitgezählt." : m || "Die Direktnachricht ließ sich nicht öffnen. Versuch es nochmal.");
    }
    const id = dmIdFrom(message);
    if (!id) throw new HttpError(502, "Die Direktnachricht ließ sich nicht öffnen. Versuch es nochmal.");
    const named = tpl.tags.filter((t) => t[0] === "p").map((t) => t[1]);
    for (const wait of [0, 250, 750, 1500, 2500]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const st = await this.channelState(id);
      if (st && st.dm && !st.archived && [me, ...named].every((p) => st.members.includes(p))) return (this.takeChannel(st), id);
    }
    throw new HttpError(504, "Wer in der Unterhaltung ist, ließ sich nicht bestätigen. Versuch es nochmal.");
  }

  /** Open channels Alex is not in (Buzz discovery.ts openMetadata): public, not a DM, not archived. */
  openChannels() {
    const me = this.user ?? this.reader;
    return [...this.store.channels.values()].filter((c) => !c.dm && !c.priv && !c.archived && !c.members.includes(me)).map((c) => ({ id: c.id, name: c.name, about: c.about, members: c.members.length }));
  }

  /** People for a new message: those Jeff knows, then the relay's profile search (Buzz people-rank.ts bands:
   *  a 1:1 DM, any DM, a shared channel, the rest; within a band equal, then prefix, then a later word). */
  async people(q: string): Promise<{ pubkey: string; name: string; picture?: string; bot: boolean }[]> {
    const me = this.user ?? this.reader;
    const needle = q.trim().toLowerCase();
    if (needle.length >= 2 && needle.length <= 100) {
      const found = await this.relay.query([{ kinds: [0], search: needle, search_mode: "prefix", limit: 20 } as Filter], 5000).catch(() => []);
      found.forEach((ev) => this.store.profile(ev));
    }
    const dms = [...this.store.channels.values()].filter((c) => c.dm && c.members.includes(me));
    const band = (pk: string) => (dms.some((c) => c.members.length === 2 && c.members.includes(pk)) ? 0 : dms.some((c) => c.members.includes(pk)) ? 1 : [...this.store.channels.values()].some((c) => !c.dm && c.members.includes(me) && c.members.includes(pk)) ? 3 : 4);
    const rank = (name: string) => {
      const n = name.toLowerCase();
      if (!needle) return 0;
      if (n === needle) return 0;
      if (n.startsWith(needle)) return 1;
      if (n.split(/[\s._-]+/).some((w) => w.startsWith(needle))) return 2;
      return n.includes(needle) ? 5 : -1;
    };
    return [...this.store.people.entries()]
      .filter(([pk, p]) => pk !== me && pk !== this.me && !!p.name)
      .map(([pk, p]) => ({ pk, p, r: rank(p.name!), b: band(pk) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.b * 10 + a.r - (b.b * 10 + b.r) || a.p.name!.localeCompare(b.p.name!, "de"))
      .slice(0, 20)
      .map(({ pk, p }) => ({ pubkey: pk, name: p.name!, picture: p.picture, bot: !!p.bot }));
  }

  /** The channel's saved Canvas, read only: the newest kind 40100 carrying the channel's h tag, as Buzz's
   *  canvas-panel.tsx reads it. Null when there is none or it is empty. */
  /** Alex's status as Buzz sets it (relay/user-status.ts save): his current one is read first, the new one is dated
   *  after it; one short line (100 characters), an emoji, an optional expiration in the future. Empty text and
   *  emoji clears it. */
  async setStatus(text: string, emoji: string, expiresAt: number | null) {
    const relay = this.asUser();
    text = text.trim();
    emoji = emoji.trim();
    if (text.length > 100 || emoji.length > 100 || /[\r\n]/.test(text + emoji)) throw new HttpError(400, "Der Status ist eine kurze Zeile (höchstens 100 Zeichen).");
    const exp = text || emoji ? expiresAt : null;
    if (exp !== null && (!Number.isSafeInteger(exp) || exp <= now())) throw new HttpError(400, "Wähle einen Ablauf in der Zukunft.");
    const [cur] = await relay.query([{ kinds: [30315], "#d": ["general"], authors: [this.user!], limit: 1 }], 6000);
    if (cur) this.store.status(cur);
    const at = Math.max(now(), (cur?.created_at ?? 0) + 1);
    if (at > now() + 300) throw new HttpError(409, "Dein aktueller Status ist zu weit in der Zukunft datiert. Prüfe die Uhren deiner Geräte.");
    const url = emoji && this.store.statuses.get(this.user!)?.emoji === emoji ? this.store.statuses.get(this.user!)?.emojiUrl : undefined;
    const ev = await relay.publish({ kind: 30315, created_at: at, content: text, tags: [["d", "general"], ...(emoji ? [url ? ["emoji", emoji, url] : ["emoji", emoji]] : []), ...(exp !== null ? [["expiration", String(exp)]] : [])] });
    this.store.status(ev);
    publish({ t: "buzz.people", community: this.info.id });
    return { ok: true };
  }

  /** The channel's Canvas: its selected version (none: id null, empty content) and whether Alex may edit it. */
  async canvas(channel: string): Promise<{ id: string | null; content: string; at: number; by: string; canWrite: boolean }> {
    if (!this.store.channels.has(channel)) throw new HttpError(404, "Kanal unbekannt");
    const ev = await this.canvasHead(channel).catch(() => undefined);
    return { id: ev?.id ?? null, content: ev?.content ?? "", at: ev?.created_at ?? 0, by: ev ? (this.store.people.get(ev.pubkey)?.name ?? ev.pubkey.slice(0, 8)) : "", canWrite: this.canvasWritable(channel) };
  }

  /** The channel's selected Canvas (Buzz selectedHead: newest, then lowest id), one h tag naming this channel. */
  private async canvasHead(channel: string, relay: Relay = this.relay) {
    const evs = await relay.query([{ kinds: [40100], "#h": [channel], limit: 1 }], 6000);
    return evs.filter((e) => isChannelCanvas(e, channel)).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
  }

  /** Buzz canWrite for Canvas: Alex's key, a member of a channel that is not archived (no Canvas in DMs). */
  private canvasWritable(channel: string) {
    const ch = this.store.channels.get(channel);
    return !!this.userRelay && !!ch && !ch.dm && !ch.archived && !!this.user && ch.members.includes(this.user);
  }

  /** Buzz CanvasHistory: the channel's saved versions, newest first (one page of 50). */
  async canvasHistory(channel: string) {
    if (!this.store.channels.has(channel)) throw new HttpError(404, "Kanal unbekannt");
    const evs = await this.relay.query([{ kinds: [40100], "#h": [channel], limit: 50 }], 8000);
    return [...new Map(evs.filter((e) => isChannelCanvas(e, channel)).map((e) => [e.id, e])).values()]
      .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))
      .map((e) => ({ id: e.id, content: e.content, at: e.created_at, by: this.store.people.get(e.pubkey)?.name ?? e.pubkey.slice(0, 8), unapproved: e.tags.some((t) => t[0] === "canvas-instructions") || undefined }));
  }

  /** Save the Canvas as Alex the way Buzz does (channel-templates/capability.ts save): the relay's head is read
   *  first and must still be the one the draft began from (`expected`), else nothing is written and the draft
   *  stays; at most 256 KiB; ["expected-revision", head or "none"]. A restore names the version it brings back:
   *  one Alex did not write himself keeps Buzz's "unapproved" mark for agent instructions. */
  async canvasSave(channel: string, content: string, expected: string | null, restoreFrom?: string) {
    if (!this.store.channels.has(channel)) throw new HttpError(404, "Kanal unbekannt");
    if (!this.canvasWritable(channel)) throw new HttpError(403, "Den Canvas dieses Kanals kann Alex nicht bearbeiten.");
    const relay = this.asUser();
    if (Buffer.byteLength(content) > 256 * 1024) throw new HttpError(400, "Der Canvas darf höchstens 256 KiB groß sein.");
    let unapproved = false;
    if (restoreFrom) {
      const [src] = await relay.query([{ ids: [restoreFrom], kinds: [40100] }], 6000);
      if (!src || !isChannelCanvas(src, channel) || src.content !== content) throw new HttpError(400, "Diese Version gibt es nicht.");
      unapproved = src.pubkey !== this.user || src.tags.some((t) => t[0] === "canvas-instructions");
    }
    const head = await this.canvasHead(channel, relay);
    if ((head?.id ?? null) !== expected) throw new HttpError(409, "Der Canvas wurde inzwischen geändert. Dein Entwurf bleibt; übernimm, was du behalten willst, und lade dann neu.");
    if (head && head.created_at >= now()) throw new HttpError(409, "Bitte eine Sekunde warten, dann erneut speichern.");
    const ev = await relay.publish({ kind: 40100, created_at: now(), tags: [["h", channel], ["expected-revision", expected ?? "none"], ...(unapproved ? [["canvas-instructions", "unapproved"]] : [])], content });
    const sel = await this.canvasHead(channel, relay).catch(() => undefined);
    if (sel && sel.id !== ev.id) throw new HttpError(409, "Gespeichert, aber ein anderer Canvas ist ausgewählt. Dein Entwurf bleibt; lade den aktuellen.");
    return { id: ev.id, at: ev.created_at };
  }

  /** Forward a message into another conversation as Alex, the way Buzz does (forward.ts): note, quoted copy and
   *  the buzz:forward snapshot. Files on Buzz's own store would have to be uploaded again, which Buzz does
   *  and Jeff does not yet: such a message is refused with Buzz's words. */
  async forward(id: string, target: string, note: string): Promise<Msg> {
    const relay = this.asUser();
    const src = this.store.get(id);
    const ch = this.store.channels.get(target);
    if (!src || src.deleted) throw new HttpError(404, "unknown message");
    if (!ch || !this.user || !ch.members.includes(this.user)) throw new HttpError(400, "In dieses Gespräch kann Jeff nicht weiterleiten.");
    if (note.length > 4096) throw new HttpError(400, "Die Notiz ist zu lang (höchstens 4096 Zeichen).");
    const host = new URL(this.info.relay.replace(/^ws/, "http")).host;
    const snapshot: ForwardSnapshot = src.forward
      ? { id: src.forward.id, channelId: src.forward.ch, authorId: src.forward.author, authorName: src.forward.name, createdAt: src.forward.at, content: src.forward.text, ...(src.forward.workflow ? { workflow: true } : {}) }
      : { id: src.id, channelId: src.ch, authorId: src.pubkey, authorName: (this.store.people.get(src.pubkey)?.name ?? src.pubkey.slice(0, 8)).slice(0, 500), createdAt: src.at, content: src.text };
    if (snapshot.content.includes(`//${host}/`)) throw new HttpError(400, "Diese Nachricht hat einen Anhang, der sich nicht weiterleiten lässt. Kopiere stattdessen ihren Link.");
    const ev = await relay.publish({ kind: 9, created_at: now(), tags: [["h", target], forwardTag(snapshot)], content: forwardBody(snapshot, note) });
    const m = this.store.message(ev) ?? this.store.get(ev.id);
    if (!m) throw new Error("Buzz hat die Nachricht nicht bestätigt");
    this.push(m);
    return m;
  }

  /** Older history of one channel (the initial load keeps the most recent part only). */
  async more(channel: string, before: number) {
    const evs = await this.relay.query([{ kinds: MESSAGE_KINDS, "#h": [channel], until: before - 1, limit: 200 } as Filter]);
    evs.forEach((ev) => this.store.message(ev));
    await this.loadPeople();
    return evs.length;
  }
}

/** Every new message that arrives live (not the initial load), in any community. */
const messageFns: ((c: BuzzCommunity, m: Msg) => void)[] = [];
export const onBuzzMessage = (fn: (c: BuzzCommunity, m: Msg) => void) => void messageFns.push(fn);
/** After each (re)load of a community: what arrived while Jeff was away is in the store, not in onBuzzMessage. */
const loadedFns: ((c: BuzzCommunity) => void)[] = [];
export const onBuzzLoaded = (fn: (c: BuzzCommunity) => void) => void loadedFns.push(fn);

const communities = new Map<string, BuzzCommunity>();
let keyMissing = false;

export function startBuzz() {
  const sk = loadKey(config().buzz.keyEnv);
  if (!sk) {
    keyMissing = config().buzz.communities.length > 0;
    if (keyMissing) console.warn(`[buzz] no key in ${config().buzz.keyEnv}: Buzz is off`);
    return;
  }
  const userSk = loadUserKey();
  for (const info of config().buzz.communities) {
    const c = new BuzzCommunity(info, sk, userSk);
    communities.set(info.id, c);
    c.relay.start().catch((e) => console.warn(`[buzz] ${info.id}: ${e.message}`));
  }
}

/** A Buzz key that arrived late (1Password retry after a reboot): start Buzz if it was off, or start it
 *  again with Alex's key if it ran read-only without it. Nothing happens when nothing would change. */
export function restartBuzz() {
  const running = allCommunities();
  if (running.length && running.every((c) => c.user)) return;
  for (const c of running) c.stop();
  communities.clear();
  keyMissing = false;
  startBuzz();
  publish({ t: "buzz.status", status: buzzStatus() });
}

export function community(id: string) {
  const c = communities.get(id);
  if (!c) throw new Error(`unknown Buzz community ${id}`);
  return c;
}

export const allCommunities = () => [...communities.values()];

export function buzzStatus() {
  return {
    keyMissing,
    communities: allCommunities().map((c) => ({ id: c.info.id, label: c.info.label, online: c.relay.online, loaded: c.loaded, pins: c.pins, groups: c.groups, error: c.relay.lastError, me: c.me, user: c.user, userName: c.user ? (c.store.people.get(c.user)?.name ?? null) : null })),
  };
}

onHello(() => ({ t: "buzz.status", status: buzzStatus() }));

/** Lowercase without accents, as Buzz's search folds names. */
const fold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Jeff's own reading of the text part: every word or "phrase" must appear (a word as the start of a word),
 *  a -word must not; OR between words is ignored (all must match). */
function searchTerms(text: string): (body: string) => boolean {
  const need: RegExp[] = [];
  const not: RegExp[] = [];
  const esc = (w: string) => fold(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split('"');
  let neg = false;
  parts.forEach((part, i) => {
    if (i % 2) {
      if (part.trim()) (neg ? not : need).push(new RegExp(esc(part.trim())));
      neg = false;
      return;
    }
    for (const w of part.split(/\s+/)) {
      if (!w) continue;
      if (w === "-") {
        neg = true;
        continue;
      }
      const minus = (w.match(/^-*/)?.[0].length ?? 0) + Number(neg);
      neg = false;
      const word = w.replace(/^-+/, "");
      if (!/[\p{L}\p{N}]/u.test(word) || (!(minus % 2) && word.toLowerCase() === "or")) continue;
      (minus % 2 ? not : need).push(new RegExp(`(^|[^\\p{L}\\p{N}])${esc(word)}`, "u"));
    }
  });
  return (body) => {
    const b = fold(body);
    return need.every((r) => r.test(b)) && !not.some((r) => r.test(b));
  };
}
