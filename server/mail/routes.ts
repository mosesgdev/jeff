// /api/mail/*: lists and threads from the local copy; writes (read, archive, star, send) only on an
// explicit click, each sent to Gmail first and then mirrored locally. Jeff's summaries and drafts
// are text only: nothing here lets Jeff send.
import { withMailDraft } from "../eingang/replies.ts";
import type { ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { HttpError, need, route } from "../core/http.ts";
import { dataPath, config } from "../core/config.ts";
import { publish } from "../core/live.ts";
import { gmail, mailbox, mailboxes } from "./transport.ts";
import { attachmentRow, attachmentsOf, listThreads, messageRow, patchLabels, search, threadMessages, threadRow, type Folder } from "./store.ts";
import { toMailHtml } from "../../web/src/lib/richtext.ts";
import { inboxSplit } from "./needsYou.ts";
import { mailStatus, syncNow } from "./sync.ts";
import { frameStyle, isDesigned, safeMailHtml } from "./html.ts";
import { ADDR, addresses, forwarded, fwdSubject, quoted, rawMail, reSubject, type OutFile } from "./compose.ts";
import { areaOf, senderKey, setSenderArea, withArea } from "./areas.ts";
import { dropNote, notesOf, runJeff, type Kind } from "./jeff.ts";

const FOLDERS: Folder[] = ["inbox", "sent", "starred", "all"];
const boxesOf = (q: URLSearchParams) => {
  const want = q.get("box");
  return mailboxes().filter((b) => (want ? b.id === want : b.mode === "live")).map((b) => b.id);
};

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** Mail HTML for a sandboxed frame: no scripts, nothing loads from the sender except through us. */
function sendHtml(res: ServerResponse, box: string, message: string, html: string) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    "Cache-Control": "no-store",
  });
  const cid = (c: string) => `/api/mail/${encodeURIComponent(box)}/cid/${encodeURIComponent(message)}/${encodeURIComponent(c)}`;
  const designed = isDesigned(html);
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="jeff-mail" content="${designed ? "designed" : "plain"}"><base target="_blank">${frameStyle(designed)}${safeMailHtml(html, cid)}`);
}

/** An attachment's bytes, from the disk cache or Gmail (then cached, mode 600). */
async function attachmentBytes(box: string, message: string, a: { part: string; aid: string }) {
  const file = dataPath("mail.noindex", "att", box, `${message}-${a.part.replace(/[^\w.-]/g, "_")}`);
  if (existsSync(file)) return readFile(file);
  const r = await gmail(box, `messages/${encodeURIComponent(message)}/attachments/${encodeURIComponent(a.aid)}`);
  const data = Buffer.from(String(r.data ?? ""), "base64url");
  await writeFile(file, data, { mode: 0o600 });
  return data;
}

// Types a browser may show inline from our origin without running anything. Everything else downloads.
const INLINE = /^(image\/(png|jpe?g|gif|webp|bmp|heic|avif)|application\/pdf|text\/plain)$/i;
const attachHeaders = (name: string, mime: string, inline: boolean) => ({
  "Content-Type": INLINE.test(mime) ? mime : "application/octet-stream",
  "Content-Disposition": `${inline && INLINE.test(mime) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; plugin-types application/pdf; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, max-age=86400",
});

const PRIVATE = /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|::1$|::ffff:|f[cd][0-9a-f]{2}:|fe80:)/i;
async function publicHost(host: string) {
  const h = host.replace(/^\[|\]$/g, "");
  if (PRIVATE.test(h)) return false;
  if (isIP(h)) return true;
  try {
    const all = await lookup(h, { all: true });
    return all.length > 0 && all.every((a) => !PRIVATE.test(a.address));
  } catch {
    return false;
  }
}

