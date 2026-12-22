// Saved messages ("Merken") as Buzz Desktop keeps them (NIP-ER, kind 30300). Ported from Buzz Desktop
// src/features/relay/reminders.ts (parseReminder, parseNotBefore, isLabelId), src-tauri/src/relay/reminders.rs
// (the content and tag rules) and src/bundled/reminders/model.ts (savedForMessages, closedForMessage)
// (Apache 2.0, commit a3811ada2c63, see NOTICE).
//
// Each saved item is its own addressable event of Alex's (d = 32 hex), its content encrypted to himself with
// NIP-44: {target: {eventId, channelId, preview, authorPubkey}, status, note?, label?}. A pending item carries
// `not_before` when it has a due time, a closed one (done, cancelled) `expiration` 30–90 days out. Writing one
// item never touches another; an item Jeff cannot read is never written over.
import { finalizeEvent, type Event } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";

export const SAVED_KIND = 30300;
const MAX_PLAINTEXT = 16 * 1024;
const DAY = 86_400;

export type SavedTarget = { eventId: string; channelId: string; preview: string; authorPubkey: string };
export type SavedStatus = "pending" | "done" | "cancelled";
export type Saved = { id: string; eventId: string; createdAt: number; status: SavedStatus; notBefore?: number; target?: SavedTarget; note?: string; label?: string };

const hex = (v: unknown, len: number): v is string => typeof v === "string" && v.length === len && /^[0-9a-f]+$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
/** 1–64 of a-z, 0-9 and -. */
export const isLabelId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{1,64}$/.test(v);

/** The relay's rule: ASCII digits, no leading zero, a safe integer. */
export function parseNotBefore(raw: string | undefined): number | undefined {
  if (!raw || !/^(0|[1-9][0-9]*)$/.test(raw)) return undefined;
  const n = Number(raw);
  return n <= Number.MAX_SAFE_INTEGER ? n : undefined;
}

/** The content as Buzz's signer accepts it; anything else fails closed. */
function validContent(c: unknown): c is { target?: SavedTarget; note?: string; status: SavedStatus; label?: string } {
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  const d = c as Record<string, unknown>;
  if (Object.keys(d).some((k) => !["target", "note", "status", "label"].includes(k))) return false;
  if (d.status !== "pending" && d.status !== "done" && d.status !== "cancelled") return false;
  if (d.note !== undefined && !text(d.note, 4096)) return false;
  if (d.label !== undefined && !isLabelId(d.label)) return false;
  if (d.target === undefined) return typeof d.note === "string" && d.note.length > 0;
  const t = d.target as Record<string, unknown> | null;
  return !!t && typeof t === "object" && Object.keys(t).length === 4 && hex(t.eventId, 64) && hex(t.authorPubkey, 64) && typeof t.channelId === "string" && t.channelId.length > 0 && t.channelId.length <= 256 && text(t.preview, 1024);
}

/** One of Alex's 30300 events, read; undefined for anything Jeff should not trust or cannot read. */
export function readSaved(ev: Event, sk: Uint8Array, user: string): Saved | undefined {
  if (ev.kind !== SAVED_KIND || ev.pubkey !== user || ev.content.length > 4 * MAX_PLAINTEXT) return undefined;
  const ds = ev.tags.filter(([n]) => n === "d");
  const id = ds[0]?.[1];
  if (ds.length !== 1 || !id) return undefined;
  let content: unknown;
  try {
    const plain = nip44.v2.decrypt(ev.content, nip44.v2.utils.getConversationKey(sk, user));
    if (plain.length > MAX_PLAINTEXT) return undefined;
    content = JSON.parse(plain);
  } catch {
    return undefined;
  }
  if (!validContent(content)) return undefined;
  const due = ev.tags.filter(([n]) => n === "not_before");
  if (due.length > 1) return undefined;
  const notBefore = parseNotBefore(due[0]?.[1]);
  if (due.length && notBefore === undefined) return undefined;
  return {
    id,
    eventId: ev.id,
    createdAt: ev.created_at,
    status: content.status,
    ...(notBefore !== undefined ? { notBefore } : {}),
    ...(content.target ? { target: { eventId: content.target.eventId, channelId: content.target.channelId, preview: content.target.preview, authorPubkey: content.target.authorPubkey } } : {}),
    ...(content.note !== undefined ? { note: content.note } : {}),
    ...(content.label !== undefined ? { label: content.label } : {}),
  };
}

