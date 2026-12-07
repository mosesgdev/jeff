// Everything WhatsApp tells us (messages, history, edits, deletes, reactions, receipts, chat state, contacts, groups)
// into the store and the name book, and the right SSE events out. No socket in here: the Baileys backend feeds it,
// and test.mjs feeds it saved/synthetic messages directly.
import { BufferJSON, normalizeMessageContent, WAMessageStubType } from "@whiskeysockets/baileys";
import type { Chat, Contact, GroupMetadata, WAMessage, WAMessageUpdate } from "@whiskeysockets/baileys";
import type { MsgRow, Store } from "./db.ts";
import { ackOf, contextOf, describe, ignoredChat, quotedBody, reactionOf, toNumber, tsMs } from "./map.ts";
import type { NameBook } from "./names.ts";
import { isGroup, userPart } from "./names.ts";
import type { WaEvent } from "./types.ts";

export interface IngestOpts {
  /** Drop messages older than this (ms). The first history sync only reaches back WA_HISTORY_DAYS. */
  minTs?: number;
  /** A live "notify" message: unread counts go up for incoming ones, and our own send/reply clears the chat's unread. */
  live?: boolean;
}

export class Ingestor {
  store: Store;
  names: NameBook;
  emit: (ev: WaEvent) => void;
  meId: () => string | undefined;

  constructor(store: Store, names: NameBook, emit: (ev: WaEvent) => void, meId: () => string | undefined) {
    this.store = store;
    this.names = names;
    this.emit = emit;
    this.meId = meId;
  }

  private canon(jid: string | null | undefined): string {
    return this.names.canon(jid);
  }

  /** Pairs the ids of a key (chat and participant) with their alternates, so LID chats resolve to phone numbers. */
  private learn(m: WAMessage): void {
    this.names.pair(m.key.remoteJid, m.key.remoteJidAlt);
    this.names.pair(m.key.participant, m.key.participantAlt);
  }

  /** Messages in; returns the chats that changed (one SSE event each is emitted). */
  ingest(messages: WAMessage[], o: IngestOpts = {}): string[] {
    const touched = new Set<string>();
    const hits: [string, string][] = [];
    this.store.tx(() => {
      for (const m of messages) {
        const k = m.key;
        if (!k?.id || !k.remoteJid || ignoredChat(k.remoteJid)) continue;
        this.learn(m);
        const chat = this.canon(k.remoteJid);
        const group = isGroup(chat);
        const fromMe = !!k.fromMe;
        const at = tsMs(m);

        if (!fromMe && m.pushName) this.names.setPush(group ? k.participant : chat, m.pushName);

        const content = normalizeMessageContent(m.message);
        const reaction = reactionOf(content);
        if (reaction) {
          const reactor = fromMe ? "me" : this.canon(group ? k.participant : k.remoteJid);
          if (reactor) {
            this.store.setReaction(chat, reaction.target, reactor, reaction.emoji, at);
            touched.add(chat);
          }
          continue;
        }

        const d = describe(content);
        if (!d) continue;
        if (o.minTs && at < o.minTs) continue;

        const ctx = contextOf(content);
        const quoted = ctx?.quotedMessage ? ctx : undefined;
        const qFrom = quoted?.participant ? this.canon(quoted.participant) : undefined;
        const meId = this.meId();
        const qMine = !!meId && qFrom === meId;
        const sender = fromMe ? (meId ?? "me") : group ? (this.canon(k.participant) || null) : chat;
        const row: Omit<MsgRow, "ack" | "edited"> & { ack: number | null } = {
          chat,
          id: k.id,
          at,
          from_me: fromMe ? 1 : 0,
          sender,
          sender_raw: group ? (k.participant ?? null) : null,
          type: d.type,
          body: this.withNames(d.body, ctx?.mentionedJid),
          has_media: d.media ? 1 : 0,
          mimetype: d.media?.mimetype ?? null,
          filename: d.media?.filename ?? null,
          size: d.media?.size ?? null,
          quoted_id: quoted?.stanzaId ?? null,
          quoted_body: quoted ? quotedBody(quoted.quotedMessage) : null,
          quoted_sender: quoted ? (qMine ? "me" : (qFrom ?? (group ? null : chat))) : null,
          ack: fromMe ? (ackOf(toNumber(m.status)) ?? 1) : null,
        };
        const isNew = this.store.insertMessage(row);
        this.store.touchChat(chat, group, at);
        if (isNew) {
          // keys to decrypt media later, and what a retry request needs for our own sends
          if (d.media || fromMe) this.store.putRaw(chat, k.id, JSON.stringify(m, BufferJSON.replacer));
          if (o.live) {
            if (fromMe) this.store.setChat(chat, { unread: 0, marked_unread: false });
            else this.store.bumpUnread(chat);
          }
        }
        touched.add(chat);
        if (isNew) hits.push([chat, k.id]);
      }
    });
    const last = new Map(hits);
    for (const c of touched) this.emit({ type: "chat", id: c, ...(last.get(c) ? { msg: last.get(c) } : {}) });
    return [...touched];
  }

  /** "@4915…" in a text becomes "@Name" where the name is known. */
  private withNames(body: string, mentioned: string[] | null | undefined): string {
    if (!body || !mentioned?.length) return body;
    let out = body;
    for (const j of mentioned) {
      const n = this.names.name(this.canon(j));
      if (n.startsWith("+") || n.includes("∙")) continue;
      out = out.split(`@${userPart(j)}`).join(`@${n}`);
      const pn = this.names.phone(j);
      if (pn) out = out.split(`@${pn}`).join(`@${n}`);
    }
    return out;
  }

