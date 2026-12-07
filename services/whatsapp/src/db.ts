// SQLite store (node:sqlite): chats, messages, reactions, names (saved / push / group names + the LID <-> phone
// pairing), uploads metadata and the raw WhatsApp messages media downloads and retries need.
import { DatabaseSync } from "node:sqlite";
import { chmodSync } from "node:fs";

export interface ChatRow {
  id: string;
  is_group: number;
  at: number;
  unread: number;
  marked_unread: number;
  pinned: number;
  archived: number;
  muted: number;
}

export interface MsgRow {
  chat: string;
  id: string;
  at: number;
  from_me: number;
  /** Canonical jid of the author (the participant in groups, the chat itself in 1:1, our own id when from_me). */
  sender: string | null;
  /** The participant jid exactly as WhatsApp keyed the message (needed to quote or react in LID-addressed groups). */
  sender_raw: string | null;
  type: string;
  body: string;
  has_media: number;
  mimetype: string | null;
  filename: string | null;
  size: number | null;
  quoted_id: string | null;
  quoted_body: string | null;
  quoted_sender: string | null;
  ack: number | null;
  edited: number;
}

export interface ReactionRow {
  chat: string;
  msg: string;
  /** Canonical jid of the reactor, or "me". */
  sender: string;
  emoji: string;
  at: number;
}

export interface NameRow {
  jid: string;
  alt: string | null;
  saved: string | null;
  push: string | null;
  subject: string | null;
}

