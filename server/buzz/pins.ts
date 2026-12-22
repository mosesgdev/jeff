// Pins as Buzz Desktop has them (NIP-PM / NIP-CL). Ported from Buzz Desktop src/features/relay/pins.ts
// (Apache 2.0, commit a3811ada2c63, see NOTICE): a member sends a command (kind 40010 pin, 40011 unpin, tags
// h + e, empty content); the relay applies it and signs the channel's list itself (kind 30623, d = channel,
// e tags newest pin first). Only a list signed by the relay's own key (NIP-11 `self`) counts.
import type { Event } from "nostr-tools/pure";

export const PIN_KIND = 40010;
export const UNPIN_KIND = 40011;
export const PIN_LIST_KIND = 30623;
/** NIP-PM: a relay that does not take the commands refuses them as `restricted: unknown event kind`. */
const UNSUPPORTED = "unknown event kind";
const TOO_OLD = "event timestamp too far from server time";
export const UNSUPPORTED_PIN = "Diese Community nimmt keine Pins an. Nichts wurde gesendet.";
export const EXPIRED_PIN = "Buzz hat den Befehl als zu alt abgelehnt. Bitte noch einmal anheften oder lösen.";

const HEX_ID = /^[0-9a-f]{64}$/;

/** The command for one message (Buzz relay/messages.ts setPinned). */
export const pinCommand = (channelId: string, messageId: string, pinned: boolean) => ({ kind: pinned ? PIN_KIND : UNPIN_KIND, content: "", tags: [["h", channelId], ["e", messageId]] });

/** What to say instead of the relay's words when a pin command was refused, or undefined. */
export function refusedPin(error: string): { text: string; unsupported: boolean } | undefined {
  const e = error.toLowerCase();
  if (e.includes(UNSUPPORTED)) return { text: UNSUPPORTED_PIN, unsupported: true };
  if (e.includes(TOO_OLD)) return { text: EXPIRED_PIN, unsupported: false };
  return undefined;
}

/** The message ids a relay-signed list names for its channel, in display order; undefined for any other event. */
export function pinnedIds(event: Pick<Event, "kind" | "pubkey" | "tags">, relayAuthor: string | undefined): { channel: string; ids: string[] } | undefined {
  const channel = event.tags.find(([name]) => name === "d")?.[1];
  if (event.kind !== PIN_LIST_KIND || !relayAuthor || event.pubkey !== relayAuthor || !channel) return undefined;
  return { channel, ids: [...new Set(event.tags.flatMap(([name, id]) => (name === "e" && id && HEX_ID.test(id) ? [id] : [])))] };
}

/** The relay's NIP-11 document, read once per connection: its own key (`self`, signs the pin lists) and whether
 *  it lists NIP-CL (channel lists, where pins live). A read, never a write. */
export async function relayInfo(url: string): Promise<{ self?: string; pins: boolean; groups: boolean; search?: { sort: boolean; from: boolean } }> {
  const r = await fetch(url.replace(/^ws/, "http"), { headers: { Accept: "application/nostr+json" }, signal: AbortSignal.timeout(10_000) });
  const j = (await r.json()) as { self?: unknown; supported_extensions?: unknown; supported_nips?: unknown };
  const self = typeof j.self === "string" && HEX_ID.test(j.self) ? j.self : undefined;
  const ext = Array.isArray(j.supported_extensions) ? j.supported_extensions : [];
  // NIP-50 search, with Buzz's newest-first sort and people/agents author filter when listed.
  const search = Array.isArray(j.supported_nips) && j.supported_nips.includes(50) ? { sort: ext.includes("buzz-search-sort"), from: ext.includes("buzz-search-from") } : undefined;
  // NIP-29 listed: channels can be created (Buzz native.ts:548 gates kind 9007 on it).
  const groups = Array.isArray(j.supported_nips) && j.supported_nips.includes(29);
  return { self, pins: !!self && ext.includes("nip-cl"), groups, search };
}
