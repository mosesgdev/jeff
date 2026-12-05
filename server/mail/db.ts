// The local copy of every mailbox: SQLite (node:sqlite) with an FTS5 index. The UI reads only from
// here, so it never waits on Gmail. File mode 600 in data/mail.noindex/ (".noindex": Spotlight
// leaves it alone). MAIL_DB overrides the path (tests).
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync } from "node:fs";
import { dataPath } from "../core/config.ts";

const SCHEMA = `
create table if not exists box(
  id text primary key, email text, history_id text,
  backfill_token text, backfill_done int default 0, recent_done int default 0,
  threads_seen int default 0, synced_at text);
create table if not exists thread(
  box text, id text, subject text, last_at int, last_from text, last_addr text, snippet text,
  msg_count int, unread int, starred int, in_inbox int, has_attach int, labels text,
  last_is_me int, hist text, primary key(box, id));
create table if not exists message(
  box text, id text, thread text, at int, from_name text, from_addr text, to_addrs text, cc_addrs text,
  subject text, snippet text, body_text text, body_html text, labels text, is_me int,
  message_id text, in_reply_to text, refs text, reply_to text, auto int default 0, primary key(box, id));
create table if not exists attachment(box text, message text, part text, aid text, name text, mime text, size int, cid text);
create virtual table if not exists mail_fts using fts5(
  subject, body, from_name, from_addr, to_addrs, box unindexed, message unindexed, thread unindexed,
  tokenize='unicode61 remove_diacritics 2');
create table if not exists sender_area(key text primary key, area text, at text);
create table if not exists jeff_note(box text, thread text, kind text, hist text, text text, chat text, at text, primary key(box, thread, kind));
create index if not exists thread_inbox on thread(in_inbox, last_at desc);
create index if not exists message_thread on message(box, thread, at);
create index if not exists attachment_message on attachment(box, message);
`;

let db: DatabaseSync | null = null;
export function mailDb(): DatabaseSync {
  if (db) return db;
  const file = process.env.MAIL_DB ?? dataPath("mail.noindex", "mail.db");
  const fresh = !existsSync(file);
  db = new DatabaseSync(file);
  db.exec("pragma journal_mode=wal; pragma synchronous=normal;");
  db.exec(SCHEMA);
  if (fresh) chmodSync(file, 0o600);
  return db;
}

export function tx<T>(fn: () => T): T {
  const d = mailDb();
  d.exec("begin");
  try {
    const out = fn();
    d.exec("commit");
    return out;
  } catch (e) {
    d.exec("rollback");
    throw e;
  }
}