export interface UploadRow {
  id: string;
  name: string | null;
  mimetype: string | null;
  size: number;
  at: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  is_group INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0,
  marked_unread INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  chat TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  from_me INTEGER NOT NULL DEFAULT 0,
  sender TEXT,
  sender_raw TEXT,
  type TEXT NOT NULL DEFAULT 'chat',
  body TEXT NOT NULL DEFAULT '',
  has_media INTEGER NOT NULL DEFAULT 0,
  mimetype TEXT,
  filename TEXT,
  size INTEGER,
  quoted_id TEXT,
  quoted_body TEXT,
  quoted_sender TEXT,
  ack INTEGER,
  edited INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat, id)
);
CREATE INDEX IF NOT EXISTS messages_chat_at ON messages (chat, at);
CREATE INDEX IF NOT EXISTS messages_id ON messages (id);
CREATE TABLE IF NOT EXISTS reactions (
  chat TEXT NOT NULL,
  msg TEXT NOT NULL,
  sender TEXT NOT NULL,
  emoji TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat, msg, sender)
);
CREATE TABLE IF NOT EXISTS names (
  jid TEXT PRIMARY KEY,
  alt TEXT,
  saved TEXT,
  push TEXT,
  subject TEXT
);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  name TEXT,
  mimetype TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS raw (
  chat TEXT NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (chat, id)
);
`;

const b = (v: unknown): number => (v ? 1 : 0);

export class Store {
  db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") {
      try {
        chmodSync(file, 0o600);
      } catch {
        // best effort; the state dir itself is 0700
      }
    }
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  depth = 0;

  /** One transaction; nested calls (a pairing learned while ingesting) join the outer one. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN");
    this.depth++;
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }

  // ---- chats

  chat(id: string): ChatRow | undefined {
    return this.db.prepare("SELECT * FROM chats WHERE id = ?").get(id) as ChatRow | undefined;
  }

  allChats(): ChatRow[] {
    return this.db.prepare("SELECT * FROM chats ORDER BY at DESC").all() as unknown as ChatRow[];
  }

  /** Creates the chat row when missing; `at` only ever moves forward. */
  touchChat(id: string, isGroup: boolean, at = 0): void {
    this.db
      .prepare("INSERT INTO chats (id, is_group, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET at = MAX(at, excluded.at), is_group = excluded.is_group")
      .run(id, b(isGroup), at);
  }

  setChat(id: string, f: Partial<{ unread: number; marked_unread: boolean; pinned: boolean; archived: boolean; muted: boolean }>): void {
    const sets: string[] = [];
    const vals: number[] = [];
    if (f.unread !== undefined) (sets.push("unread = ?"), vals.push(Math.max(0, Math.floor(f.unread))));
    if (f.marked_unread !== undefined) (sets.push("marked_unread = ?"), vals.push(b(f.marked_unread)));
    if (f.pinned !== undefined) (sets.push("pinned = ?"), vals.push(b(f.pinned)));
    if (f.archived !== undefined) (sets.push("archived = ?"), vals.push(b(f.archived)));
    if (f.muted !== undefined) (sets.push("muted = ?"), vals.push(b(f.muted)));
    if (!sets.length) return;
    this.db.prepare(`UPDATE chats SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
  }

  bumpUnread(id: string): void {
    this.db.prepare("UPDATE chats SET unread = unread + 1 WHERE id = ?").run(id);
  }

  /** Moves everything keyed by a LID chat onto its phone-number chat once the pairing is known. Returns true when something moved. */
  migrateChat(from: string, to: string): boolean {
    if (from === to || !this.chat(from)) return false;
    this.tx(() => {
      const f = this.chat(from)!;
      this.touchChat(to, !!f.is_group, f.at);
      const t = this.chat(to)!;
      this.db
        .prepare("UPDATE chats SET unread = ?, marked_unread = ?, pinned = ?, archived = ?, muted = ? WHERE id = ?")
        .run(Math.max(t.unread, f.unread), t.marked_unread | f.marked_unread, t.pinned | f.pinned, t.archived | f.archived, t.muted | f.muted, to);
      this.db.prepare("UPDATE OR IGNORE messages SET chat = ? WHERE chat = ?").run(to, from);
      this.db.prepare("DELETE FROM messages WHERE chat = ?").run(from);
      this.db.prepare("UPDATE OR IGNORE reactions SET chat = ? WHERE chat = ?").run(to, from);
      this.db.prepare("DELETE FROM reactions WHERE chat = ?").run(from);
      this.db.prepare("UPDATE OR IGNORE raw SET chat = ? WHERE chat = ?").run(to, from);
      this.db.prepare("DELETE FROM raw WHERE chat = ?").run(from);
      this.db.prepare("DELETE FROM chats WHERE id = ?").run(from);
    });
    return true;
  }

  migrateSender(from: string, to: string): void {
    this.db.prepare("UPDATE messages SET sender = ? WHERE sender = ?").run(to, from);
    this.db.prepare("UPDATE OR IGNORE reactions SET sender = ? WHERE sender = ?").run(to, from);
  }

  // ---- messages

  /** Inserts a message unless (chat, id) is known. Returns true when it was new. */
  insertMessage(m: Omit<MsgRow, "ack" | "edited"> & { ack?: number | null; edited?: number }): boolean {
    const r = this.db
      .prepare(
        `INSERT INTO messages (chat, id, at, from_me, sender, sender_raw, type, body, has_media, mimetype, filename, size, quoted_id, quoted_body, quoted_sender, ack, edited)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chat, id) DO NOTHING`,
      )
      .run(m.chat, m.id, m.at, m.from_me, m.sender, m.sender_raw, m.type, m.body, m.has_media, m.mimetype, m.filename, m.size, m.quoted_id, m.quoted_body, m.quoted_sender, m.ack ?? null, m.edited ?? 0);
    return Number(r.changes) > 0;
  }

  message(chat: string, id: string): MsgRow | undefined {
    return this.db.prepare("SELECT * FROM messages WHERE chat = ? AND id = ?").get(chat, id) as MsgRow | undefined;
  }

  /** The API names a message by its id alone. */
  messageById(id: string): MsgRow | undefined {
    return this.db.prepare("SELECT * FROM messages WHERE id = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(id) as MsgRow | undefined;
  }

  /** The newest `limit` messages of a chat, oldest first. */
  messages(chat: string, limit: number): MsgRow[] {
    return this.db
      .prepare("SELECT * FROM (SELECT rowid AS rid, * FROM messages WHERE chat = ? ORDER BY at DESC, rowid DESC LIMIT ?) ORDER BY at ASC, rid ASC")
      .all(chat, limit) as unknown as MsgRow[];
  }

  lastMessage(chat: string): MsgRow | undefined {
    return this.db.prepare("SELECT * FROM messages WHERE chat = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(chat) as MsgRow | undefined;
  }

  /** Last message of every chat in one query. */
  lastMessages(): Map<string, MsgRow> {
    const rows = this.db
      .prepare("SELECT m.* FROM messages m WHERE m.rowid = (SELECT m2.rowid FROM messages m2 WHERE m2.chat = m.chat ORDER BY m2.at DESC, m2.rowid DESC LIMIT 1)")
      .all() as unknown as MsgRow[];
    return new Map(rows.map((r) => [r.chat, r]));
  }

  /** The newest incoming messages of a chat (what a read receipt names). */
  incoming(chat: string, limit: number): MsgRow[] {
    return this.db.prepare("SELECT * FROM messages WHERE chat = ? AND from_me = 0 AND type != 'revoked' ORDER BY at DESC, rowid DESC LIMIT ?").all(chat, limit) as unknown as MsgRow[];
  }

  editMessage(chat: string, id: string, body: string): boolean {
    return Number(this.db.prepare("UPDATE messages SET body = ?, edited = 1 WHERE chat = ? AND id = ? AND type != 'revoked'").run(body, chat, id).changes) > 0;
  }

  revokeMessage(chat: string, id: string): boolean {
    this.db.prepare("DELETE FROM reactions WHERE chat = ? AND msg = ?").run(chat, id);
    return Number(this.db.prepare("UPDATE messages SET type = 'revoked', body = '', has_media = 0, quoted_id = NULL, quoted_body = NULL, quoted_sender = NULL WHERE chat = ? AND id = ?").run(chat, id).changes) > 0;
  }

  /** Acks only move forward (1 sent, 2 delivered, 3 read, 4 played). */
  setAck(chat: string, id: string, ack: number): boolean {
    return Number(this.db.prepare("UPDATE messages SET ack = ? WHERE chat = ? AND id = ? AND from_me = 1 AND COALESCE(ack, -1) < ?").run(ack, chat, id, ack).changes) > 0;
  }

  searchMessageChats(q: string, limit: number): string[] {
    const rows = this.db
      .prepare("SELECT chat, MAX(at) AS at FROM messages WHERE type != 'revoked' AND instr(lower(body), lower(?)) > 0 GROUP BY chat ORDER BY at DESC LIMIT ?")
      .all(q, limit) as unknown as { chat: string }[];
    return rows.map((r) => r.chat);
  }

  counts(): { chats: number; messages: number } {
    const c = this.db.prepare("SELECT (SELECT COUNT(*) FROM chats) AS chats, (SELECT COUNT(*) FROM messages) AS messages").get() as unknown as { chats: number; messages: number };
    return { chats: Number(c.chats), messages: Number(c.messages) };
  }

  // ---- reactions

  setReaction(chat: string, msg: string, sender: string, emoji: string, at: number): void {
    if (!emoji) {
      this.db.prepare("DELETE FROM reactions WHERE chat = ? AND msg = ? AND sender = ?").run(chat, msg, sender);
      return;
    }
    this.db
      .prepare("INSERT INTO reactions (chat, msg, sender, emoji, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chat, msg, sender) DO UPDATE SET emoji = excluded.emoji, at = excluded.at")
      .run(chat, msg, sender, emoji, at);
  }

  reactions(chat: string, ids: string[]): Map<string, ReactionRow[]> {
    const out = new Map<string, ReactionRow[]>();
    if (!ids.length) return out;
    const rows = this.db.prepare("SELECT * FROM reactions WHERE chat = ? ORDER BY at ASC").all(chat) as unknown as ReactionRow[];
    const want = new Set(ids);
    for (const r of rows) {
      if (!want.has(r.msg)) continue;
      const l = out.get(r.msg) ?? [];
      l.push(r);
      out.set(r.msg, l);
    }
    return out;
  }

  // ---- raw WhatsApp messages (media keys, retry payloads)

  putRaw(chat: string, id: string, json: string): void {
    this.db.prepare("INSERT INTO raw (chat, id, json) VALUES (?, ?, ?) ON CONFLICT(chat, id) DO UPDATE SET json = excluded.json").run(chat, id, json);
  }

  getRaw(chat: string, id: string): string | undefined {
    return (this.db.prepare("SELECT json FROM raw WHERE chat = ? AND id = ?").get(chat, id) as { json: string } | undefined)?.json;
  }

  /** Any chat's raw message with this id (retry lookups only know the key's id). */
  getRawById(id: string): string | undefined {
    return (this.db.prepare("SELECT json FROM raw WHERE id = ? LIMIT 1").get(id) as { json: string } | undefined)?.json;
  }

  // ---- names

  names(): NameRow[] {
    return this.db.prepare("SELECT * FROM names").all() as unknown as NameRow[];
  }

  putName(r: NameRow): void {
    this.db
      .prepare("INSERT INTO names (jid, alt, saved, push, subject) VALUES (?, ?, ?, ?, ?) ON CONFLICT(jid) DO UPDATE SET alt = excluded.alt, saved = excluded.saved, push = excluded.push, subject = excluded.subject")
      .run(r.jid, r.alt, r.saved, r.push, r.subject);
  }

  // ---- uploads

  addUpload(u: UploadRow): void {
    this.db.prepare("INSERT INTO uploads (id, name, mimetype, size, at) VALUES (?, ?, ?, ?, ?)").run(u.id, u.name, u.mimetype, u.size, u.at);
  }

  upload(id: string): UploadRow | undefined {
    return this.db.prepare("SELECT * FROM uploads WHERE id = ?").get(id) as UploadRow | undefined;
  }

  deleteUpload(id: string): void {
    this.db.prepare("DELETE FROM uploads WHERE id = ?").run(id);
  }

  uploadsOlderThan(at: number): UploadRow[] {
    return this.db.prepare("SELECT * FROM uploads WHERE at < ?").all(at) as unknown as UploadRow[];
  }
}
