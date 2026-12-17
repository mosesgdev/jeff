// Outgoing mail as raw RFC 822 (base64url) for Gmail's messages/send: plain text, optionally with
// attachments (multipart/mixed). Also the quoted original under a reply and the header block of a
// forward, the way Gmail writes them in German.

export type OutFile = { name: string; mime: string; data: Buffer };
export type Out = {
  from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string;
  inReplyTo?: string | null; refs?: string | null; files?: OutFile[];
  /** A formatted draft's HTML (already cleaned, web/src/lib/richtext.ts toMailHtml): sent beside the plain body. */
  html?: string;
};

/** RFC 2047 for a header with non-ASCII text. */
export const hdr = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
const noBreak = (s: string) => s.replace(/[\r\n]+/g, " ");
const b64 = (b: Buffer) => b.toString("base64").replace(/.{76}/g, "$&\r\n");
const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** "Name <a@b>, c@d" → bare addresses. */
export function addresses(s: string): string[] {
  return s
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((x) => (x.match(/<([^>]+)>/)?.[1] ?? x).trim().toLowerCase())
    .filter(Boolean);
}
export const ADDR = /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/;

export function rawMail(o: Out): string {
  const head = [
    `From: ${o.from}`,
    `To: ${o.to.join(", ")}`,
    ...(o.cc.length ? [`Cc: ${o.cc.join(", ")}`] : []),
    ...(o.bcc.length ? [`Bcc: ${o.bcc.join(", ")}`] : []),
    `Subject: ${hdr(noBreak(o.subject))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    ...(o.inReplyTo ? [`In-Reply-To: ${noBreak(o.inReplyTo)}`, `References: ${noBreak([o.refs, o.inReplyTo].filter(Boolean).join(" "))}`] : []),
    "MIME-Version: 1.0",
  ];
  const plain = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(Buffer.from(crlf(o.body)))];
  // With formatting: plain and HTML as alternatives (plain first, the preferred HTML last, RFC 2046).
  let text = plain;
  if (o.html) {
    const alt = "jeff-alt-" + crypto.randomUUID();
    const html = `<!doctype html><html><head><meta charset="utf-8"></head><body>${o.html}</body></html>`;
    text = [`Content-Type: multipart/alternative; boundary="${alt}"`, "", `--${alt}`, ...plain, `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(Buffer.from(crlf(html))), `--${alt}--`, ""];
  }
  let lines: string[];
  if (!o.files?.length) lines = [...head, ...text];
  else {
    const bound = "jeff-" + crypto.randomUUID();
    lines = [...head, `Content-Type: multipart/mixed; boundary="${bound}"`, "", `--${bound}`, ...text];
    for (const f of o.files) {
      const name = noBreak(f.name).replace(/"/g, "'");
      const ascii = /^[\x20-\x7e]*$/.test(name);
      lines.push(
        `--${bound}`,
        `Content-Type: ${/^[\w.+-]+\/[\w.+-]+$/.test(f.mime) ? f.mime : "application/octet-stream"}; name="${ascii ? name : hdr(name)}"`,
        `Content-Disposition: attachment; ${ascii ? `filename="${name}"` : `filename*=UTF-8''${encodeURIComponent(name)}`}`,
        "Content-Transfer-Encoding: base64",
        "",
        b64(f.data),
      );
    }
    lines.push(`--${bound}--`, "");
  }
  return Buffer.from(lines.join("\r\n")).toString("base64url");
}

const when = (ms: number) =>
  new Date(ms).toLocaleString("de-DE", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Vienna" });

export const reSubject = (s: string) => (/^(re|aw):/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`);
export const fwdSubject = (s: string) => (/^(fwd?|wg):/i.test(s.trim()) ? s.trim() : `Fwd: ${s.trim()}`);

type Msg = { at: number; from_name: string; from_addr: string; to_addrs: string; cc_addrs: string; subject: string; body_text: string };

/** The original under a reply: "Am …, schrieb X <x@y>:" and the text with "> ". */
export function quoted(m: Msg): string {
  const who = m.from_name && m.from_name !== m.from_addr ? `${m.from_name} <${m.from_addr}>` : m.from_addr;
  const body = (m.body_text ?? "").replace(/\r/g, "").trimEnd().split("\n").map((l) => (l.startsWith(">") ? ">" + l : "> " + l)).join("\n");
  return `Am ${when(m.at)} schrieb ${who}:\n${body}`;
}

/** The forwarded message block, Gmail style. */
export function forwarded(m: Msg): string {
  return [
    "---------- Weitergeleitete Nachricht ---------",
    `Von: ${m.from_name && m.from_name !== m.from_addr ? `${m.from_name} <${m.from_addr}>` : m.from_addr}`,
    `Datum: ${when(m.at)}`,
    `Betreff: ${m.subject}`,
    `An: ${m.to_addrs}`,
    ...(m.cc_addrs ? [`Cc: ${m.cc_addrs}`] : []),
    "",
    (m.body_text ?? "").replace(/\r/g, "").trimEnd(),
  ].join("\n");
}
