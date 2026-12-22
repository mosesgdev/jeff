// Channels and DMs as Buzz Desktop writes them (docs/buzz-parity.md, Phase 3 "Kanäle"): the NIP-29 commands and
// their rules, from src/features/relay/channel-writes.ts (create, kind 9007), channel-lifecycle-protocol.ts (join
// 9021, leave 9022, archive 9002), channel-details-protocol.ts (details 9002, name rules) and
// src-tauri/src/relay/channel_writes.rs (DM open, kind 41010). Every command goes out as Alex, only on his click;
// the server re-reads the relay-signed state before and after, as Buzz does.
import type { Event, EventTemplate } from "nostr-tools";
import { randomUUID } from "node:crypto";

export const CREATE = 9007, JOIN = 9021, LEAVE = 9022, EDIT = 9002, DM_OPEN = 41010;
export type Role = "owner" | "admin" | "member";

/** Buzz canonicalDetailsName: leading "#" and spaces off, trailing spaces off; 1–120 code points, case kept. */
export function channelName(name: string): string | null {
  const n = name.replace(/^[#\p{White_Space}]+|\p{White_Space}+$/gu, "");
  const len = [...n].length;
  return len >= 1 && len <= 120 ? n : null;
}
export const NAME_RULE = "Ein Kanalname hat 1 bis 120 Zeichen, ohne # am Anfang.";
export const ABOUT_RULE = "Die Beschreibung hat höchstens 1.000 Zeichen.";
const about = (a: string | undefined) => (a ?? "").trim();
export const aboutOk = (a: string | undefined) => [...about(a)].length <= 1000 && !about(a).includes("Buzz Huddle (");

/** Create a channel (Buzz channel-writes.ts:1166): a new lowercase UUID, open or private, a stream. */
export function createTemplate(o: { name: string; about?: string; priv: boolean }, id: string = randomUUID()): EventTemplate & { id: string } {
  const a = about(o.about);
  return { id, kind: CREATE, content: "", created_at: Math.floor(Date.now() / 1000), tags: [["h", id], ["name", o.name], ["visibility", o.priv ? "private" : "open"], ["channel_type", "stream"], ...(a ? [["about", a]] : [])] };
}

/** Join, leave, archive and unarchive (Buzz channel-lifecycle-protocol.ts:30). */
export function lifecycleTemplate(action: "join" | "leave" | "archive" | "unarchive", id: string): EventTemplate {
  const kind = action === "join" ? JOIN : action === "leave" ? LEAVE : EDIT;
  const tags = [["h", id], ...(kind === EDIT ? [["archived", action === "archive" ? "true" : "false"]] : [])];
  return { kind, content: "", tags, created_at: Math.floor(Date.now() / 1000) };
}

/** Name and description (Buzz detailsTemplate, channel-details-protocol.ts:200): h, name, about always. */
export function detailsTemplate(id: string, name: string, desc: string): EventTemplate {
  return { kind: EDIT, content: "", tags: [["h", id], ["name", name], ["about", about(desc)]], created_at: Math.floor(Date.now() / 1000) };
}

/** Open a DM with 1–8 other people (Buzz channel_writes.rs:332): p tags, history included, a fresh client id so a
 *  repeat counts as a new command. The relay answers with the DM's id, an existing one for the same people. */
export function dmTemplate(people: string[], me: string): EventTemplate {
  const ps = [...new Set(people.map((p) => p.toLowerCase()))].filter((p) => p !== me);
  if (ps.length < 1 || ps.length > 8) throw new Error("Eine Nachricht geht an 1 bis 8 Personen.");
  return { kind: DM_OPEN, content: "", tags: [...ps.map((p) => ["p", p]), ["history", "include"], ["client", randomUUID()]], created_at: Math.floor(Date.now() / 1000) };
}
/** The DM id from the relay's OK message ("response:{"channel_id":"…"}"). */
export function dmIdFrom(okMessage: string): string | null {
  const m = /^response:(\{.*\})$/.exec(okMessage.trim());
  try {
    const id = m && (JSON.parse(m[1]) as { channel_id?: unknown }).channel_id;
    return typeof id === "string" && /^[0-9a-f-]{8,64}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** A channel's relay-signed state, as the confirmation and the details read it. */
export type ChannelState = { id: string; name: string; about: string; dm: boolean; priv: boolean; archived: boolean; created?: number; members: string[]; roles: Record<string, Role> };
export function channelState(id: string, evs: Event[], relaySelf: string | undefined): ChannelState | null {
  const own = evs.filter((e) => (!relaySelf || e.pubkey === relaySelf) && e.tags.some((t) => t[0] === "d" && t[1] === id));
  const newest = (k: number) => own.filter((e) => e.kind === k).sort((a, b) => b.created_at - a.created_at)[0];
  const meta = newest(39000);
  if (!meta) return null;
  const tag = (e: Event | undefined, n: string) => e?.tags.find((t) => t[0] === n)?.[1];
  const roles: Record<string, Role> = {};
  for (const t of newest(39001)?.tags ?? []) if (t[0] === "p" && t[1]) roles[t[1]] = t[2] === "owner" || t[2] === "admin" ? t[2] : "member";
  const created = Number(tag(meta, "created_at"));
  return {
    id,
    name: tag(meta, "name") ?? "",
    about: tag(meta, "about") ?? "",
    dm: meta.tags.some((t) => t[0] === "hidden" || (t[0] === "t" && t[1] === "dm")),
    priv: meta.tags.some((t) => t[0] === "private"),
    archived: tag(meta, "archived") === "true",
    ...(Number.isFinite(created) && created > 0 ? { created } : {}),
    members: (newest(39002)?.tags ?? []).filter((t) => t[0] === "p").map((t) => t[1]),
    roles,
  };
}

/** Buzz lifecycleRules (channel-lifecycle-protocol.ts:261): who may do what, with Buzz's reasons. */
export function lifecycleRefusal(action: "join" | "leave" | "archive" | "unarchive" | "edit", st: ChannelState | null, me: string): string | null {
  if (!st) return "Diesen Kanal gibt es auf dem Relay nicht mehr.";
  const role = st.roles[me];
  if (action === "join") return st.priv || st.dm || st.archived ? "Diesem Kanal kann man gerade nicht beitreten." : null;
  if (st.dm) return "Eine Direktnachricht lässt sich nur ausblenden, in Buzz.";
  if (action === "leave") return role === "owner" && Object.values(st.roles).filter((r) => r === "owner").length === 1 ? "Gib zuerst die Inhaberschaft ab, in Buzz, bevor du den Kanal verlässt." : st.members.includes(me) ? null : "Du bist nicht in diesem Kanal.";
  if (role !== "owner" && role !== "admin") return action === "edit" ? "Du darfst diesen Kanal nicht mehr bearbeiten." : "Das darfst du hier nicht mehr. Lade die Kanäle neu.";
  if (action === "edit" && st.archived) return "Ein archivierter Kanal lässt sich nicht bearbeiten.";
  return null;
}

/** Whether the relay state shows the change (Buzz re-reads at 0/250/750/1500 ms). */
export function confirmed(action: "create" | "join" | "leave" | "archive" | "unarchive", st: ChannelState | null, me: string): boolean {
  if (action === "leave") return !st || !st.members.includes(me);
  if (!st) return false;
  if (action === "archive") return st.archived;
  if (action === "unarchive") return !st.archived;
  return st.members.includes(me);
}
