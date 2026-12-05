// /api/mail/*: lists and threads from the local copy; writes (read, archive, star, reply) only on an
// explicit click, each sent to Gmail first and then mirrored locally.
import type { ServerResponse } from "node:http";
import { HttpError, need, route } from "../core/http.ts";
import { gmail, mailbox, mailboxes } from "./transport.ts";
import { config } from "../core/config.ts";
import { mailDb } from "./db.ts";
import { listThreads, messageRow, patchLabels, search, threadMessages, threadRow, type Folder } from "./store.ts";
import { inboxSplit } from "./needsYou.ts";
import { mailStatus, syncNow } from "./sync.ts";

const FOLDERS: Folder[] = ["inbox", "sent", "starred", "all"];
const boxesOf = (q: URLSearchParams) => {
  const want = q.get("box");
  return mailboxes().filter((b) => (want ? b.id === want : b.mode === "live")).map((b) => b.id);
};

/** Mail HTML for a sandboxed frame: no scripts, no remote loads except through our image proxy. */
function sendHtml(res: ServerResponse, html: string) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; img-src data: cid: /api/mail/image; style-src 'unsafe-inline'; font-src data:; sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    "Cache-Control": "no-store",
  });
  const proxied = html.replace(/(<img[^>]+src=["'])(https?:\/\/[^"']+)/gi, (_m, a, url) => `${a}/api/mail/image?u=${encodeURIComponent(url)}`);
  res.end(`<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font:14px/1.5 system-ui;word-wrap:break-word}img{max-width:100%;height:auto}</style>${proxied}`);
}

const ADDR = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;
const addrList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
/** RFC 2047 for a header with non-ASCII text. */
const hdr = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
const noBreak = (s: string) => s.replace(/[\r\n]+/g, " ");

/** A plain-text reply in the thread, as raw RFC 822 (base64url) for Gmail's messages/send. */
function replyRaw(o: { from: string; to: string[]; cc: string[]; subject: string; inReplyTo: string | null; refs: string | null; body: string }) {
  const subject = /^(re|aw):/i.test(o.subject) ? o.subject : `Re: ${o.subject}`;
  const lines = [
    `From: ${o.from}`,
    `To: ${o.to.join(", ")}`,
    ...(o.cc.length ? [`Cc: ${o.cc.join(", ")}`] : []),
    `Subject: ${hdr(noBreak(subject))}`,
    ...(o.inReplyTo ? [`In-Reply-To: ${noBreak(o.inReplyTo)}`, `References: ${noBreak([o.refs, o.inReplyTo].filter(Boolean).join(" "))}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(o.body.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return Buffer.from(lines.join("\r\n")).toString("base64url");
}

/**
 * The Bereich a thread belongs to: the first area whose mail domains match someone who wrote in it
 * (last writer first), else the area of the mailbox it arrived in. A forward keeps its sender's Bereich.
 */
function areaOf(box: string, thread: string, lastAddr: string): string | null {
  const rules = config().areas.flatMap((a) => (a.mail ?? []).map((m) => ({ area: a.id, m: m.toLowerCase().replace(/^@/, "") })));
  const fallback = mailboxes().find((b) => b.id === box)?.area ?? null;
  if (!rules.length) return fallback;
  const senders = (mailDb().prepare("select from_addr from message where box=? and thread=? and is_me=0 order by at desc").all(box, thread) as { from_addr: string }[]).map((r) => r.from_addr);
  for (const addr of [lastAddr, ...senders]) {
    const a = (addr ?? "").toLowerCase();
    const domain = a.split("@")[1] ?? "";
    const hit = rules.find((r) => (r.m.includes("@") ? a === r.m : domain === r.m || domain.endsWith("." + r.m)));
    if (hit) return hit.area;
  }
  return fallback;
}
const withArea = <T extends { box: string; id: string; last_addr: string }>(rows: T[]) => rows.map((r) => ({ ...r, area: areaOf(r.box, r.id, r.last_addr) }));

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1|0\.)/;

export function mailRoutes() {
  route("GET", "/api/mail/status", () => mailStatus());

  route("GET", "/api/mail/eingang", (req) => {
    const { items, quiet } = inboxSplit(boxesOf(req.query), Number(req.query.get("days") ?? 14));
    return { items: withArea(items), quiet };
  });

  route("GET", "/api/mail/threads", (req) => {
    const folder = (req.query.get("folder") ?? "inbox") as Folder;
    if (!FOLDERS.includes(folder)) throw new HttpError(400, "unknown folder");
    const q = req.query.get("q");
    const boxes = boxesOf(req.query);
    return withArea(q ? search(boxes, q) : listThreads(boxes, folder, Math.min(200, Number(req.query.get("limit") ?? 60)), Number(req.query.get("before") ?? 0) || undefined));
  });

  route("GET", "/api/mail/:box/thread/:id", (req) => {
    mailbox(req.params.box);
    const row = threadRow(req.params.box, req.params.id);
    if (!row) throw new HttpError(404, "unknown thread");
    return { thread: row, messages: threadMessages(req.params.box, req.params.id) };
  });

  route("GET", "/api/mail/:box/html/:message", (req, res) => {
    const m = messageRow(req.params.box, req.params.message);
    if (!m) throw new HttpError(404, "unknown message");
    sendHtml(res, m.body_html ?? `<pre style="white-space:pre-wrap;font:inherit">${String(m.body_text ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre>`);
  });

  // Remote images in mail, fetched by the server (the page never contacts senders' trackers directly).
  route("GET", "/api/mail/image", async (req, res) => {
    const u = new URL(need(req.query.get("u"), "u"));
    if (!/^https?:$/.test(u.protocol) || PRIVATE_HOST.test(u.hostname)) throw new HttpError(400, "not allowed");
    const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "Mozilla/5.0" } });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !type.startsWith("image/")) throw new HttpError(404, "no image");
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "private, max-age=86400" });
    res.end(Buffer.from(await r.arrayBuffer()));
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

  /** Alex's reply in a thread (only on his click, after the page's 8 s hold): sent from that mailbox. */
  route("POST", "/api/mail/:box/thread/:id/reply", async (req) => {
    const b = await req.body();
    const box = mailbox(req.params.box);
    const to = addrList(need(b.to, "to"));
    const cc = addrList(typeof b.cc === "string" ? b.cc : "");
    const body = need(b.body, "body");
    if (!to.length || ![...to, ...cc].every((a) => ADDR.test(a))) throw new HttpError(400, "invalid address");
    const t = threadRow(box.id, req.params.id);
    if (!t) throw new HttpError(404, "unknown thread");
    const last = threadMessages(box.id, req.params.id).at(-1) as any;
    const raw = replyRaw({ from: box.email, to, cc, subject: t.subject || "", inReplyTo: last?.message_id ?? null, refs: last?.refs ?? null, body });
    const sent = await gmail(box.id, "messages/send", { method: "POST", body: { raw, threadId: req.params.id } });
    void syncNow(box.id).catch(() => {});
    return { ok: true, id: sent?.id ?? null };
  });

  route("POST", "/api/mail/sync", async (req) => {
    const b = await req.body();
    await syncNow(typeof b.box === "string" ? b.box : undefined);
    return mailStatus();
  });
}
