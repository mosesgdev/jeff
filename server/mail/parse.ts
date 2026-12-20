// A Gmail message (format=full) into plain fields: addresses, text and HTML body, attachments, and
// whether it was written by a machine (List-Id, Auto-Submitted, Precedence, no-reply senders).

import { decodeHTML } from "entities/decode";

export type Attachment = { part: string; aid: string; name: string; mime: string; size: number; cid: string | null };
export type Parsed = {
  id: string; thread: string; at: number; labels: string[];
  fromName: string; fromAddr: string; to: string; cc: string; replyTo: string;
  subject: string; snippet: string; text: string; html: string;
  messageId: string; inReplyTo: string; refs: string; auto: boolean; attachments: Attachment[];
};

export const clean = (s: unknown) => String(s ?? "").replace(/[​‌﻿͏­]/g, "").replace(/\s+/g, " ").trim();

/** "Name <a@b>" → [name, address]. */
export function splitAddress(s: string): [string, string] {
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return [clean(m[1]), m[2].trim().toLowerCase()];
  return ["", s.trim().toLowerCase()];
}

// Where the new part of a mail ends: quoted replies, forwarded headers, signatures and sign-offs.
const QUOTE_START = /^(>|-{2,}\s*(original|ursprüngliche|forwarded|weitergeleitete)|(am|on)\s.+(schrieb|wrote)\b|(von|from):\s.+@|gesendet von|sent from my|von meinem)/i;
const SIGN_OFF = /^(-- ?$|(viele|beste|liebe|freundliche|herzliche|schöne)\s+grü(ß|ss)e|mit (freundlichen|besten|lieben) grü(ß|ss)en|(lg|vg|mfg|bg)\b[,.!]?$|grü(ß|ss)e\b|best( regards)?\b[,.!]?$|kind regards|regards,?$|cheers,?$|thanks,?$|danke( dir| euch)?[,.!]?$)/i;

/** A short preview of what this mail itself says: no quoted reply, forwarded header or signature. */
export function preview(text: string, max = 240): string {
  const out: string[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (QUOTE_START.test(line)) break;
    if (/^[_\-=*~#]{5,}$/.test(line)) {
      if (out.length) break; // a rule under the text starts a signature or footer
      continue;
    }
    if (SIGN_OFF.test(line)) {
      if (out.length) break;
      continue;
    }
    if (line) out.push(line);
  }
  const s = clean(out.join(" "));
  return s.length > max ? s.slice(0, max - 1).replace(/\s+\S*$/, "") + " …" : s;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    // Decode last and in one pass, so "&amp;lt;" stays "&lt;"; &nbsp; becomes a plain space.
    .replace(/&[#\w]+;?/g, (e) => decodeHTML(e).replace(/\u00a0/g, " "))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decode(data: string | undefined, charset = "utf-8"): string {
  if (!data) return "";
  const bytes = Buffer.from(data, "base64url");
  // Many mails say iso-8859-1 or windows-1252 but carry UTF-8 ("GelÃ¶scht"). Bytes that are valid
  // UTF-8 with non-ASCII in them are almost never meant as Latin-1, so UTF-8 wins when it fits.
  if (bytes.some((b) => b > 0x7f)) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {}
  }
  try {
    return new TextDecoder(charset.toLowerCase().replace(/^us-ascii$/, "utf-8"), { fatal: false }).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

const header = (headers: any[], name: string) => headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? "";
const charsetOf = (part: any) => /charset="?([\w-]+)/i.exec(header(part.headers ?? [], "content-type"))?.[1];

const NO_REPLY = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce|news(letter)?|info|support|team|hello|billing|updates?)[@+._-]/i;

export function parseMessage(m: any): Parsed {
  const p = m.payload ?? {};
  const h = p.headers ?? [];
  let text = "";
  let html = "";
  const attachments: Attachment[] = [];
  const walk = (part: any) => {
    const mime = String(part.mimeType ?? "");
    const name = part.filename ?? "";
    const disposition = header(part.headers ?? [], "content-disposition");
    if (part.body?.attachmentId && (name || /attachment|inline/i.test(disposition))) {
      const cid = header(part.headers ?? [], "content-id").replace(/[<>]/g, "") || null;
      attachments.push({ part: String(part.partId ?? ""), aid: part.body.attachmentId, name: name || "Anhang", mime, size: Number(part.body.size ?? 0), cid });
    } else if (mime === "text/plain" && !text) text = decode(part.body?.data, charsetOf(part));
    else if (mime === "text/html" && !html) html = decode(part.body?.data, charsetOf(part));
    for (const c of part.parts ?? []) walk(c);
  };
  walk(p);
  if (!text && html) text = htmlToText(html);
  const [fromName, fromAddr] = splitAddress(header(h, "from"));
  const auto = !!(header(h, "list-id") || header(h, "list-unsubscribe") || /auto-(generated|replied)/i.test(header(h, "auto-submitted")) || /bulk|list|junk/i.test(header(h, "precedence")) || NO_REPLY.test(fromAddr));
  return {
    id: String(m.id),
    thread: String(m.threadId),
    at: Number(m.internalDate ?? 0),
    labels: m.labelIds ?? [],
    fromName: fromName || fromAddr,
    fromAddr,
    to: header(h, "to"),
    cc: header(h, "cc"),
    replyTo: header(h, "reply-to"),
    subject: clean(header(h, "subject")),
    snippet: preview(text) || clean(m.snippet).replace(/[_=*~-]{5,}/g, " ").trim(),
    text,
    html,
    messageId: header(h, "message-id"),
    inReplyTo: header(h, "in-reply-to"),
    refs: header(h, "references"),
    auto,
    attachments,
  };
}
