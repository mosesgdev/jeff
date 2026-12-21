// The service behind the HTTP routes: builds the wire shapes web/src/wab.ts expects from the store, and runs the actions
// (send, react, edit, delete, seen, unread) through whichever backend is active (Baileys or fake).
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { AvatarStore, AVATAR_JID } from "./avatars.ts";
import type { Config } from "./config.ts";
import type { MsgRow, Store, ChatRow } from "./db.ts";
import type { Hub } from "./events.ts";
import { MediaCache, servedType } from "./media.ts";
import { kindOf, localFile, type LocalFile } from "./sendfile.ts";
import type { NameBook } from "./names.ts";
import { isGroup, normJid } from "./names.ts";
import { HttpError } from "./types.ts";
import type { Backend, MsgRef, SendMedia, SendReq, WabChat, WabMsg, WabReaction, WaState } from "./types.ts";

export const CHAT_ID = /^[0-9A-Za-z.:_-]{3,80}@(s\.whatsapp\.net|g\.us|lid)$/;
const MSG_ID = /^[0-9A-Za-z_.-]{1,120}$/;
const UPLOAD_ID = /^[0-9a-f]{24}$/;
const INLINE_MAX = 64 * 1024 * 1024;
const UPLOAD_TTL = 24 * 3600_000;
/** The chat list always carries the newest chats; older ones only when something needs the user. */
const CHAT_LIMIT = 500;

export interface ServiceDeps {
  cfg: Config;
  store: Store;
  names: NameBook;
  hub: Hub;
  backend: Backend;
}

export const ref = (m: MsgRow): MsgRef => ({ chat: m.chat, id: m.id, fromMe: !!m.from_me, participant: m.sender_raw });

export class Service {
  cfg: Config;
  store: Store;
  names: NameBook;
  hub: Hub;
  backend: Backend;
  mediaCache: MediaCache;
  avatars: AvatarStore;
  startedAt = Date.now();
  sweep: ReturnType<typeof setInterval> | undefined;

  constructor(d: ServiceDeps) {
    this.cfg = d.cfg;
    this.store = d.store;
    this.names = d.names;
    this.hub = d.hub;
    this.backend = d.backend;
    this.mediaCache = new MediaCache(d.cfg.mediaDir);
    this.avatars = new AvatarStore({ dir: d.cfg.avatarDir, lookup: (jid) => this.backend.avatarUrl(jid) });
  }

  start(): void {
    void this.expireUploads();
    this.sweep = setInterval(() => void this.expireUploads(), 3600_000);
    this.sweep.unref();
  }

  stop(): void {
    clearInterval(this.sweep);
  }

  // ---- state

  state(): WaState {
    return this.backend.state();
  }

  private ready(): void {
    const state = this.backend.state();
    if (state !== "ready") throw new HttpError(503, state === "needs_link" ? "WhatsApp is not linked" : "WhatsApp is not connected", { state });
  }

  health(): Record<string, unknown> {
    const state = this.backend.state();
    const { chats, messages } = this.store.counts();
    return {
      ok: state === "ready",
      state,
      // `needs_link` is the state the app understands; `pending` says the same for the service's own status
      status: state === "needs_link" ? "pending" : state === "ready" ? "ok" : state,
      pending: state === "needs_link",
      paired: state !== "needs_link",
      mode: this.backend.mode,
      me: this.backend.me(),
      chats,
      messages,
      clients: this.hub.size,
      uptime: Math.round((Date.now() - this.startedAt) / 1000),
    };
  }

  // ---- wire shapes

  private chatOut(c: ChatRow, last: MsgRow | undefined): WabChat {
    const author = last && !last.from_me && isGroup(c.id) && last.sender ? this.names.name(last.sender) : null;
    return {
      id: c.id,
      name: this.names.name(c.id),
      group: !!c.is_group,
      pinned: !!c.pinned,
      archived: !!c.archived,
      muted: !!c.muted,
      unread: c.unread,
      markedUnread: !!c.marked_unread,
      at: Math.max(c.at, last?.at ?? 0),
      last: last ? { body: last.body, fromMe: !!last.from_me, type: last.type, author } : null,
    };
  }

