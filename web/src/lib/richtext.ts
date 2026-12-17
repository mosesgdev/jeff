// A draft's formatting on its way out (DESIGN.md "Formatierungsleiste"). The editable draft holds a small,
// cleaned HTML (b, i, s, code, a, ul/ol/li, p, div, br); each network gets what it can carry: Mail an HTML part
// beside a plain one, Buzz, tickets and notes Markdown, WhatsApp its own marks. No DOM: runs in node and the page.

export type Format = "bold" | "italic" | "strike" | "link" | "list" | "code";
const ALL: Format[] = ["bold", "italic", "strike", "link", "list", "code"];

/** The toolbar's buttons for a draft's target (an item kind or its network); empty = no toolbar. */
export function formatsFor(target: string): Format[] {
  const t = target.toLowerCase();
  if (t === "whatsapp" || t === "wa") return ALL.filter((f) => f !== "link");
  if (["mail", "gmail", "buzz", "update", "ticket", "multica", "meeting", "chat"].includes(t)) return ALL;
  return [];
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(parseInt(e[1] === "x" || e[1] === "X" ? e.slice(2) : e.slice(1), e[1] === "x" || e[1] === "X" ? 16 : 10)) : (ENT[e.toLowerCase()] ?? m)));
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => escText(s).replace(/"/g, "&quot;");
const hrefOf = (attrs: string) => decode(attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)?.slice(1).find((x) => x != null) ?? "");
const safeHref = (h: string) => /^(https?:|mailto:)/i.test(h.trim());

type Tok = { tag: string; close: boolean; attrs: string } | { text: string };
function* tokens(html: string): Generator<Tok> {
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|<!--[\s\S]*?-->|([^<]+|<)/g;
  for (let m; (m = re.exec(html)); ) {
    if (m[2]) yield { tag: m[2].toLowerCase(), close: m[1] === "/", attrs: m[3] ?? "" };
    else if (m[4] != null) yield { text: decode(m[4]) };
  }
}

const BLOCK = new Set(["p", "div", "ul", "ol", "li"]);
type Marks = { b: string; i: string; s: string; code: string; link: (text: string, href: string) => string; bullet: (n: number | null) => string };

