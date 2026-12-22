// Forwarding as Buzz Desktop does it. Ported from Buzz Desktop src/features/relay/forwarded-message.ts
// (Apache 2.0, commit a3811ada2c63, see NOTICE): a forward is an ordinary kind 9 in the target channel. Its
// content is the note, then a quoted copy ("Forwarded message from <name> · <ISO time>" and "> " lines), so any
// client can read it; the tag ["buzz:forward", "1", <snapshot JSON>] lets Buzz draw it as a card. There is no
// e or q tag to the source: whoever reads it may not be able to see where it came from.
// Jeff leaves out mention labels and custom emoji in the snapshot (both optional in Buzz's format).
import type { Event } from "nostr-tools/pure";

export const FORWARD_TAG = "buzz:forward";
/** Display attribution supplied by the forwarder, not proof of authorship. */
export type ForwardSnapshot = Readonly<{
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  createdAt: number;
  content: string;
  workflow?: boolean;
  attachmentUrls?: readonly string[];
}>;

const hex = /^[0-9a-f]{64}$/;
const literal = (text: string) => text.replace(/[\\`*_{}[\]<>()#+\-.!|~]/g, "\\$&");
const workflowLabel = (ownerName: string) => `Workflow · owned by ${ownerName}`;

export function forwardQuote(snapshot: ForwardSnapshot): string {
  return `Forwarded message from ${literal(snapshot.workflow ? workflowLabel(snapshot.authorName) : snapshot.authorName)} · ${new Date(snapshot.createdAt * 1000).toISOString()}\n\n${snapshot.content
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}`;
}
export function forwardBody(snapshot: ForwardSnapshot, note: string): string {
  return [note.trim(), forwardQuote(snapshot)].filter(Boolean).join("\n\n");
}
export function forwardTag(snapshot: ForwardSnapshot): string[] {
  return [FORWARD_TAG, "1", JSON.stringify(snapshot)];
}

const strings = (x: unknown, max: number, each: (s: unknown) => boolean) => Array.isArray(x) && x.length <= max && x.every(each);

/** The snapshot and note of a forward, or undefined when the event is not one (or does not match its quote). */
export function readForward(event: Pick<Event, "kind" | "tags" | "content">): Readonly<{ snapshot: ForwardSnapshot; note: string }> | undefined {
  if (event.kind !== 9) return;
  const tags = event.tags.filter(([name]) => name === FORWARD_TAG);
  if (tags.length !== 1) return;
  const tag = tags[0];
  if (tag?.length !== 3 || tag[1] !== "1" || !tag[2] || tag[2].length > 32768) return;
  try {
    const value = JSON.parse(tag[2]);
    if (
      !value ||
      typeof value.id !== "string" ||
      !hex.test(value.id) ||
      typeof value.authorId !== "string" ||
      !hex.test(value.authorId) ||
      typeof value.channelId !== "string" ||
      !value.channelId ||
      value.channelId.length > 256 ||
      typeof value.authorName !== "string" ||
      !value.authorName.trim() ||
      value.authorName.length > 500 ||
      typeof value.content !== "string" ||
      !Number.isSafeInteger(value.createdAt) ||
      value.createdAt < 0 ||
      value.createdAt > 8640000000000 ||
      (value.workflow !== undefined && typeof value.workflow !== "boolean")
    )
      return;
    // Buzz checks these too; Jeff does not draw them but refuses what Buzz would refuse.
    if (value.mentionLabels !== undefined && !strings(value.mentionLabels, 256, (i) => !!i && typeof (i as { id?: unknown }).id === "string" && hex.test((i as { id: string }).id))) return;
    if (value.emoji !== undefined && !strings(value.emoji, 256, (i) => !!i && typeof (i as { shortcode?: unknown }).shortcode === "string")) return;
    if (value.attachmentUrls !== undefined && !strings(value.attachmentUrls, 256, (u) => typeof u === "string" && u.length <= 4096)) return;
    const snapshot: ForwardSnapshot = {
      id: value.id,
      channelId: value.channelId,
      authorId: value.authorId,
      authorName: value.authorName,
      createdAt: value.createdAt,
      content: value.content,
      ...(value.attachmentUrls ? { attachmentUrls: value.attachmentUrls } : {}),
      ...(value.workflow ? { workflow: true } : {}),
    };
    const quote = forwardQuote(snapshot);
    if (event.content !== quote && !event.content.endsWith(`\n\n${quote}`)) return;
    return { snapshot, note: event.content === quote ? "" : event.content.slice(0, -quote.length - 2) };
  } catch {
    return;
  }
}