/** Remote images for the frame: fetched by the server, redirects checked hop by hop. */
async function fetchImage(start: string) {
  let url = new URL(start);
  for (let hop = 0; hop < 5; hop++) {
    if (!/^https?:$/.test(url.protocol) || !(await publicHost(url.hostname))) throw new HttpError(400, "not allowed");
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", Accept: "image/avif,image/webp,image/png,image/*,*/*;q=0.8" } });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = new URL(r.headers.get("location")!, url);
      continue;
    }
    const body = Buffer.from(await r.arrayBuffer());
    let type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) type = sniff(body);
    if (!r.ok || !type || type === "image/svg+xml") throw new HttpError(404, "no image");
    return { type, body };
  }
  throw new HttpError(404, "too many redirects");
}
function sniff(b: Buffer) {
  const h = b.subarray(0, 12).toString("hex");
  if (h.startsWith("89504e47")) return "image/png";
  if (h.startsWith("ffd8ff")) return "image/jpeg";
  if (h.startsWith("47494638")) return "image/gif";
  if (h.startsWith("52494646") && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return "";
}

type SendBody = { to?: string; cc?: string; bcc?: string; subject?: string; body?: string; /** A formatted draft's HTML; cleaned again here, sent beside the plain body. */ html?: string; reply?: { thread: string; all?: boolean; quote?: boolean }; forward?: { thread: string; message: string; files?: boolean }; files?: { name: string; mime: string; data: string }[] };

/** Alex's mail (only on his click, after the page's 8 s hold): new, reply, reply all or forward. */
async function send(boxId: string, b: SendBody) {
  const box = mailbox(boxId);
  const to = addresses(need(b.to, "to"));
  const cc = addresses(b.cc ?? "");
  const bcc = addresses(b.bcc ?? "");
  const body = String(b.body ?? "");
  if (!to.length || ![...to, ...cc, ...bcc].every((a) => ADDR.test(a))) throw new HttpError(400, "Ungültige Adresse");
  const files: OutFile[] = (b.files ?? []).map((f) => ({ name: String(f.name || "Anhang"), mime: String(f.mime || "application/octet-stream"), data: Buffer.from(String(f.data ?? ""), "base64") }));
  let subject = String(b.subject ?? "");
  let text = body;
  let threadId: string | undefined;
  let inReplyTo: string | null = null;
  let refs: string | null = null;
  let from = box.email;
  if (b.reply) {
    const t = threadRow(box.id, b.reply.thread);
    if (!t) throw new HttpError(404, "unknown thread");
    const msgs = threadMessages(box.id, b.reply.thread) as any[];
    const last = msgs.at(-1);
    threadId = b.reply.thread;
    subject = subject || reSubject(t.subject || "");
    inReplyTo = last?.message_id ?? null;
    refs = last?.refs ?? null;
    // Reply from the address the mail went to (info@ instead of the personal address), when it is one of this
    // mailbox's domain; Gmail sends it under the account's own address if that alias is not set up.
    const dom = box.email.split("@")[1]?.toLowerCase();
    const lastIn = [...msgs].reverse().find((m) => !m.is_me);
    const got = lastIn ? addresses(`${lastIn.to_addrs ?? ""},${lastIn.cc_addrs ?? ""}`) : [];
    from = got.find((a) => a === box.email.toLowerCase()) ?? got.find((a) => dom && a.endsWith("@" + dom)) ?? box.email;
    if (b.reply.quote !== false && last) text = `${body.trimEnd()}\n\n${quoted(last)}`;
  } else if (b.forward) {
    const m = (threadMessages(box.id, b.forward.thread) as any[]).find((x) => x.id === b.forward!.message);
    if (!m) throw new HttpError(404, "unknown message");
    subject = subject || fwdSubject(m.subject || "");
    text = `${body.trimEnd()}\n\n${forwarded(m)}`;
    if (b.forward.files !== false) for (const a of attachmentsOf(box.id, m.id).filter((x) => x.name && !x.cid)) files.push({ name: a.name, mime: a.mime, data: await attachmentBytes(box.id, m.id, a) });
  }
  if (!subject.trim()) throw new HttpError(400, "Betreff fehlt");
  if (!text.trim()) throw new HttpError(400, "Die Mail ist leer");
  if (files.reduce((n, f) => n + f.data.length, 0) > 24e6) throw new HttpError(413, "Anhänge zusammen über 24 MB");
  // A formatted draft: the HTML part says the same as the plain one, the quoted original or forward under it.
  let html: string | undefined;
  if (typeof b.html === "string" && b.html.trim()) {
    const tail = text.slice(body.trimEnd().length).trim();
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
    html = toMailHtml(b.html) + (tail ? `<br><br><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${esc(tail)}</blockquote>` : "");
  }
  const raw = rawMail({ from, to, cc, bcc, subject, body: text, inReplyTo, refs, files, html });
  const sent = await gmail(box.id, "messages/send", { method: "POST", body: threadId ? { raw, threadId } : { raw } });
  if (threadId) dropNote(box.id, threadId, "draft");
  void syncNow(box.id).catch(() => {});
  return { ok: true, id: sent?.id ?? null, thread: sent?.threadId ?? threadId ?? null };
}

export function mailRoutes() {
  route("GET", "/api/mail/status", () => mailStatus());

  route("GET", "/api/mail/eingang", (req) => {
    const { items, quiet } = inboxSplit(boxesOf(req.query), Number(req.query.get("days") ?? 14));
    // Mail from a real person carries Jeff's reply draft (`draft`, `reply`; server/eingang/replies.ts).
    return { items: withArea(items).map(withMailDraft), quiet };
  });

  route("GET", "/api/mail/threads", (req) => {
    const folder = (req.query.get("folder") ?? "inbox") as Folder;
    if (!FOLDERS.includes(folder)) throw new HttpError(400, "unknown folder");
    const q = req.query.get("q");
    const area = req.query.get("area");
    const boxes = boxesOf(req.query);
    const limit = Math.min(200, Number(req.query.get("limit") ?? 60));
    const before = Number(req.query.get("before") ?? 0) || undefined;
    if (q) return withArea(search(boxes, q)).filter((t) => !area || t.area === area);
    if (!area) return withArea(listThreads(boxes, folder, limit, before));
    // One Bereich: walk the folder newest first until the page is full (or 3000 threads are seen).
    const out: ReturnType<typeof withArea<any>> = [];
    let cursor = before;
    for (let seen = 0; out.length < limit && seen < 3000; ) {
      const rows = listThreads(boxes, folder, 300, cursor);
      if (!rows.length) break;
      seen += rows.length;
      out.push(...withArea(rows).filter((t) => t.area === area));
      cursor = rows.at(-1)!.last_at;
    }
    return out.slice(0, limit);
  });

  route("GET", "/api/mail/:box/thread/:id", (req) => {
    mailbox(req.params.box);
    const row = threadRow(req.params.box, req.params.id);
    if (!row) throw new HttpError(404, "unknown thread");
    return { thread: { ...row, area: areaOf(row.box, row.id, row.last_addr) }, messages: threadMessages(req.params.box, req.params.id), jeff: notesOf(row.box, row.id) };
  });

  route("GET", "/api/mail/:box/html/:message", (req, res) => {
    const m = messageRow(req.params.box, req.params.message);
    if (!m) throw new HttpError(404, "unknown message");
    sendHtml(res, req.params.box, req.params.message, m.body_html ?? `<pre style="white-space:pre-wrap;font:inherit">${esc(String(m.body_text ?? ""))}</pre>`);
  });

  // Inline pictures (cid:) of a mail.
  route("GET", "/api/mail/:box/cid/:message/:cid", async (req, res) => {
    const a = attachmentRow(req.params.box, req.params.message, { cid: req.params.cid });
    if (!a) throw new HttpError(404, "no such picture");
    const data = await attachmentBytes(req.params.box, req.params.message, a);
    res.writeHead(200, attachHeaders(a.name, a.mime, true));
    res.end(data);
  });

  // An attachment: shown inline only for pictures, PDF and plain text; everything else downloads.
  route("GET", "/api/mail/:box/att/:message/:part", async (req, res) => {
    const a = attachmentRow(req.params.box, req.params.message, { part: req.params.part });
    if (!a) throw new HttpError(404, "no such attachment");
    const data = await attachmentBytes(req.params.box, req.params.message, a);
    res.writeHead(200, attachHeaders(a.name, a.mime, req.query.get("inline") === "1"));
    res.end(data);
  });

  // Remote images in mail, fetched by the server (the page never contacts senders' trackers directly).
  route("GET", "/api/mail/image", async (req, res) => {
    const img = await fetchImage(need(req.query.get("u"), "u"));
    res.writeHead(200, { "Content-Type": img.type, "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff" });
    res.end(img.body);
  });

  route("POST", "/api/mail/:box/thread/:id/labels", async (req) => {
    const b = await req.body();
    const add: string[] = Array.isArray(b.add) ? b.add : [];
    const remove: string[] = Array.isArray(b.remove) ? b.remove : [];
    const allowed = new Set(["UNREAD", "INBOX", "STARRED"]);
    if (![...add, ...remove].every((l) => allowed.has(l))) throw new HttpError(400, "only UNREAD, INBOX, STARRED");
    await gmail(req.params.box, `threads/${encodeURIComponent(req.params.id)}/modify`, { method: "POST", body: { addLabelIds: add, removeLabelIds: remove } });
    patchLabels(req.params.box, req.params.id, add, remove);
    return { ok: true };
  });

  route("POST", "/api/mail/:box/send", async (req) => send(req.params.box, await req.body()));
  /** Older pages: a plain reply in the thread. */
  route("POST", "/api/mail/:box/thread/:id/reply", async (req) => {
    const b = await req.body();
    return send(req.params.box, { ...b, reply: { thread: req.params.id, quote: false } });
  });

  // Jeff: summary or reply draft of a thread (text only), and dropping one.
  route("POST", "/api/mail/:box/thread/:id/jeff", async (req) => {
    const b = await req.body();
    const kind = b.kind as Kind;
    if (kind !== "summary" && kind !== "draft") throw new HttpError(400, "kind: summary | draft");
    mailbox(req.params.box);
    return runJeff(kind, { box: req.params.box, thread: req.params.id, hint: typeof b.hint === "string" ? b.hint.slice(0, 2000) : undefined, mode: b.mode === "all" ? "all" : "one" });
  });
  route("DELETE", "/api/mail/:box/thread/:id/jeff/:kind", (req) => {
    const kind = req.params.kind as Kind;
    if (kind !== "summary" && kind !== "draft") throw new HttpError(400, "kind: summary | draft");
    dropNote(req.params.box, req.params.id, kind);
    return notesOf(req.params.box, req.params.id);
  });

  // Bereich of a sender (by domain, or the address for free mail); null takes it out again.
  route("POST", "/api/mail/sender-area", async (req) => {
    const b = await req.body();
    const addr = need(b.addr, "addr");
    const area = typeof b.area === "string" && b.area ? b.area : null;
    if (area && !config().areas.some((a) => a.id === area)) throw new HttpError(400, "unknown area");
    const key = setSenderArea(addr, area);
    publish({ t: "mail.changed", box: "", threads: [], counts: null });
    return { key, area };
  });
  route("GET", "/api/mail/sender-key", (req) => ({ key: senderKey(need(req.query.get("addr"), "addr")) }));

  route("POST", "/api/mail/sync", async (req) => {
    const b = await req.body();
    await syncNow(typeof b.box === "string" ? b.box : undefined);
    return mailStatus();
  });
}