  private msgOut(m: MsgRow, reactions: Map<string, { emoji: string; sender: string }[]>): WabMsg {
    const rs = reactions.get(m.id) ?? [];
    const byEmoji = new Map<string, WabReaction[]>();
    for (const r of rs) {
      const mine = r.sender === "me";
      const l = byEmoji.get(r.emoji) ?? [];
      l.push({ emoji: r.emoji, n: 1, mine, who: [mine ? "You" : this.names.name(r.sender)] });
      byEmoji.set(r.emoji, l);
    }
    const reactionsOut = [...byEmoji.entries()].map(([emoji, l]) => ({ emoji, n: l.length, mine: l.some((x) => x.mine), who: l.flatMap((x) => x.who) }));
    const out: WabMsg = {
      id: m.id,
      at: m.at,
      fromMe: !!m.from_me,
      type: m.type,
      body: m.body,
      hasMedia: !!m.has_media,
      filename: m.filename,
      author: m.from_me ? null : m.sender ? this.names.name(m.sender) : null,
      authorId: m.from_me ? (this.backend.me()?.id ?? null) : m.sender,
      quoted: m.quoted_body !== null && m.quoted_body !== undefined ? { body: m.quoted_body, author: m.quoted_sender === "me" ? "You" : m.quoted_sender ? this.names.name(m.quoted_sender) : "" } : null,
    };
    if (m.from_me && m.ack !== null && m.ack !== undefined) out.ack = m.ack;
    if (reactionsOut.length) out.reactions = reactionsOut;
    return out;
  }

  // ---- reads

  /** GET /chats. Never marks anything read. */
  async chats(fresh: boolean): Promise<{ me: { id: string; name: string } | null; chats: WabChat[] }> {
    this.ready();
    if (fresh) await this.backend.refresh().catch(() => {});
    const last = this.store.lastMessages();
    const rows = this.store.allChats().filter((c) => c.at > 0 || last.has(c.id));
    const all = rows.map((c) => this.chatOut(c, last.get(c.id))).sort((a, b) => b.at - a.at);
    const chats = all.filter((c, i) => i < CHAT_LIMIT || c.unread > 0 || c.markedUnread || c.pinned);
    return { me: this.backend.me(), chats };
  }

  messages(id: string, limit: number): { chat: WabChat; messages: WabMsg[] } {
    this.ready();
    if (!CHAT_ID.test(id)) throw new HttpError(400, "id: a WhatsApp chat jid");
    const chatId = this.names.canon(id);
    const row = this.store.chat(chatId);
    const lim = Math.min(Math.max(Math.floor(limit) || 60, 1), 500);
    const rows = this.store.messages(chatId, lim);
    if (!row && !rows.length && !this.names.people().some((p) => p.id === chatId)) throw new HttpError(404, "unknown chat");
    const chat = this.chatOut(row ?? { id: chatId, is_group: isGroup(chatId) ? 1 : 0, at: 0, unread: 0, marked_unread: 0, pinned: 0, archived: 0, muted: 0 }, rows[rows.length - 1]);
    const reactions = this.store.reactions(chatId, rows.map((r) => r.id));
    return { chat, messages: rows.map((m) => this.msgOut(m, reactions)) };
  }

  /** GET /search: chats and contacts by name or number, then chats with a matching message. */
  search(q: string): { chats: WabChat[] } {
    this.ready();
    const needle = q.trim().toLowerCase();
    if (!needle) return { chats: [] };
    const digits = needle.replace(/[^\d]/g, "");
    const last = this.store.lastMessages();
    const byId = new Map<string, WabChat>();
    const hit = (id: string, name: string) => name.toLowerCase().includes(needle) || (digits.length >= 3 && (this.names.phone(id) ?? "").includes(digits));
    for (const c of this.store.allChats()) {
      if (hit(c.id, this.names.name(c.id))) byId.set(c.id, this.chatOut(c, last.get(c.id)));
    }
    for (const p of this.names.people()) {
      if (byId.has(p.id) || !hit(p.id, p.name)) continue;
      const known = this.store.chat(p.id);
      byId.set(p.id, known ? this.chatOut(known, last.get(p.id)) : { id: p.id, name: p.name, group: false, pinned: false, unread: 0, at: 0, last: null, contactOnly: true });
    }
    const named = [...byId.values()].sort((a, b) => b.at - a.at);
    for (const id of this.store.searchMessageChats(q.trim(), 20)) {
      const c = this.store.chat(id);
      if (c && !byId.has(id)) named.push(this.chatOut(c, last.get(id)));
    }
    return { chats: named.slice(0, 40) };
  }

