// Writing fetched Gmail threads into the local copy and reading them back for the pages.
import { mailDb, tx } from "./db.ts";
import { parseMessage, type Parsed } from "./parse.ts";

const NOISY = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS", "CATEGORY_UPDATES"];

export type ThreadRow = {
  box: string; id: string; subject: string; last_at: number; last_from: string; last_addr: string; snippet: string;
  msg_count: number; unread: number; starred: number; in_inbox: number; has_attach: number; labels: string; last_is_me: number; hist?: string;
};

function removeRows(box: string, thread: string) {
  const d = mailDb();
  const ids = (d.prepare("select id from message where box=? and thread=?").all(box, thread) as { id: string }[]).map((r) => r.id);
  for (const id of ids) d.prepare("delete from attachment where box=? and message=?").run(box, id);
  d.prepare("delete from mail_fts where box=? and thread=?").run(box, thread);
  d.prepare("delete from message where box=? and thread=?").run(box, thread);
  d.prepare("delete from thread where box=? and id=?").run(box, thread);
}

/** Replaces one thread (Gmail threads.get format=full). Drafts are kept but don't shape the row. */
export function saveThread(box: string, t: any) {
  const msgs: Parsed[] = (t.messages ?? []).map(parseMessage);
  const d = mailDb();
  tx(() => {
    removeRows(box, String(t.id));
    const insM = d.prepare(
      `insert into message(box,id,thread,at,from_name,from_addr,to_addrs,cc_addrs,subject,snippet,body_text,body_html,labels,is_me,message_id,in_reply_to,refs,reply_to,auto)
       values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const insA = d.prepare("insert into attachment(box,message,part,aid,name,mime,size,cid) values(?,?,?,?,?,?,?,?)");
    const insF = d.prepare("insert into mail_fts(subject,body,from_name,from_addr,to_addrs,box,message,thread) values(?,?,?,?,?,?,?,?)");
    for (const m of msgs) {
      const me = m.labels.includes("SENT") ? 1 : 0;
      insM.run(box, m.id, m.thread, m.at, m.fromName, m.fromAddr, m.to, m.cc, m.subject, m.snippet, m.text, m.html || null, m.labels.join(" "), me, m.messageId, m.inReplyTo, m.refs, m.replyTo, m.auto ? 1 : 0);
      for (const a of m.attachments) insA.run(box, m.id, a.part, a.aid, a.name, a.mime, a.size, a.cid);
      if (!m.labels.includes("DRAFT")) insF.run(m.subject, m.text.slice(0, 100_000), m.fromName, m.fromAddr, [m.to, m.cc].filter(Boolean).join(", "), box, m.id, m.thread);
    }
    const real = msgs.filter((m) => !m.labels.includes("DRAFT")).sort((a, b) => a.at - b.at);
    if (!real.length) return;
    const last = real.at(-1)!;
    const labels = new Set(real.flatMap((m) => m.labels));
    d.prepare(
      `insert into thread(box,id,subject,last_at,last_from,last_addr,snippet,msg_count,unread,starred,in_inbox,has_attach,labels,last_is_me,hist)
       values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      box, String(t.id), real[0].subject || last.subject, last.at, last.fromName, last.fromAddr, last.snippet, real.length,
      real.some((m) => m.labels.includes("UNREAD")) ? 1 : 0, labels.has("STARRED") ? 1 : 0, labels.has("INBOX") ? 1 : 0,
      real.some((m) => m.attachments.length) ? 1 : 0, [...labels].join(" "), last.labels.includes("SENT") ? 1 : 0, String(t.historyId ?? ""),
    );
  });
}

export const deleteThread = (box: string, thread: string) => tx(() => removeRows(box, thread));
export const threadHist = (box: string, id: string) => ((mailDb().prepare("select hist from thread where box=? and id=?").get(box, id) as any)?.hist as string) ?? null;
export const threadRow = (box: string, id: string) => (mailDb().prepare("select * from thread where box=? and id=?").get(box, id) as unknown as ThreadRow) ?? null;

