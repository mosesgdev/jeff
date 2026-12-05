// /api/mail/*: lists and threads from the local copy; writes (read, archive, star, reply) only on an
// explicit click, each sent to Gmail first and then mirrored locally.
import type { ServerResponse } from "node:http";
import { HttpError, need, route } from "../core/http.ts";
import { gmail, mailbox, mailboxes } from "./transport.ts";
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
    "Content-Security-Policy": "default-src 'none'; img-src data: cid: /api/mail/image; style-src 'unsafe-inline'; font-src data:; sandbox allow-popups allow-popups-to-escape-sandbox",
    "Cache-Control": "no-store",
  });
  const proxied = html.replace(/(<img[^>]+src=["'])(https?:\/\/[^"']+)/gi, (_m, a, url) => `${a}/api/mail/image?u=${encodeURIComponent(url)}`);
  res.end(`<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font:14px/1.5 system-ui;word-wrap:break-word}img{max-width:100%;height:auto}</style>${proxied}`);
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1|0\.)/;

export function mailRoutes() {
  route("GET", "/api/mail/status", () => mailStatus());

  route("GET", "/api/mail/eingang", (req) => {
    const { items, quiet } = inboxSplit(boxesOf(req.query), Number(req.query.get("days") ?? 14));
    return { items, quiet };
  });

  route("GET", "/api/mail/threads", (req) => {
    const folder = (req.query.get("folder") ?? "inbox") as Folder;
    if (!FOLDERS.includes(folder)) throw new HttpError(400, "unknown folder");
    const q = req.query.get("q");
    const boxes = boxesOf(req.query);
    return q ? search(boxes, q) : listThreads(boxes, folder, Math.min(200, Number(req.query.get("limit") ?? 60)), Number(req.query.get("before") ?? 0) || undefined);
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

  route("POST", "/api/mail/sync", async (req) => {
    const b = await req.body();
    await syncNow(typeof b.box === "string" ? b.box : undefined);
    return mailStatus();
  });
}