function render(html: string, mk: Marks): string {
  let out = "";
  const nl = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const lists: (number | null)[] = [];
  const links: { at: number; href: string }[] = [];
  const MARK: Record<string, keyof Marks> = { b: "b", strong: "b", i: "i", em: "i", s: "s", strike: "s", del: "s", code: "code" };
  for (const t of tokens(html)) {
    if ("text" in t) {
      out += t.text.replace(/ /g, " ");
      continue;
    }
    const { tag, close } = t;
    if (tag === "br") out += "\n";
    else if (tag in MARK) out += mk[MARK[tag]] as string;
    else if (tag === "a") {
      if (!close) links.push({ at: out.length, href: hrefOf(t.attrs) });
      else {
        const l = links.pop();
        if (l && l.href) out = out.slice(0, l.at) + mk.link(out.slice(l.at), l.href);
      }
    } else if (BLOCK.has(tag)) {
      nl();
      if (tag === "ul" || tag === "ol") close ? lists.pop() : lists.push(tag === "ol" ? 0 : null);
      else if (tag === "li" && !close) {
        const top = lists.length ? lists.length - 1 : -1;
        let n: number | null = null;
        if (top >= 0 && lists[top] != null) n = lists[top] = (lists[top] as number) + 1;
        out += "  ".repeat(Math.max(0, lists.length - 1)) + mk.bullet(n);
      }
    }
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const withAddr = (text: string, href: string) => {
  const addr = href.replace(/^mailto:/i, "");
  return !text || text === href || text === addr ? addr : `${text} (${addr})`;
};

/** Plain text: lists as "•", links as "text (address)". The plain part of a mail, and anything without marks. */
export const toPlain = (html: string) => render(html, { b: "", i: "", s: "", code: "", link: withAddr, bullet: (n) => (n == null ? "• " : `${n}. `) });

/** Markdown (Buzz, Multica comments, notes, and what Jeff reads). */
export const toMarkdown = (html: string) => render(html, { b: "**", i: "*", s: "~~", code: "`", link: (t, h) => (t && t !== h ? `[${t}](${h})` : h), bullet: (n) => (n == null ? "- " : `${n}. `) });

/** WhatsApp's own marks; it has no links with text, so the address follows the text. */
export const toWhatsApp = (html: string) => render(html, { b: "*", i: "_", s: "~", code: "`", link: withAddr, bullet: (n) => (n == null ? "- " : `${n}. `) });

/** The HTML part of a mail: only the draft's structure, links only to http(s) and mailto, no attributes else. */
export function toMailHtml(html: string): string {
  const KEEP = new Set(["b", "strong", "i", "em", "s", "strike", "del", "code", "ul", "ol", "li", "p", "div", "br"]);
  let out = "";
  const as: boolean[] = [];
  for (const t of tokens(html)) {
    if ("text" in t) out += escText(t.text);
    else if (t.tag === "a") {
      if (!t.close) {
        const h = hrefOf(t.attrs);
        const ok = safeHref(h);
        as.push(ok);
        if (ok) out += `<a href="${escAttr(h.trim())}">`;
      } else if (as.pop()) out += "</a>";
    } else if (KEEP.has(t.tag)) out += t.tag === "br" ? (t.close ? "" : "<br>") : `<${t.close ? "/" : ""}${t.tag}>`;
  }
  return out;
}

/** Markdown from Jeff back into the draft's HTML: bold, italic, strike, code, links and "- " / "1. " lists. */
export function fromMarkdown(md: string): string {
  const inline = (s: string) => {
    const codes: string[] = [];
    let h = escText(s).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
    h = h
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => (safeHref(decode(u)) ? `<a href="${escAttr(decode(u))}">${t}</a>` : m))
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/~~([^~]+)~~/g, "<s>$1</s>")
      .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?=[^\w*]|$)/g, "$1<i>$2</i>")
      .replace(/(^|\W)_([^_\s][^_]*?)_(?=\W|$)/g, "$1<i>$2</i>");
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
  };
  const out: string[] = [];
  let text: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  // A blank line next to a list is the list's own margin: dropped, or it would show as one more empty line.
  const flushText = (beforeList = false) => {
    if (out.length && /<\/(ul|ol)>$/.test(out[out.length - 1])) while (text.length && !text[0].trim()) text.shift();
    if (beforeList) while (text.length && !text[text.length - 1].trim()) text.pop();
    if (text.length) out.push(text.map(inline).join("<br>"));
    text = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  for (const line of md.replace(/\r/g, "").trim().split("\n")) {
    const m = line.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/);
    if (m) {
      const tag = m[1] ? "ul" : "ol";
      flushText(true);
      if (list && list.tag !== tag) flushList();
      (list ??= { tag, items: [] }).items.push(m[3]);
    } else {
      if (list && !line.trim()) continue; // a blank line inside or right after a list
      flushList();
      text.push(line);
    }
  }
  flushText();
  flushList();
  return out.join("");
}

/** What a draft becomes when it goes out (once sending from the Eingang is on): Mail plain + HTML, WhatsApp its
 *  marks, everything else Markdown. Only where the draft carries formatting does a mail get an HTML part. */
export function draftOut(target: string, html: string): { text: string; html?: string } {
  const t = target.toLowerCase();
  if (t === "mail" || t === "gmail") {
    const rich = /<(b|strong|i|em|s|strike|del|code|a|ul|ol)\b/i.test(html);
    return rich ? { text: toPlain(html), html: toMailHtml(html) } : { text: toPlain(html) };
  }
  if (t === "whatsapp" || t === "wa") return { text: toWhatsApp(html) };
  return { text: toMarkdown(html) };
}
