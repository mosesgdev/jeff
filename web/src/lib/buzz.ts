// Buzz from the server's live store (server/buzz). Pages fetch a channel or thread once and then
// apply buzz.msg / buzz.react events from the live stream.
import type { Reply } from "./drafts.ts";
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive, type LiveEvent } from "./live.ts";

export type BuzzMsg = {
  id: string; ch: string; pubkey: string; at: number; text: string; root: string | null; mentions: string[]; refs?: string[];
  edited?: number; deleted?: boolean; from: string; picture?: string; bot: boolean; mine: boolean; jeff?: boolean;
  reactions: Record<string, string[]>; replies?: number;
  /** 40002 an agent's envelope, 40008 a diff (raw patch in text) */ kind?: 40002 | 40008;
  /** Buzz audience: "agents" quiet coordination, "details" read as a brief with "Mehr anzeigen" */ audience?: "agents" | "details";
  diff?: { file?: string; repo?: string; commit?: string; description?: string; truncated?: boolean };
  /** a thread reply also shown in the channel */ broadcast?: true;
  /** custom emoji the message names (:code: → picture) */ emoji?: Record<string, string>;
  /** marked by its signer as only its thread's title (Buzz thread-title): one line in the channel */ title?: "original" | "edit";
  /** Thread root in a channel: who replied (newest first, at most 4) and whether a reply is unread. */
  repliers?: string[]; replierCount?: number; threadUnread?: boolean;
  /** A thread root Alex follows in Jeff (new replies wait in the Eingang). */
  followed?: boolean;
  /** The attachments' imeta tags: pixel size ("1200x800"), type, bytes, file name. */
  files?: { url: string; dim?: string; m?: string; size?: number; name?: string }[];
  /** On the channel's pin list (signed by the relay). */
  pinned?: boolean;
  /** Saved in Buzz ("Merken", kind 30300): "dated" when the item has a due time. */
  saved?: "saved" | "dated";
  /** A forwarded copy (Buzz "buzz:forward"): the original's author, place and text; `text` above is the note. */
  forward?: { id: string; ch: string; author: string; name: string; at: number; text: string; picture?: string; chName?: string; chDm?: boolean; workflow?: boolean };
};
export type BuzzChannel = { id: string; name: string; dm: boolean; picture?: string; priv: boolean; member: boolean; /** topic (NIP-29 "about") */ about?: string; /** member keys */ members?: string[]; /** read only, off the sidebar */ archived?: boolean; /** Alex's role (39001) */ role?: "owner" | "admin" | "member"; lastAt: number; area: string | null; /** Someone else's messages not read yet (Buzz read state, all of Alex's clients). */ unread?: number; /** unread and waiting on Alex (a DM, a mention, a followed thread): Buzz's "needs you" */ needs?: boolean };
export type BuzzThreadSummary = { root: BuzzMsg; replies: number; lastAt: number; lastBy: string; people: string[] };
export type BuzzStatus = { keyMissing: boolean; communities: { id: string; label: string; online: boolean; loaded: boolean; /** the relay takes pins (NIP-CL, never refused) */ pins?: boolean; /** NIP-29: channels can be created */ groups?: boolean; error: string | null; me: string; user: string | null; userName: string | null }[] };