  /** `messages.update`: edits, deletes for everyone, delivery/read state. */
  updates(list: WAMessageUpdate[]): void {
    const touched = new Set<string>();
    for (const { key, update } of list) {
      if (!key?.id || !key.remoteJid || ignoredChat(key.remoteJid)) continue;
      this.names.pair(key.remoteJid, key.remoteJidAlt);
      const chat = this.canon(key.remoteJid);
      const id = key.id;
      if (update.messageStubType === WAMessageStubType.REVOKE) {
        if (this.store.revokeMessage(chat, id)) touched.add(chat);
        continue;
      }
      const edited = update.message?.editedMessage?.message;
      if (edited) {
        const d = describe(edited);
        if (d && this.store.editMessage(chat, id, this.withNames(d.body, undefined))) touched.add(chat);
        continue;
      }
      const ack = ackOf(toNumber(update.status));
      if (ack !== undefined && key.fromMe && this.store.setAck(chat, id, ack)) this.emit({ type: "ack", chat, id, ack });
    }
    for (const c of touched) this.emit({ type: "chat", id: c });
  }

  /** `messages.reaction`: someone's reaction changed (an empty emoji removes it). */
  reactions(list: { key: { id?: string | null; remoteJid?: string | null; fromMe?: boolean | null; participant?: string | null }; reaction: { key?: { fromMe?: boolean | null; participant?: string | null; remoteJid?: string | null } | null; text?: string | null; senderTimestampMs?: unknown } }[]): void {
    const touched = new Set<string>();
    for (const { key, reaction } of list) {
      if (!key?.id || !key.remoteJid || ignoredChat(key.remoteJid)) continue;
      const chat = this.canon(key.remoteJid);
      const rk = reaction.key;
      const mine = !!rk?.fromMe;
      const reactor = mine ? "me" : this.canon(isGroup(chat) ? (rk?.participant ?? key.participant) : chat);
      if (!reactor) continue;
      this.store.setReaction(chat, key.id, reactor, reaction.text ?? "", toNumber(reaction.senderTimestampMs) ?? Date.now());
      touched.add(chat);
    }
    for (const c of touched) this.emit({ type: "chat", id: c });
  }

  /** Chat state from history sync (absolute: unread counts are the truth) or from chat updates (relative: only resets count). */
  chats(list: Partial<Chat>[], absolute: boolean): void {
    const touched = new Set<string>();
    this.store.tx(() => {
      for (const c of list) {
        if (!c.id || ignoredChat(c.id)) continue;
        this.names.pair(c.id, (c as { lidJid?: string }).lidJid ?? (c as { pnJid?: string }).pnJid);
        const id = this.canon(c.id);
        const group = isGroup(id);
        const ts = toNumber(c.conversationTimestamp);
        if (c.name) (group ? this.names.setSubject(id, c.name) : this.names.setSaved(id, c.name));
        // chat rows exist for chats WhatsApp lists, whether or not messages came along (search finds them)
        if (ts || absolute || this.store.chat(id)) this.store.touchChat(id, group, ts ? ts * 1000 : 0);
        else continue;
        const f: Parameters<Store["setChat"]>[1] = {};
        if (c.archived !== undefined && c.archived !== null) f.archived = !!c.archived;
        if (c.pinned !== undefined) f.pinned = !!toNumber(c.pinned);
        const mute = toNumber(c.muteEndTime);
        if (c.muteEndTime !== undefined) f.muted = !!mute && (mute < 0 || (mute > 1e12 ? mute : mute * 1000) > Date.now());
        if (c.markedAsUnread !== undefined && c.markedAsUnread !== null) f.marked_unread = !!c.markedAsUnread;
        const unread = toNumber(c.unreadCount);
        if (unread !== undefined) {
          if (unread < 0) f.marked_unread = true; // -1: marked unread by hand
          else if (unread === 0) (f.unread = 0), (f.marked_unread = f.marked_unread ?? false);
          else if (absolute) f.unread = unread; // history sync; live increments are counted per message
        }
        this.store.setChat(id, f);
        touched.add(id);
      }
    });
    for (const c of touched) this.emit({ type: "chat", id: c });
  }

  contacts(list: Partial<Contact>[]): void {
    for (const c of list) {
      const pn = c.phoneNumber ?? (c.id?.endsWith("@s.whatsapp.net") ? c.id : undefined);
      this.names.pair(c.lid, pn);
      for (const id of [c.id, c.phoneNumber, c.lid]) this.names.setSaved(id, c.name || c.verifiedName);
      for (const id of [c.id, c.phoneNumber, c.lid]) this.names.setPush(id, c.notify);
    }
  }

  groups(list: Partial<GroupMetadata>[]): void {
    for (const g of list) {
      if (!g.id) continue;
      this.names.setSubject(g.id, g.subject);
      for (const p of g.participants ?? []) {
        const x = p as { id?: string; lid?: string; phoneNumber?: string; name?: string; notify?: string };
        this.names.pair(x.lid ?? x.id, x.phoneNumber ?? x.id);
        this.names.setPush(x.id, x.notify);
      }
    }
  }
}