export const isNoisy = (labels: string) => NOISY.some((l) => labels.includes(l));

export type Folder = "inbox" | "sent" | "starred" | "all";
const FOLDER_SQL: Record<Folder, string> = {
  inbox: "in_inbox=1",
  sent: "labels like '%SENT%'",
  starred: "starred=1",
  all: "1=1",
};

export function listThreads(boxes: string[], folder: Folder, limit = 60, before?: number): ThreadRow[] {
  if (!boxes.length) return [];
  const where = `box in (${boxes.map(() => "?").join(",")}) and ${FOLDER_SQL[folder]}${before ? " and last_at<?" : ""}`;
  return mailDb().prepare(`select * from thread where ${where} order by last_at desc limit ?`).all(...boxes, ...(before ? [before] : []), limit) as unknown as ThreadRow[];
}

export function threadMessages(box: string, thread: string) {
  const d = mailDb();
  const msgs = d.prepare("select id,at,from_name,from_addr,to_addrs,cc_addrs,reply_to,message_id,refs,subject,body_text,labels,is_me,auto,(body_html is not null) as has_html from message where box=? and thread=? and labels not like '%DRAFT%' order by at").all(box, thread) as any[];
  const att = d.prepare("select part,name,mime,size,cid from attachment where box=? and message=?");
  return msgs.map((m) => ({ ...m, attachments: att.all(box, m.id) }));
}

export const messageRow = (box: string, id: string) => (mailDb().prepare("select * from message where box=? and id=?").get(box, id) as any) ?? null;

/** Full-text search, newest thread per hit first. */
export function search(boxes: string[], q: string, limit = 40): ThreadRow[] {
  const words = q.trim().split(/\s+/).filter(Boolean).map((w) => `"${w.replace(/"/g, "")}"*`);
  if (!words.length || !boxes.length) return [];
  const rows = mailDb()
    .prepare(`select distinct box, thread from mail_fts where mail_fts match ? and box in (${boxes.map(() => "?").join(",")}) limit 400`)
    .all(words.join(" "), ...boxes) as { box: string; thread: string }[];
  return rows.map((r) => threadRow(r.box, r.thread)).filter(Boolean).sort((a, b) => b.last_at - a.last_at).slice(0, limit);
}

/** Labels changed locally right after a write, so the page sees it before the next sync tick. */
export function patchLabels(box: string, thread: string, add: string[], remove: string[]) {
  const row = threadRow(box, thread);
  if (!row) return;
  const labels = new Set(row.labels.split(" ").filter(Boolean));
  add.forEach((l) => labels.add(l));
  remove.forEach((l) => labels.delete(l));
  mailDb()
    .prepare("update thread set labels=?, unread=?, in_inbox=?, starred=? where box=? and id=?")
    .run([...labels].join(" "), labels.has("UNREAD") ? 1 : 0, labels.has("INBOX") ? 1 : 0, labels.has("STARRED") ? 1 : 0, box, thread);
}

export function counts(box: string) {
  const d = mailDb();
  const one = (sql: string) => Number((d.prepare(sql).get(box) as any)?.n ?? 0);
  return { threads: one("select count(*) n from thread where box=?"), inbox: one("select count(*) n from thread where box=? and in_inbox=1"), unread: one("select count(*) n from thread where box=? and in_inbox=1 and unread=1") };
}

/** One attachment of a message, by its part id or by its Content-ID (inline pictures). */
export function attachmentRow(box: string, message: string, by: { part?: string; cid?: string }) {
  const d = mailDb();
  const q = by.cid !== undefined ? d.prepare("select * from attachment where box=? and message=? and cid=?").get(box, message, by.cid) : d.prepare("select * from attachment where box=? and message=? and part=?").get(box, message, by.part ?? "");
  return (q as { part: string; aid: string; name: string; mime: string; size: number; cid: string | null } | undefined) ?? null;
}
export const attachmentsOf = (box: string, message: string) => mailDb().prepare("select * from attachment where box=? and message=?").all(box, message) as { part: string; aid: string; name: string; mime: string; size: number; cid: string | null }[];