/** A NIP-09 deletion of one of Alex's items (kind 5 with k 30300): the d values and event ids it removes. */
export function savedDeletion(ev: Event, user: string): { ds: string[]; ids: string[] } | undefined {
  if (ev.kind !== 5 || ev.pubkey !== user || !ev.tags.some(([n, v]) => n === "k" && v === String(SAVED_KIND))) return undefined;
  const coord = `${SAVED_KIND}:${user}:`;
  return {
    ds: ev.tags.flatMap(([n, v]) => (n === "a" && v?.startsWith(coord) ? [v.slice(coord.length)] : [])),
    ids: ev.tags.flatMap(([n, v]) => (n === "e" && v ? [v] : [])),
  };
}

/** Alex's items by d, newest version of each, with what was deleted. */
export class SavedList {
  heads = new Map<string, Saved>();
  private removed = new Map<string, number>();

  /** Takes a read item; true when it changed the list. */
  add(s: Saved): boolean {
    const cur = this.heads.get(s.id);
    if ((this.removed.get(s.id) ?? -1) >= s.createdAt) return false;
    if (cur && (cur.createdAt > s.createdAt || (cur.createdAt === s.createdAt && cur.eventId <= s.eventId))) return false;
    this.heads.set(s.id, s);
    return true;
  }

  delete(del: { ds: string[]; ids: string[] }, at: number): boolean {
    let changed = false;
    for (const d of del.ds) {
      this.removed.set(d, Math.max(this.removed.get(d) ?? 0, at));
      const cur = this.heads.get(d);
      if (cur && cur.createdAt <= at) changed = this.heads.delete(d) || changed;
    }
    for (const id of del.ids)
      for (const s of this.heads.values())
        if (s.eventId === id && s.createdAt <= at) (this.removed.set(s.id, s.createdAt), this.heads.delete(s.id), (changed = true));
    return changed;
  }

  /** Pending items for a message (Buzz savedForMessages). */
  pendingFor(messageId: string): Saved[] {
    return [...this.heads.values()].filter((s) => s.status === "pending" && s.target?.eventId === messageId);
  }

  /** The newest done or dismissed item for a message: saving again reopens it, label and note included. */
  closedFor(messageId: string): Saved | undefined {
    return [...this.heads.values()].filter((s) => s.status !== "pending" && s.target?.eventId === messageId).sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  /** "saved" or "dated" (saved with a due time), or undefined. */
  markOf(messageId: string): "saved" | "dated" | undefined {
    const p = this.pendingFor(messageId);
    return p.length ? (p.some((s) => s.notBefore !== undefined) ? "dated" : "saved") : undefined;
  }
}

export const randomD = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Buzz's preview of a message for the saved list: the text on one line, at most 320 characters. */
export const savedPreview = (text: string) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 320 ? `${one.slice(0, 319)}…` : one || "Nachricht";
};

/** The signed event for one item's next state. A pending item is undated here (Jeff's own reminders do the
 *  timing); a closed one expires 30–90 days out. */
export function savedEvent(sk: Uint8Array, user: string, item: { id: string; createdAt: number; status: SavedStatus; target?: SavedTarget; note?: string; label?: string; notBefore?: number }): Event {
  const content = { ...(item.target ? { target: item.target } : {}), ...(item.note !== undefined ? { note: item.note } : {}), status: item.status, ...(item.label !== undefined ? { label: item.label } : {}) };
  if (!validContent(content) || !hex(item.id, 32)) throw new Error("invalid saved item");
  const tags = [["d", item.id]];
  if (item.status === "pending" && item.notBefore !== undefined) tags.push(["not_before", String(item.notBefore)]);
  if (item.status !== "pending") tags.push(["expiration", String(item.createdAt + (30 + Math.floor(Math.random() * 60)) * DAY)]);
  const enc = nip44.v2.encrypt(JSON.stringify(content), nip44.v2.utils.getConversationKey(sk, user));
  return finalizeEvent({ kind: SAVED_KIND, created_at: item.createdAt, tags, content: enc }, sk);
}
