// Buzz for Jeff: one Relay + one BuzzStore per community, loaded once and then followed live.
// New and changed messages go out on the live stream (buzz.msg, buzz.react, buzz.status).
// Two keys, both from 1Password, neither leaves this process:
//  - Jeff's (JEFF_BUZZ_KEY) reads: channels, messages, profiles. It never signs anything Alex types.
//  - Alex's own (JEFF_BUZZ_USER_KEY, the account in config user.buzz) signs everything Alex does on
//    Jeff's Buzz pages: send, edit, delete, react. Without it those are refused; there is no fallback to Jeff.
import type { Event } from "nostr-tools/pure";
import { getPublicKey } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";
import { config, type Community } from "../core/config.ts";
import { onHello, publish } from "../core/live.ts";
import { HttpError } from "../core/http.ts";
import { Relay, now, type Filter } from "./relay.ts";
import { BuzzStore, type Msg } from "./store.ts";

const MESSAGE_KINDS = [9];
const SIDE_KINDS = [7, 5, 9005, 40003];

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
export class NoUserKey extends HttpError {
  constructor() {
    super(409, "Nicht gesendet: Jeff hat deinen eigenen Buzz-Schlüssel nicht. Er sendet nie als Jeff an deiner Stelle.");
  }
}

export class BuzzCommunity {
  readonly info: Community;
  readonly relay: Relay;
  readonly store = new BuzzStore();
  /** Jeff's pubkey (the reader). */
  readonly me: string;
  /** Alex's own connection and pubkey; null when his key is missing (then nothing can be sent). */
  readonly userRelay: Relay | null;
  readonly user: string | null;
  loaded = false;
  private catchUpTimer: ReturnType<typeof setInterval> | null = null;

  constructor(info: Community, sk: Uint8Array, userSk: Uint8Array | null) {
    this.info = info;
    this.me = getPublicKey(sk);
    this.user = userSk ? getPublicKey(userSk) : null;
    // Connects on the first write and authenticates as Alex; it only publishes, Jeff's connection reads.
    this.userRelay = userSk ? new Relay(info.relay, userSk) : null;
    this.relay = new Relay(info.relay, sk);
    this.relay.onConnect = () => this.load();
    this.relay.onStatus = () => publish({ t: "buzz.status", status: buzzStatus() });
  }

  /** Channels, members, recent messages, side events and profiles; then one live subscription. */
  private async load() {
    const s = this.store;
    const meta = await this.relay.query([{ kinds: [39000], limit: 1000 }]);
    meta.forEach((ev) => s.channelMeta(ev));
    const ids = [...s.channels.keys()];
    const [members, msgs] = await Promise.all([
      this.relay.query([{ kinds: [39002], "#d": ids, limit: 1000 }]),
      this.relay.query([{ kinds: MESSAGE_KINDS, "#h": ids, limit: 2000 }]),
    ]);
    members.forEach((ev) => s.channelMembers(ev));
    msgs.forEach((ev) => s.message(ev));
    const oldest = Math.min(now(), ...msgs.map((m) => m.created_at));
    const side = await this.relay.query([{ kinds: SIDE_KINDS, "#h": ids, since: oldest - 60, limit: 5000 }]);
    side.sort((a, b) => a.created_at - b.created_at).forEach((ev) => s.side(ev));
    await this.loadPeople();
    this.loaded = true;
    for (const f of loadedFns) f(this);
    // Everything new from here on, in every channel we can see.
    this.relay.follow([{ kinds: [...MESSAGE_KINDS, ...SIDE_KINDS], "#h": ids, since: now() - 5 }, { kinds: [39000, 39002], since: now() - 5 }], (ev) => this.live(ev));
    // Belt and braces: re-ask for the last minutes every minute; known ids are skipped.
    this.catchUpTimer ??= setInterval(() => this.catchUp().catch(() => {}), 60_000);
    this.catchUpTimer.unref?.();
    publish({ t: "buzz.status", status: buzzStatus() });
  }

  private async loadPeople(extra: string[] = []) {
    const missing = [...new Set([...this.store.unknownPeople(), ...extra])];
    if (!missing.length) return;
    const evs = await this.relay.query([{ kinds: [0], authors: missing, limit: 2000 }]);
    evs.sort((a, b) => a.created_at - b.created_at).forEach((ev) => this.store.profile(ev));
  }

  private live(ev: Event) {
    const s = this.store;
    if (ev.kind === 39000) return s.channelMeta(ev);
    if (ev.kind === 39002) return s.channelMembers(ev);
    if (ev.kind === 9) {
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
    return { ...m, from: p?.name ?? m.pubkey.slice(0, 8), picture: p?.picture, bot: p?.bot ?? false, mine: !!this.user && m.pubkey === this.user, jeff: m.pubkey === this.me, reactions: this.store.reactionsOf(m.id) };
  }

  /** Alex's connection, or NoUserKey. Never Jeff's: what Alex writes goes out under his own name or not at all. */
  private asUser(): Relay {
    if (!this.userRelay) throw new NoUserKey();
    return this.userRelay;
  }

  /** Posts as Alex (his own key). `root` makes it a reply in that thread (NIP-10 root + reply markers). */
  async send(channel: string, text: string, root?: string): Promise<Msg> {
    const relay = this.asUser();
    const ch = this.store.channels.get(channel);
    if (!ch) throw new Error(`unknown Buzz channel ${channel}`);
    text = text.trim();
    if (!text) throw new Error("empty message");
    const tags: string[][] = [["h", channel]];
    if (root) {
      const top = this.store.get(root)?.root ?? root;
      if (top === root) tags.push(["e", root, "", "root"]);
      else tags.push(["e", top, "", "root"], ["e", root, "", "reply"]);
    }
    // @Name in the text mentions that member (word boundary, case-insensitive), like Buzz Desktop.
    const low = text.toLowerCase();
    for (const pk of ch.members) {
      const name = this.store.people.get(pk)?.name?.trim().toLowerCase();
      if (!name || pk === this.user) continue;
      const i = low.indexOf("@" + name);
      if (i >= 0 && !/[\p{L}\p{N}_]/u.test(low[i + 1 + name.length] ?? "")) tags.push(["p", pk]);
    }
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
    const relay = m.pubkey === this.me ? this.relay : this.asUser();
    await relay.publish({ kind: 5, created_at: now(), tags: [["h", m.ch], ["e", id]], content: "" });
  }

  async react(target: string, emoji: string) {
    const m = this.store.get(target);
    if (!m) throw new Error("unknown message");
    await this.asUser().publish({ kind: 7, created_at: now(), tags: [["h", m.ch], ["e", target], ["p", m.pubkey]], content: emoji });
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

export function community(id: string) {
  const c = communities.get(id);
  if (!c) throw new Error(`unknown Buzz community ${id}`);
  return c;
}

export const allCommunities = () => [...communities.values()];

export function buzzStatus() {
  return {
    keyMissing,
    communities: allCommunities().map((c) => ({ id: c.info.id, label: c.info.label, online: c.relay.online, loaded: c.loaded, error: c.relay.lastError, me: c.me, user: c.user, userName: c.user ? (c.store.people.get(c.user)?.name ?? null) : null })),
  };
}

onHello(() => ({ t: "buzz.status", status: buzzStatus() }));