export const buzzStatus = () => get<BuzzStatus>("/api/buzz/status");
/** What waits for Alex in Buzz: DMs whose newest messages are someone else's, and @-mentions he has not answered. */
export type BuzzInboxEntry = { kind: "dm" | "mention" | "thread"; community: string; ch: string; channel: string; area: string | null; msgs: BuzzMsg[]; count: number; /** Jeff's reply draft (lib/drafts.ts). */ draft?: string; reply?: Reply };
export const buzzInbox = () => get<BuzzInboxEntry[]>("/api/buzz/inbox");
export const buzzChannels = () => get<{ community: string; label: string; channels: BuzzChannel[] }[]>("/api/buzz/channels");
/** The newest `limit` top-level messages; `newFrom` is the first one Alex has not read, `total` what the server holds. */
export const buzzChannel = (c: string, ch: string, limit = 80) => get<{ channel: BuzzChannel; messages: BuzzMsg[]; threads: BuzzThreadSummary[]; newFrom?: string | null; total?: number; /** pinned messages, null when the community takes no pins */ pins?: number | null }>(`/api/buzz/${encodeURIComponent(c)}/channel/${encodeURIComponent(ch)}?limit=${limit}`);
export const buzzThread = (c: string, root: string) => get<{ channel: BuzzChannel; messages: BuzzMsg[] }>(`/api/buzz/${encodeURIComponent(c)}/thread/${encodeURIComponent(root)}`);
/** A file in the relay's Blossom store, ready to go into a message (server/buzz/index.ts BuzzFile). */
export type BuzzFile = { url: string; type: string; size: number; sha256: string; name: string; dim?: string; blurhash?: string };
/** `who`: people picked in the composer (notified), named with "@." (not notified), and outside the channel to add first. */
export const buzzSend = (c: string, channel: string, text: string, root?: string, files?: BuzzFile[], broadcast?: boolean, who?: { mentions?: string[]; quiet?: string[]; add?: string[] }) =>
  post<BuzzMsg>(`/api/buzz/${encodeURIComponent(c)}/send`, { channel, text, root, files, ...(broadcast ? { broadcast: true } : {}), ...(who?.mentions?.length ? { mentions: who.mentions } : {}), ...(who?.quiet?.length ? { quiet: who.quiet } : {}), ...(who?.add?.length ? { add: who.add } : {}) });
/** Uploads a file to the relay as Alex; it goes into the next message (buzzSend's files). `onSent` fires once
 *  Jeff has all the bytes: from then on the server checks the codecs, converts video/audio Buzz does not take,
 *  and hands it on to Buzz. XHR rather than fetch, because only XHR reports the end of the request body. */
