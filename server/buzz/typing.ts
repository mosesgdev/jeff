// Typing as Buzz Desktop has it. Ported from Buzz Desktop src/features/relay/typing-protocol.ts, typing.ts and
// session.ts (Apache 2.0, commit a3811ada2c63, see NOTICE): kind 20002, empty content, ["h", channel] first and, in a
// thread, one ["e", root, "", "reply"]. No draft text, no recipients, no "stopped" event: a reader shows an entry
// for 8 s from its created_at, and hides it as soon as that person's message arrives (then 2 s quiet).
import type { Event } from "nostr-tools/pure";

export const TYPING_KIND = 20002;
export const ACTIVITY_LIFETIME_S = 8;
/** One event per 3 s at most while Alex types (useTypingBroadcast.ts). */
export const TYPING_THROTTLE_MS = 3_000;
const CHANNEL = /^[a-zA-Z0-9_-]{1,128}$/;
const HEX = /^[0-9a-f]{64}$/;

/** The event Alex sends while typing in a channel or a thread (root = the thread's root). */
export function typingTemplate(channelId: string, root?: string | null) {
  if (!CHANNEL.test(channelId) || (root && !HEX.test(root))) throw new Error("invalid typing scope");
  return { kind: TYPING_KIND, content: "", tags: [["h", channelId], ...(root ? [["e", root, "", "reply"]] : [])] };
}

/** Where a received typing event belongs, or undefined when Buzz would drop it (relay/typing.ts). */
export function typingScope(ev: Pick<Event, "kind" | "tags" | "content" | "created_at">, nowS: number): { channel: string; root: string | null } | undefined {
  if (ev.kind !== TYPING_KIND || ev.content !== "") return;
  if (ev.created_at > nowS + 1 || ev.created_at < nowS - ACTIVITY_LIFETIME_S) return;
  const hs = ev.tags.filter((t) => t[0] === "h");
  if (hs.length !== 1 || !CHANNEL.test(hs[0][1] ?? "")) return;
  const es = ev.tags.filter((t) => t[0] === "e");
  if (es.length > 2 || es.some((t) => !HEX.test(t[1] ?? "") || (t[3] !== "root" && t[3] !== "reply"))) return;
  const reply = es.filter((t) => t[3] === "reply");
  if (es.length && reply.length !== 1) return;
  // An agent's pulse names the root and the message it answers; a person's names the root as "reply".
  const root = es.find((t) => t[3] === "root")?.[1] ?? reply[0]?.[1] ?? null;
  return { channel: hs[0][1], root };
}
