// Buzz for Jeff: one Relay + one BuzzStore per community, loaded once and then followed live.
// New and changed messages go out on the live stream (buzz.msg, buzz.react, buzz.status).
// Two keys, both from 1Password, neither leaves this process:
//  - Alex's own (JEFF_BUZZ_USER_KEY, the account in config user.buzz) reads: Jeff's Buzz pages and the
//    Eingang show what Alex sees (all his DMs and mentions, not only those Jeff is in). It also signs
//    everything Alex does on those pages: send, edit, delete, react, and only on his click.
//  - Jeff's (JEFF_BUZZ_KEY) is the reader only while Alex's key is missing (then nothing can be sent),
//    and removes Jeff's own messages when Alex clicks delete on one. Jeff never posts on his own.
import type { Event } from "nostr-tools/pure";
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
import { BuzzSidebar, COORDINATES as SIDEBAR_COORDS, isSidebarCoordinate } from "./sidebar/sync.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dataPath } from "../core/config.ts";

const MESSAGE_KINDS = [9];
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
  /** Alex's own connection and pubkey; null when his key is missing (then nothing can be sent). */
  readonly userRelay: Relay | null;
  readonly user: string | null;
  loaded = false;
  /** Alex's sidebar order, the same records Buzz Desktop reads and writes (sidebar/sync.ts). Null without his key. */
  readonly sidebar: BuzzSidebar | null;
  private sidebarTimer: ReturnType<typeof setTimeout> | null = null;
  private catchUpTimer: ReturnType<typeof setInterval> | null = null;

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
    if (this.user) {
      const rs = await this.relay.query([{ kinds: [30078], authors: [this.user], "#t": ["read-state"], since: now() - 7 * DAY, limit: 500 }]);
      rs.forEach((ev) => this.mergeReadState(ev));
      this.store.mergeRead(readSlot.value.ctx[this.info.id] ?? {});
    }
    this.store.follows = new Set(followSlot.value[this.info.id] ?? []);
    await this.sidebar?.load();
    this.loaded = true;
    for (const f of loadedFns) f(this);
    // Everything new from here on, in every channel we can see.
    this.followed = new Set(ids);
    this.relay.follow([{ kinds: [...MESSAGE_KINDS, ...SIDE_KINDS], "#h": ids, since: now() - 5 }, { kinds: [39000, 39002], since: now() - 5 }, ...(this.user ? [{ kinds: [30078], authors: [this.user], "#t": ["read-state"], since: now() - 5 }, { kinds: [30078], authors: [this.user], "#d": [...SIDEBAR_COORDS, ...(this.sidebar?.soloCoordinate ? [this.sidebar.soloCoordinate] : [])], since: now() - 5 }] : [])], (ev) => this.live(ev));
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

  private live(ev: Event) {
    const s = this.store;
    if (ev.kind === 30315) return void s.status(ev);
    if (ev.kind === 30078) {
      // Alex changed his sidebar order (in Buzz Desktop, on the phone or here): read it again, once per burst.
      const d = ev.tags.find((t) => t[0] === "d")?.[1] ?? "";
      if (this.sidebar && ev.pubkey === this.user && (isSidebarCoordinate(d) || d === this.sidebar.soloCoordinate)) {
        if (this.sidebarTimer) clearTimeout(this.sidebarTimer);
        this.sidebarTimer = setTimeout(() => void this.sidebar!.load(), 300);
        return;
      }
      if (this.mergeReadState(ev)) publish({ t: "buzz.read", community: this.info.id });
      return;
    }
    if (ev.kind === 39000 || ev.kind === 39002) {
      if (ev.kind === 39000) s.channelMeta(ev);
      else s.channelMembers(ev);
      const id = ev.tags.find((t) => t[0] === "d")?.[1];
      if (id && s.channels.has(id) && !this.followed.has(id)) void this.addChannel(id).catch(() => {});
      return;
    }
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

  /** A channel that appeared after the load (a new DM, say): its recent messages, then a live subscription
   *  of its own (the first one only names the channels known at load). */
  private async addChannel(id: string) {
    this.followed.add(id);
    const [members, msgs] = await Promise.all([this.relay.query([{ kinds: [39002], "#d": [id], limit: 5 }]), this.relay.query([{ kinds: MESSAGE_KINDS, "#h": [id], limit: 300 }])]);
    members.forEach((ev) => this.store.channelMembers(ev));
    msgs.sort((a, b) => a.created_at - b.created_at).forEach((ev) => this.store.message(ev));
    await this.loadPeople();
    this.relay.follow([{ kinds: [...MESSAGE_KINDS, ...SIDE_KINDS], "#h": [id], since: now() - 5 }], (ev) => this.live(ev));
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
    if (o.root) this.markRead({ ["thread:" + o.root]: Math.max(t, this.store.threadNewest(o.root)) });
    else if (o.msg) this.markRead({ ["msg:" + o.msg]: Math.max(t, this.store.get(o.msg)?.at ?? 0) });
    else if (o.channel) this.markRead({ [o.channel]: Math.max(t, this.store.newestAt(o.channel)) });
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
    return { ...m, from: p?.name ?? m.pubkey.slice(0, 8), picture: p?.picture, bot: p?.bot ?? false, mine: !!this.user && m.pubkey === this.user, jeff: m.pubkey === this.me, reactions: this.store.reactionsOf(m.id), followed: this.store.follows.has(m.id) || undefined };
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
  async send(channel: string, text: string, root?: string, files: BuzzFile[] = []): Promise<Msg> {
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
    else await relay.publish({ kind: 7, created_at: now(), tags: [["h", m.ch], ["e", target], ["p", m.pubkey]], content: emoji });
  }

  /** Follow a thread in Jeff (local to Jeff, not a Buzz setting): its new replies wait in the Eingang. */
  follow(root: string, on: boolean) {
    const m = this.store.get(root);
    if (!m) throw new HttpError(404, "unknown message");
    const id = m.root ?? m.id;
    if (on) this.store.follows.add(id);
    else this.store.follows.delete(id);
    followSlot.update((v) => (v[this.info.id] = [...this.store.follows]));
    publish({ t: "buzz.read", community: this.info.id });
    return { root: id, followed: on };
  }

  /** A link to one message that any Nostr client resolves: nostr:nevent with the relay as hint. */
  link(id: string) {
    const m = this.store.get(id);
    if (!m) throw new HttpError(404, "unknown message");
    return "nostr:" + nip19.neventEncode({ id, relays: [this.info.relay], author: m.pubkey, kind: 9 });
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
    communities: allCommunities().map((c) => ({ id: c.info.id, label: c.info.label, online: c.relay.online, loaded: c.loaded, error: c.relay.lastError, me: c.me, user: c.user, userName: c.user ? (c.store.people.get(c.user)?.name ?? null) : null })),
  };
}

onHello(() => ({ t: "buzz.status", status: buzzStatus() }));