  async members(id: string): Promise<{ members: { id: string; name: string; phone: string | null; admin: boolean }[] }> {
    this.ready();
    if (!CHAT_ID.test(id)) throw new HttpError(400, "id: a WhatsApp chat jid");
    if (!isGroup(id)) return { members: [] };
    const members = await this.backend.members(id).catch((e) => {
      throw new HttpError(502, (e as Error).message || "could not load members");
    });
    return { members };
  }

  /** The chat's picture, or null. */
  async avatar(id: string): Promise<{ bytes: Uint8Array } | null> {
    if (!AVATAR_JID.test(id)) return null;
    const bytes = await this.avatars.get(this.names.canon(id));
    return bytes ? { bytes } : null;
  }

  /** Path and type of a message's media, downloading it once. */
  async media(id: string): Promise<{ path: string; type: string; inline: boolean; filename: string | null }> {
    if (!MSG_ID.test(id)) throw new HttpError(404, "not found");
    const m = this.store.messageById(id);
    if (!m || !m.has_media) throw new HttpError(404, "no media for this message");
    const path = await this.mediaCache.get(m.chat, m.id, m.size, () => this.backend.downloadMedia(ref(m)));
    return { path, ...servedType(m.mimetype), filename: m.filename };
  }

  // ---- uploads (POST /upload streams the body to disk; /send then names it by token)

  newUpload(): { id: string; path: string } {
    const id = randomBytes(12).toString("hex");
    return { id, path: join(this.cfg.uploadDir, id) };
  }

  finishUpload(id: string, name: string | null, mimetype: string | null, size: number): void {
    this.store.addUpload({ id, name, mimetype, size, at: Date.now() });
  }

  async dropUpload(id: string): Promise<void> {
    this.store.deleteUpload(id);
    await rm(join(this.cfg.uploadDir, id), { force: true });
  }

  async expireUploads(): Promise<void> {
    for (const u of this.store.uploadsOlderThan(Date.now() - UPLOAD_TTL)) await this.dropUpload(u.id).catch(() => {});
  }

  // ---- actions

  emitChat(id: string, msg?: string): void {
    this.hub.emit({ type: "chat", id, ...(msg ? { msg } : {}) });
  }

  private target(chat: string): string {
    if (!CHAT_ID.test(chat)) throw new HttpError(400, "id: a WhatsApp chat jid");
    return this.names.canon(chat);
  }

  private own(id: string): MsgRow {
    if (!MSG_ID.test(id)) throw new HttpError(400, "id: a message id");
    const m = this.store.messageById(id);
    if (!m) throw new HttpError(404, "unknown message");
    return m;
  }

