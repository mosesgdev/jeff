// WhatsApp message -> the rows the predecessor's WhatsApp pane shows. Pure, no socket: everything the sidecar ingests goes through here.
// Types follow what web/src/wab.ts and server/wab.ts name: chat (text), image, video, ptt, audio, document, sticker,
// revoked, plus location / vcard / poll / event as one-line bodies.
import { getContentType, isJidBroadcast, isJidNewsletter, isJidStatusBroadcast, normalizeMessageContent } from "@whiskeysockets/baileys";
import type { proto, WAMessage } from "@whiskeysockets/baileys";

/** Chats we never ingest: status updates, broadcast lists, channels. */
export function ignoredChat(jid: string | null | undefined): boolean {
  return !jid || !!isJidStatusBroadcast(jid) || !!isJidBroadcast(jid) || !!isJidNewsletter(jid);
}

const num = (v: unknown): number | undefined => {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v) return Number(v);
  if (v && typeof (v as { toNumber?: unknown }).toNumber === "function") return (v as { toNumber: () => number }).toNumber();
  return undefined;
};

export interface Described {
  type: string;
  body: string;
  media?: { mimetype: string | null; filename: string | null; size: number | null };
}

/** The label a media message gets where only a one-line preview fits (quotes). */
const KIND: Record<string, string> = { image: "📷 Photo", video: "🎥 Video", ptt: "🎤 Voice message", audio: "🎧 Audio", document: "📄 Document", sticker: "Sticker" };

/** Type, text and media facts of a message's content; undefined = not something to show (reactions, protocol, key distribution). */
export function describe(content: proto.IMessage | null | undefined): Described | undefined {
  const c = normalizeMessageContent(content);
  if (!c) return undefined;
  const mediaOf = (x: { mimetype?: string | null; fileLength?: unknown } | null | undefined, filename?: string | null) => ({
    mimetype: x?.mimetype ?? null,
    filename: filename ?? null,
    size: num(x?.fileLength) ?? null,
  });
  switch (getContentType(c)) {
    case "conversation":
      return { type: "chat", body: c.conversation ?? "" };
    case "extendedTextMessage":
      return { type: "chat", body: c.extendedTextMessage?.text ?? "" };
    case "imageMessage":
      return { type: "image", body: c.imageMessage?.caption ?? "", media: mediaOf(c.imageMessage) };
    case "videoMessage":
      return { type: "video", body: c.videoMessage?.caption ?? "", media: mediaOf(c.videoMessage) };
    case "ptvMessage":
      return { type: "video", body: "", media: mediaOf(c.ptvMessage) };
    case "audioMessage":
      return { type: c.audioMessage?.ptt ? "ptt" : "audio", body: "", media: mediaOf(c.audioMessage) };
    case "documentMessage":
      return { type: "document", body: c.documentMessage?.caption ?? "", media: mediaOf(c.documentMessage, c.documentMessage?.fileName ?? c.documentMessage?.title) };
    case "stickerMessage":
      return { type: "sticker", body: "", media: mediaOf(c.stickerMessage) };
    case "locationMessage":
    case "liveLocationMessage": {
      const l = (c.locationMessage ?? c.liveLocationMessage) as { name?: string | null; address?: string | null } | null | undefined;
      return { type: "location", body: `📍 ${[l?.name, l?.address].filter(Boolean).join(", ") || "Location"}` };
    }
    case "contactMessage":
      return { type: "vcard", body: `👤 ${c.contactMessage?.displayName ?? "Contact"}` };
    case "contactsArrayMessage":
      return { type: "vcard", body: "👤 Contacts" };
    case "pollCreationMessage":
    case "pollCreationMessageV2":
    case "pollCreationMessageV3":
      return { type: "poll", body: `📊 ${(c.pollCreationMessage ?? c.pollCreationMessageV2 ?? c.pollCreationMessageV3)?.name ?? "Poll"}` };
    case "eventMessage":
      return { type: "event", body: `📅 ${c.eventMessage?.name ?? "Event"}` };
    default:
      return undefined;
  }
}

/** The message's context (quote, mentions), whichever message type carries it. */
export function contextOf(content: proto.IMessage | null | undefined): proto.IContextInfo | undefined {
  const c = normalizeMessageContent(content);
  const t = c && getContentType(c);
  return t ? ((c as Record<string, { contextInfo?: proto.IContextInfo | null } | null | undefined>)[t]?.contextInfo ?? undefined) : undefined;
}

/** One-line text of a quoted message: its text, caption, or a kind label for bare media. */
export function quotedBody(quoted: proto.IMessage | null | undefined): string {
  const d = describe(quoted);
  if (!d) return "";
  return d.body || KIND[d.type] || "";
}

/** The reaction a message carries (reactions arrive as messages of their own). */
export function reactionOf(content: proto.IMessage | null | undefined): { target: string; emoji: string } | undefined {
  const r = normalizeMessageContent(content)?.reactionMessage;
  return r?.key?.id ? { target: r.key.id, emoji: r.text ?? "" } : undefined;
}

/** Message time in milliseconds. */
export function tsMs(m: WAMessage): number {
  const sec = num(m.messageTimestamp) ?? 0;
  return sec ? sec * 1000 : Date.now();
}

/** Delivery state on the scale web/src/components/Outbox.tsx reads: 1 sent, 2 delivered, 3 read, 4 played. */
export function ackOf(status: number | null | undefined): number | undefined {
  switch (status) {
    case 2:
      return 1; // SERVER_ACK
    case 3:
      return 2; // DELIVERY_ACK
    case 4:
      return 3; // READ
    case 5:
      return 4; // PLAYED
    default:
      return undefined;
  }
}

export const toNumber = num;