/** Videos above this are made smaller on the server before they go to Buzz (server/buzz/transcode.ts BUZZ_TARGET_BYTES). */
export const BUZZ_SHRINK_ABOVE = Math.floor(100 * 1024 * 1024 * 0.95);
export const buzzWillShrink = (f: Blob, name = "") => (f.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(name)) && f.size > BUZZ_SHRINK_ABOVE;
export function buzzUpload(c: string, f: Blob, name: string, onSent?: () => void): Promise<BuzzFile> {
  const q = new URLSearchParams({ name: name || "datei", type: f.type || "application/octet-stream" });
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/buzz/${encodeURIComponent(c)}/upload?${q}`);
    x.setRequestHeader("Content-Type", "application/octet-stream");
    if (onSent) x.upload.onload = () => onSent();
    x.onload = () => {
      let d: any = {};
      try {
        d = JSON.parse(x.responseText);
      } catch {}
      if (x.status >= 200 && x.status < 300 && d.url) resolve(d as BuzzFile);
      else reject(new Error(d.error ?? `Upload von ${name} ging nicht (HTTP ${x.status})`));
    };
    x.onerror = () => reject(new Error(`Upload von ${name} ging nicht (keine Verbindung)`));
    x.send(f);
  });
}
/** Read in Jeff = read in Buzz: a channel, a thread or one message. */
export const buzzRead = (c: string, o: { channel?: string; root?: string; msg?: string }) => post(`/api/buzz/${encodeURIComponent(c)}/read`, o);
export const buzzReact = (c: string, target: string, emoji: string) => post(`/api/buzz/${encodeURIComponent(c)}/react`, { target, emoji });

/** "Als ungelesen markieren" (Jeff only, like Buzz keeps it on the device). */
export const buzzUnread = (c: string, id: string) => post(`/api/buzz/${encodeURIComponent(c)}/unread`, { id });
/** Search as Buzz (its operators); a hit carries its channel's name. A read only. */
export type BuzzHit = BuzzMsg & { chName: string; chDm: boolean };
export const buzzSearch = (c: string, q: string, inCh?: string) => get<{ messages: BuzzHit[]; ambiguous: "from" | "in" | null }>(`/api/buzz/${encodeURIComponent(c)}/search?q=${encodeURIComponent(q)}${inCh ? `&in=${encodeURIComponent(inCh)}` : ""}`);
export const buzzSave = (c: string, id: string, on: boolean, opts: { notBefore?: number | null; note?: string; label?: string; unread?: boolean } = {}) => post(`/api/buzz/${encodeURIComponent(c)}/save`, { id, on, ...opts });
/** Buzz's Saved page (NIP-ER, kind 30300): Alex's items in every community, read with his key. */
export type BuzzSavedItem = {
  id: string; community: string; status: "pending" | "done" | "cancelled"; createdAt: number; notBefore?: number; label?: string; note?: string;
  target?: { eventId: string; channelId: string; preview: string; authorPubkey: string };
  msg?: BuzzMsg; ch?: { id: string; name: string; dm?: boolean }; author?: BuzzActor;
};
export const buzzSaved = () => get<{ items: BuzzSavedItem[] }>("/api/buzz/saved");
/** One item's next state: status, due time (null removes it), note ("" removes it), label (null removes it). */
export const buzzSavedChange = (c: string, id: string, patch: { status?: BuzzSavedItem["status"]; notBefore?: number | null; note?: string; label?: string | null }) => post(`/api/buzz/${encodeURIComponent(c)}/saved/change`, { id, ...patch });
export const buzzSavedDelete = (c: string, ids: string[]) => post<{ deleted: string[]; kept: string[] }>(`/api/buzz/${encodeURIComponent(c)}/saved/delete`, { ids });
export const buzzPin = (c: string, id: string, on: boolean) => post(`/api/buzz/${encodeURIComponent(c)}/pin`, { id, on });
/** id null: the channel has no Canvas yet. */
export type BuzzCanvas = { id: string | null; content: string; at: number; by: string; canWrite: boolean };
export type BuzzCanvasVersion = { id: string; content: string; at: number; by: string; unapproved?: boolean };
export const buzzCanvasHistory = (c: string, ch: string) => get<{ versions: BuzzCanvasVersion[] }>(`/api/buzz/${encodeURIComponent(c)}/canvas-history/${encodeURIComponent(ch)}`);
/** Save (or restore `restoreFrom`) as Alex; `expected` is the version the draft began from. */
export const buzzCanvasSave = (c: string, ch: string, content: string, expected: string | null, restoreFrom?: string) => post<{ id: string; at: number }>(`/api/buzz/${encodeURIComponent(c)}/canvas/${encodeURIComponent(ch)}`, { content, expected, ...(restoreFrom ? { restoreFrom } : {}) });
export const buzzCanvas = (c: string, ch: string) => get<{ canvas: BuzzCanvas }>(`/api/buzz/${encodeURIComponent(c)}/canvas/${encodeURIComponent(ch)}`);
// Channels and DMs (server/buzz/channels.ts): every one of these writes as Alex, only on his click.
const cu = (c: string) => `/api/buzz/${encodeURIComponent(c)}`;
export const buzzCreateChannel = (c: string, o: { name: string; about: string; priv: boolean }) => post<{ id: string }>(`${cu(c)}/channels`, o);
export const buzzLifecycle = (c: string, ch: string, action: "join" | "leave" | "archive" | "unarchive") => post<{ ok: true }>(`${cu(c)}/channel/${encodeURIComponent(ch)}/${action}`, {});
export type BuzzDetails = { id: string; name: string; about: string; dm: boolean; priv: boolean; archived: boolean; created?: number; members: string[]; role: "owner" | "admin" | "member" | null; canEdit: boolean; canArchive: boolean; canLeave: boolean };
export const buzzDetails = (c: string, ch: string) => get<BuzzDetails>(`${cu(c)}/details/${encodeURIComponent(ch)}`);
export const buzzEditDetails = (c: string, ch: string, o: { name: string; about: string }) => post<{ ok: true }>(`${cu(c)}/details/${encodeURIComponent(ch)}`, o);
export const buzzOpenDm = (c: string, people: string[]) => post<{ id: string }>(`${cu(c)}/dm`, { people });
export const buzzOpenChannels = (c: string) => get<{ channels: { id: string; name: string; about?: string; members: number }[] }>(`${cu(c)}/open-channels`);
export type BuzzDirPerson = { pubkey: string; name: string; picture?: string; bot: boolean };
export const buzzDirectory = (c: string, q: string) => get<{ people: BuzzDirPerson[] }>(`${cu(c)}/directory?q=${encodeURIComponent(q)}`);
export const buzzPins = (c: string, ch: string) => get<{ messages: BuzzMsg[] }>(`/api/buzz/${encodeURIComponent(c)}/pins/${encodeURIComponent(ch)}`);
export const buzzForward = (c: string, id: string, target: string, note: string) => post<BuzzMsg>(`/api/buzz/${encodeURIComponent(c)}/forward`, { id, target, note });
export const onBuzzPins = (fn: (community: string, channel: string) => void) => onLive("buzz.pins", (e: LiveEvent) => fn(e.community, e.channel));
export const onBuzzMsg = (fn: (community: string, m: BuzzMsg) => void) => onLive("buzz.msg", (e: LiveEvent) => fn(e.community, e.msg));
export const onBuzzReact = (fn: (community: string, target: string, r: Record<string, string[]>) => void) => onLive("buzz.react", (e: LiveEvent) => fn(e.community, e.target, e.reactions));
export const buzzEdit = (c: string, id: string, text: string) => post(`/api/buzz/${encodeURIComponent(c)}/edit`, { id, text });
/** Follow on Alex's click: in Jeff, and in Buzz through Jeff's own thread-follows slot (`synced`; `note` says why not). */
export const buzzFollow = (c: string, id: string, on: boolean) => post<{ root: string; followed: boolean; synced: boolean; note?: string }>(`/api/buzz/${encodeURIComponent(c)}/follow`, { id, on });

/** Buzz's Activity (server/buzz/activity.ts): one row per DM, thread, mention or group of reactions, newest first. */
export type BuzzActor = { pubkey: string; name: string; picture?: string; bot: boolean };
export type BuzzActivityItem = {
  key: string; kind: "dm" | "mention" | "thread" | "reaction"; community: string; ch: string; channel: string; dm: boolean; at: number; root: string | null;
  unread: boolean; /** further unread messages there besides the shown one, and who wrote them */ more: number; others: BuzzActor[];
  msg: BuzzMsg; /** reactions: emoji and who */ emoji?: string[]; by?: BuzzActor[]; /** thread rows: Alex follows it (by choice or by taking part) */ following?: boolean;
};
/** The community's own emoji (Buzz custom-emoji sets): :code: → picture. */
export const buzzEmoji = (c: string) => get<{ emoji: { code: string; url: string }[] }>(`/api/buzz/${encodeURIComponent(c)}/emoji`);
export const buzzActivity = () => get<{ items: BuzzActivityItem[] }>("/api/buzz/activity");
/** A nostr:nevent link to one message (any Nostr client opens it). */
export const buzzLink = (c: string, id: string) => get<{ link: string }>(`/api/buzz/${encodeURIComponent(c)}/link/${encodeURIComponent(id)}`).then((r) => r.link);
export const buzzDelete = (c: string, id: string) => post(`/api/buzz/${encodeURIComponent(c)}/delete`, { id });
export const buzzMore = (c: string, channel: string, before: number) => post<{ added: number }>(`/api/buzz/${encodeURIComponent(c)}/more`, { channel, before });
export type BuzzPerson = {
  name: string;
  picture?: string;
  bot: boolean;
  /** Buzz status (kind 30315), set and not expired. */
  status?: { emoji: string; emojiUrl?: string; text: string };
  /** The profile's own time zone (kind 0 tz) and short about. */
  tz?: string;
  about?: string;
  /** Presence (kind 20001) seen in the last 75 s. */
  presence?: "online" | "away";
};
/** Alex's own Buzz status (kind 30315): empty text and emoji clear it; expiresAt in seconds. */
export const buzzSetStatus = (c: string, text: string, emoji: string, expiresAt: number | null) => post<{ ok: true }>(`/api/buzz/${encodeURIComponent(c)}/status`, { text, emoji, expiresAt });
export const buzzPeople = (c: string) => get<Record<string, BuzzPerson>>(`/api/buzz/${encodeURIComponent(c)}/people`);

/** A relay media URL (https://<relay>/media/<sha256>.<ext>) through Jeff's server, which fetches it signed:
 * the relay refuses anonymous reads. Other URLs (data:, other hosts) stay as they are. */
export const BUZZ_MEDIA = /^https:\/\/[\w.-]+(?::\d+)?\/media\/[0-9a-f]{64}\.([a-z0-9]{1,8})$/i;
export const buzzMediaSrc = (url: string, o: { name?: string; download?: boolean } = {}) => {
  if (!BUZZ_MEDIA.test(url)) return url;
  const p = new URLSearchParams({ u: url });
  if (o.name) p.set("name", o.name);
  if (o.download) p.set("download", "1");
  return `/api/buzz/media?${p}`;
};

/** The Buzz part of the Eingang, reloaded (debounced) on every new or changed message. */
export function useBuzzInbox(): BuzzInboxEntry[] {
  const [list, setList] = useState<BuzzInboxEntry[]>([]);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const load = () => buzzInbox().then((d) => alive && setList(d), () => {});
    const soon = () => (t && clearTimeout(t), (t = setTimeout(load, 400)));
    load();
    const offs = [onLive("buzz.msg", soon), onLive("buzz.read", soon), onLive("buzz.channels", soon), onLive("buzz.status", soon), onLive("live.open", soon), onLive("eingang.draft", soon)];
    return () => {
      alive = false;
      offs.forEach((f) => f());
      if (t) clearTimeout(t);
    };
  }, []);
  return list;
}

/** Buzz's typing indicator (relay/typing.ts): who types where, each entry 8 s from its event time, gone as soon as
 *  that person's message arrives. The server passes live kind 20002 events on as buzz.typing. */
export type Typer = { c: string; ch: string; root: string | null; pk: string; until: number; bot: boolean };
const typers = new Map<string, Typer>();
const typerFns = new Set<() => void>();
let typerTimer: ReturnType<typeof setInterval> | null = null;
const typersChanged = () => {
  for (const [k, t] of typers) if (t.until <= Date.now()) typers.delete(k);
  typerFns.forEach((f) => f());
  if (!typers.size && typerTimer) (clearInterval(typerTimer), (typerTimer = null));
  else if (typers.size && !typerTimer) typerTimer = setInterval(typersChanged, 1000);
};
onLive("buzz.typing", (e: LiveEvent) => {
  const key = `${e.community}:${e.channel}:${e.root ?? ""}:${e.pubkey}`;
  const until = e.at * 1000 + 8000;
  if ((typers.get(key)?.until ?? 0) >= until) return;
  typers.set(key, { c: e.community, ch: e.channel, root: e.root ?? null, pk: e.pubkey, until, bot: !!e.bot });
  typersChanged();
});
// A message from someone ends their typing there (a thread reply also ends it in the channel).
onLive("buzz.msg", (e: LiveEvent) => {
  let gone = false;
  for (const [k, t] of typers) if (t.c === e.community && t.ch === e.msg.ch && t.pk === e.msg.pubkey) (typers.delete(k), (gone = true));
  if (gone) typersChanged();
});
/** Everyone typing in a community that `keep` lets through, kept current. */
export function useTypers(c: string, keep: (t: Typer) => boolean): Typer[] {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    typerFns.add(f);
    return () => void typerFns.delete(f);
  }, []);
  return [...typers.values()].filter((t) => t.c === c && t.until > Date.now() && keep(t));
}
/** Alex types: scope only, the server sends at most one event per place every 3 s. */
export const buzzTyping = (c: string, channel: string, root: string | null) => post(`/api/buzz/${encodeURIComponent(c)}/typing`, { channel, root });