  async send(body: Record<string, unknown>): Promise<{ ok: true; id: string; at: number }> {
    const chat = this.target(String(body.id ?? ""));
    const text = typeof body.text === "string" ? body.text : "";
    const media = body.media && typeof body.media === "object" ? (body.media as Record<string, unknown>) : undefined;
    if (!media && !text.trim()) throw new HttpError(400, "nothing to send");
    this.ready();

    let sendMedia: SendMedia | undefined;
    let token: string | undefined;
    if (media) {
      const given = media.mimetype ? String(media.mimetype) : "";
      const mimetype = given || "application/octet-stream";
      const filename = media.filename ? String(media.filename).replace(/[\r\n/\\]+/g, "_").slice(0, 255) : undefined;
      const asDocument = media.asDocument === true || undefined;
      if (typeof media.path === "string") {
        // A file on this machine under WA_SEND_DIRS: type from its name unless given; not a picture or video = document.
        const f = await localFile(media.path, this.cfg.sendDirs);
        const type = given || f.mimetype;
        sendMedia = { mimetype: type, filename: filename ?? f.name, asDocument: asDocument ?? (kindOf(type) === "document" || undefined), path: f.path };
      } else if (media.file !== undefined) {
        token = String(media.file);
        if (!UPLOAD_ID.test(token)) throw new HttpError(400, "media.file: an upload token");
        const u = this.store.upload(token);
        if (!u) throw new HttpError(404, "upload not found (expired?)");
        sendMedia = { mimetype, filename: filename ?? u.name ?? undefined, asDocument, path: join(this.cfg.uploadDir, token) };
      } else if (typeof media.data === "string" && media.data) {
        const data = Buffer.from(media.data, "base64");
        if (!data.length) throw new HttpError(400, "attachment is empty");
        if (data.length > INLINE_MAX) throw new HttpError(413, "attachment too large for inline data, use /upload");
        sendMedia = { mimetype, filename, asDocument, data };
      } else throw new HttpError(400, "attachment missing");
    }

    let quoted: SendReq["quoted"];
    if (body.quoted) {
      const q = this.store.message(chat, String(body.quoted)) ?? this.store.messageById(String(body.quoted));
      // A quote that is gone must not stop the message
      if (q) quoted = { ref: ref(q), body: q.body };
    }
    const mentions = Array.isArray(body.mentions)
      ? [...new Set(body.mentions.map((m) => String(m).trim()).filter(Boolean).map((m) => (/^\d{5,20}$/.test(m) ? `${m}@s.whatsapp.net` : normJid(m))).filter((m) => CHAT_ID.test(m) && !isGroup(m)))]
      : undefined;

    const sent = await this.backend.send({ chat, text, quoted, mentions: mentions?.length ? mentions : undefined, media: sendMedia });
    if (token) await this.dropUpload(token).catch(() => {});
    return { ok: true, id: sent.id, at: sent.at };
  }

  /** Name, size, type and how WhatsApp will show a file that /send may send by path (403 outside WA_SEND_DIRS). */
  fileInfo(path: string): Promise<LocalFile> {
    return localFile(path, this.cfg.sendDirs);
  }

  /** Reaction on a message; "" removes ours (one reaction per person and message). */
  async react(msgId: string, emoji: string): Promise<{ ok: true }> {
    const m = this.own(msgId);
    if (m.type === "revoked") throw new HttpError(400, "message was deleted");
    this.ready();
    await this.backend.react(ref(m), emoji);
    this.store.setReaction(m.chat, m.id, "me", emoji, Date.now());
    this.emitChat(m.chat, m.id);
    return { ok: true };
  }

  async edit(msgId: string, text: string): Promise<{ ok: true }> {
    const m = this.own(msgId);
    if (!m.from_me || m.type !== "chat") throw new HttpError(403, "only your own text messages can be edited");
    if (!text.trim()) throw new HttpError(400, "text is empty");
    this.ready();
    await this.backend.edit(ref(m), text);
    this.store.editMessage(m.chat, m.id, text);
    this.emitChat(m.chat, m.id);
    return { ok: true };
  }

  async delete(msgId: string): Promise<{ ok: true }> {
    const m = this.own(msgId);
    if (!m.from_me) throw new HttpError(403, "only your own messages can be deleted");
    this.ready();
    await this.backend.revoke(ref(m));
    this.store.revokeMessage(m.chat, m.id);
    this.emitChat(m.chat, m.id);
    return { ok: true };
  }

  /** Keep a chat unread (marks it so on the phone too). */
  async unread(chatId: string): Promise<{ ok: true }> {
    const chat = this.target(chatId);
    this.ready();
    const last = this.store.lastMessage(chat);
    await this.backend.markUnread(chat, last ? ref(last) : null);
    this.store.touchChat(chat, isGroup(chat));
    this.store.setChat(chat, { marked_unread: true });
    this.emitChat(chat);
    return { ok: true };
  }

  /** The only place a read receipt is ever sent: an explicit POST /seen (the user opened the chat). */
  async seen(chatId: string): Promise<{ ok: true }> {
    const chat = this.target(chatId);
    this.ready();
    const row = this.store.chat(chat);
    if (row && (row.unread > 0 || row.marked_unread)) {
      const msgs = this.store.incoming(chat, Math.min(Math.max(row.unread, 1), 100));
      await this.backend.markRead(chat, msgs.map(ref));
      this.store.setChat(chat, { unread: 0, marked_unread: false });
      this.emitChat(chat);
    }
    return { ok: true };
  }
}

