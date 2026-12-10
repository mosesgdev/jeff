// Buzz from the server's live store (server/buzz). Pages fetch a channel or thread once and then
// apply buzz.msg / buzz.react events from the live stream.
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive, type LiveEvent } from "./live.ts";

export type BuzzMsg = {
  id: string; ch: string; pubkey: string; at: number; text: string; root: string | null; mentions: string[];
  edited?: number; deleted?: boolean; from: string; picture?: string; bot: boolean; mine: boolean; jeff?: boolean;
  reactions: Record<string, string[]>; replies?: number;
  /** A thread root Alex follows in Jeff (new replies wait in the Eingang). */
  followed?: boolean;
};
export type BuzzChannel = { id: string; name: string; dm: boolean; picture?: string; priv: boolean; member: boolean; lastAt: number; area: string | null; /** Someone else's messages not read yet (Buzz read state, all of Alex's clients). */ unread?: number };
export type BuzzThreadSummary = { root: BuzzMsg; replies: number; lastAt: number; lastBy: string; people: string[] };
export type BuzzStatus = { keyMissing: boolean; communities: { id: string; label: string; online: boolean; loaded: boolean; error: string | null; me: string; user: string | null; userName: string | null }[] };

export const buzzStatus = () => get<BuzzStatus>("/api/buzz/status");
/** What waits for Alex in Buzz: DMs whose newest messages are someone else's, and @-mentions he has not answered. */
export type BuzzInboxEntry = { kind: "dm" | "mention" | "thread"; community: string; ch: string; channel: string; area: string | null; msgs: BuzzMsg[]; count: number };
export const buzzInbox = () => get<BuzzInboxEntry[]>("/api/buzz/inbox");
export const buzzChannels = () => get<{ community: string; label: string; channels: BuzzChannel[] }[]>("/api/buzz/channels");
export const buzzChannel = (c: string, ch: string) => get<{ channel: BuzzChannel; messages: BuzzMsg[]; threads: BuzzThreadSummary[] }>(`/api/buzz/${encodeURIComponent(c)}/channel/${encodeURIComponent(ch)}`);
export const buzzThread = (c: string, root: string) => get<{ channel: BuzzChannel; messages: BuzzMsg[] }>(`/api/buzz/${encodeURIComponent(c)}/thread/${encodeURIComponent(root)}`);
/** A file in the relay's Blossom store, ready to go into a message (server/buzz/index.ts BuzzFile). */
export type BuzzFile = { url: string; type: string; size: number; sha256: string; name: string; dim?: string; blurhash?: string };
export const buzzSend = (c: string, channel: string, text: string, root?: string, files?: BuzzFile[]) => post<BuzzMsg>(`/api/buzz/${encodeURIComponent(c)}/send`, { channel, text, root, files });
/** Uploads a file to the relay as Alex; it goes into the next message (buzzSend's files). */
export async function buzzUpload(c: string, f: Blob, name: string): Promise<BuzzFile> {
  const q = new URLSearchParams({ name: name || "datei", type: f.type || "application/octet-stream" });
  const r = await fetch(`/api/buzz/${encodeURIComponent(c)}/upload?${q}`, { method: "POST", body: f, headers: { "Content-Type": "application/octet-stream" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.url) throw new Error(d.error ?? `Upload von ${name} ging nicht (HTTP ${r.status})`);
  return d as BuzzFile;
}
/** Read in Jeff = read in Buzz: a channel, a thread or one message. */
export const buzzRead = (c: string, o: { channel?: string; root?: string; msg?: string }) => post(`/api/buzz/${encodeURIComponent(c)}/read`, o);
export const buzzReact = (c: string, target: string, emoji: string) => post(`/api/buzz/${encodeURIComponent(c)}/react`, { target, emoji });

export const onBuzzMsg = (fn: (community: string, m: BuzzMsg) => void) => onLive("buzz.msg", (e: LiveEvent) => fn(e.community, e.msg));
export const onBuzzReact = (fn: (community: string, target: string, r: Record<string, string[]>) => void) => onLive("buzz.react", (e: LiveEvent) => fn(e.community, e.target, e.reactions));
export const buzzEdit = (c: string, id: string, text: string) => post(`/api/buzz/${encodeURIComponent(c)}/edit`, { id, text });
export const buzzFollow = (c: string, id: string, on: boolean) => post<{ root: string; followed: boolean }>(`/api/buzz/${encodeURIComponent(c)}/follow`, { id, on });
/** A nostr:nevent link to one message (any Nostr client opens it). */
export const buzzLink = (c: string, id: string) => get<{ link: string }>(`/api/buzz/${encodeURIComponent(c)}/link/${encodeURIComponent(id)}`).then((r) => r.link);
export const buzzDelete = (c: string, id: string) => post(`/api/buzz/${encodeURIComponent(c)}/delete`, { id });
export const buzzMore = (c: string, channel: string, before: number) => post<{ added: number }>(`/api/buzz/${encodeURIComponent(c)}/more`, { channel, before });
export type BuzzPerson = { name: string; picture?: string; bot: boolean };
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
    const offs = [onLive("buzz.msg", soon), onLive("buzz.read", soon), onLive("buzz.channels", soon), onLive("buzz.status", soon), onLive("live.open", soon)];
    return () => {
      alive = false;
      offs.forEach((f) => f());
      if (t) clearTimeout(t);
    };
  }, []);
  return list;
}
