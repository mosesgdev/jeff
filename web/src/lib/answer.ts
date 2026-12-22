// An answer's own lines beside its Markdown (server/hermes/note.ts asks Jeff for them):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   ::artifact{url="https://claude.ai/artifact/…" title="…"}         a published Claude artifact: a card in place
//   ::preview{file="/abs/path.html"}                                 an HTML widget in the chat (Hermes' convention)
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// A line that is only a claude.ai artifact link (bare, <url> or [Titel](url)) is an artifact card too.
// Any other directive alone on its line (Hermes plugins register more) is never shown raw: with an http(s) URL
// it is a link row, otherwise a quiet line with its title or name. Inside code fences everything stays code.
// Split out of Rich.tsx so node's tests reach it without JSX.

export type Attrs = Record<string, string>;
/** key="value" pairs; a value may hold anything but a double quote. */
export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  for (const m of s.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

/* ---------- Claude artifacts ---------- */

/** A Claude artifact (published with Claude Code's Artifact tool), as its claude.ai link. `updated`: ISO or "". */
export type Artifact = { url: string; id: string; title: string; kind: string; updated: string };
/** The title of a card no one named (a bare link). */
export const UNTITLED = "Claude-Artefakt";

/** claude.ai/artifact/{id} and claude.ai/code/artifact/{uuid}; nothing else is an artifact link. */
const ART_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/([A-Za-z0-9_-]{6,64})\/?(?:[?#][^\s)>]*)?$/;
const ART_PAGE = /^https:\/\/(?:preview\.)?claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{6,64}(?:[/?#]|$)/;

/** An artifact from a link and an optional title; null for any other URL. */
export function artifactOf(url: string, title = "", kind = "", updated = ""): Artifact | null {
  const u = url.trim();
  const m = ART_URL.exec(u);
  if (!m) return null;
  // Only an ISO time counts (Date.parse alone takes "1" as a date).
  const t = /^\d{4}-\d{2}-\d{2}T/.test(updated) ? Date.parse(updated) : NaN;
  return { url: u, id: m[1], title: title.trim() || UNTITLED, kind: kind.trim(), updated: Number.isNaN(t) ? "" : new Date(t).toISOString() };
}

/** A claude.ai artifact page. */
export const isArtifactUrl = (url: string) => ART_PAGE.test(url);
const artifactId = (url: string) => ART_URL.exec(url.trim())?.[1] ?? null;

/** A link to show: a claude.ai artifact's share token (?sk=…) never appears on screen; the link that loads keeps
 *  it. Other sites' links show as they are. */
export function shownUrl(url: string): string {
  if (!isArtifactUrl(url)) return url;
  return url.replace(/([?&])sk=[^&#]*(&?)/, (_m, pre: string, amp: string) => (amp ? pre : "")).replace(/\?(?=#|$)/, "");
}

const KIND_LABEL: Record<string, string> = { document: "Dokument", presentation: "Präsentation", spreadsheet: "Tabelle", site: "Seite", image: "Bild", pdf: "PDF", email: "E-Mail", dashboard: "Dashboard", diagram: "Diagramm" };
/** The card's meta line in German; an unknown kind shows as given. */
export const kindLabel = (k: string) => KIND_LABEL[k] ?? (k ? k[0].toUpperCase() + k.slice(1) : UNTITLED);

/** "Stand 21:04" today, else "Stand 8.12., 21:04" (with the year when it is not this one); "" without a time. */
export function standLabel(iso: string, now = new Date()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const hm = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Stand ${hm}`;
  return `Stand ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() === now.getFullYear() ? "" : d.getFullYear()}, ${hm}`;
}

/* ---------- splitting an answer ---------- */

/** Any directive alone on its line: `::name{key="value" …}`. */
const DIRECTIVE = /^\s*::([a-zA-Z][\w-]*)\{(.*)\}\s*$/;
const MEDIA = /^\s*MEDIA:\s*(\/\S.*?)\s*$/;
/** A line that is only a link: <url>, url, or [title](url) (also as a list item). */
const LINK_LINE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[([^\]]*)\]\(\s*<?(\S+?)>?\s*\)|<?(https:\/\/\S+?)>?)\s*$/;
const HTML_FILE = /\.(?:html?|xhtml)$/i;
const WEB = /^https?:\/\/[^\s/]+/;

/** A widget file: absolute, no `..` segments (the server resolves the real path again). */
export const widgetPathOk = (p: string) => p.startsWith("/") && !p.split("/").includes("..");

export type Block =
  | { k: "md"; text: string }
  | { k: "media"; path: string }
  | { k: "artifact"; a: Artifact }
  /** `ok`: an absolute path the chat may ask the server for; otherwise it shows as "nicht erreichbar". */
  | { k: "preview"; file: string; ok: boolean }
  /** A directive with nothing to open: a quiet line with its title or name. */
  | { k: "note"; text: string }
  | { k: "row"; kind: "view" | "browser"; a: Attrs };

/** One directive line as a block (never null: no directive line is shown raw). */
function directive(name: string, a: Attrs): Block {
  const label = a.title || a.label || a.text || a.name || name;
  if (name === "artifact") {
    const art = artifactOf(a.url ?? "", a.title, a.kind, a.updated);
    if (art) return { k: "artifact", a: art };
  } else if (name === "preview") {
    const file = (a.file ?? a.path ?? "").trim();
    if (widgetPathOk(file) && !HTML_FILE.test(file)) return { k: "media", path: file };
    return { k: "preview", file, ok: widgetPathOk(file) && HTML_FILE.test(file) };
  } else if (name === "view") {
    if (a.name) return { k: "row", kind: "view", a };
    return { k: "note", text: a.title || a.text || a.from || "Verweis" };
  }
  if (WEB.test(a.url ?? "")) return { k: "row", kind: "browser", a: { ...a, title: a.title ?? "" } };
  return { k: "note", text: name === "browser" ? a.title || "Webseite" : label };
}

/** Splits an answer into Markdown, MEDIA files, artifact cards, widgets, quiet lines and directive rows, in the
 *  order they stand. Each artifact shows once: a later link or a ::browser to the same one adds nothing (a later
 *  ::artifact only gives the first card its title). Code fences are left alone. */
export function splitAnswer(text: string): Block[] {
  const out: Block[] = [];
  let buf: string[] = [];
  let fence = false;
  const flush = () => (buf.join("").trim() && out.push({ k: "md", text: buf.join("\n") }), (buf = []));
  const cards = new Map<string, Extract<Block, { k: "artifact" }>>();
  const put = (b: Block) => {
    if (b.k === "artifact") {
      const had = cards.get(b.a.id);
      if (had) return void (had.a.title === UNTITLED && b.a.title !== UNTITLED && (had.a = { ...b.a, url: had.a.url }));
      cards.set(b.a.id, b);
    }
    flush();
    out.push(b);
  };
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const d = !fence && line.match(DIRECTIVE);
    const m = !fence && !d && line.match(MEDIA);
    const l = !fence && !d && !m && line.match(LINK_LINE);
    const linked = l ? artifactOf(l[2] ?? l[3] ?? "", l[1] ?? "") : null;
    if (d) put(directive(d[1].toLowerCase(), parseAttrs(d[2])));
    else if (m) put({ k: "media", path: m[1] });
    else if (linked) put({ k: "artifact", a: linked });
    else buf.push(line);
  }
  flush();
  // A ::browser row to an artifact that has its card shows once (the card).
  return out.filter((b) => !(b.k === "row" && b.kind === "browser" && cards.has(artifactId(b.a.url ?? "") ?? "")));
}

/** Plain text of an answer for copying: no directive syntax. An artifact is its Markdown link, a widget its file,
 *  a quiet line its text; rows (sources) are left out. */
export const answerText = (text: string) =>
  splitAnswer(text)
    .map((b) => (b.k === "md" ? b.text : b.k === "media" ? b.path : b.k === "artifact" ? `[${b.a.title.replace(/[[\]]/g, "")}](${b.a.url})` : b.k === "preview" ? b.file : b.k === "note" ? b.text : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

/* ---------- streaming ---------- */

const CLAUDE = "https://claude.ai/";
/** `s` could still grow into a claude.ai link (or already is one, its line not ended yet). */
const towardClaude = (s: string) => !/\s/.test(s) && (CLAUDE.startsWith(s) || s.startsWith(CLAUDE));
/** A last line that may still become a directive, an artifact card or a MEDIA row. */
function unfinished(last: string): boolean {
  if (!last) return false;
  if (DIRECTIVE.test(last)) return false;
  // `:` or `::`, then `::name`, `::name{…` until its closing brace
  if (/^::?$/.test(last) || /^::[a-zA-Z][\w-]*(\{.*)?$/.test(last)) return true;
  if ("MEDIA:".startsWith(last) || last.startsWith("MEDIA:")) return true;
  // a link-only line on its way: after an optional list mark, `<https://claude.ai/…`, `[title`, `[title](https://claude.ai/…`
  const mark = last.match(/^(?:[-*+]|\d+[.)])(?:\s+|$)/);
  const rest = mark ? last.slice(mark[0].length) : last;
  if (mark && !rest) return true;
  if (towardClaude(rest.replace(/^</, ""))) return true;
  if (/^\[[^\]]*$/.test(rest) || /^\[[^\]]*\]\(?$/.test(rest)) return true;
  const inLink = rest.match(/^\[[^\]]*\]\(\s*<?(\S*)$/);
  return !!inLink && towardClaude(inLink[1]);
}

/** While an answer streams, its last line may be half a directive (`::view{name="bu`), half an artifact link or
 *  half a table head (`| a | b |` before its `|---|---|` row): shown raw for a moment, it would jump into a row, a
 *  card or a table a token later; a MEDIA path that still grows would load a file that does not exist. Such a tail
 *  waits until it is whole; everything else shows as it comes. */
export function holdPartial(text: string): string {
  const lines = text.split("\n");
  let fence = false;
  for (const l of lines) if (/^\s*```/.test(l)) fence = !fence;
  if (fence) return text; // inside an open code block nothing is a directive or a table
  if (unfinished((lines.at(-1) ?? "").trim())) return lines.slice(0, -1).join("\n");
  // a table head whose rule row is not complete yet (GFM needs one rule cell per head cell)
  let i = lines.length;
  while (i > 0 && /^\s*\|/.test(lines[i - 1])) i--;
  const run = lines.slice(i);
  if (!run.length || run.length > 2) return text;
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").length;
  const rule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const whole = run.length === 2 && rule.test(run[1]) && cells(run[1]) >= cells(run[0]);
  return whole ? text : lines.slice(0, i).join("\n");
}

/** Directive syntax in a one-line preview (lists, cards): an artifact by its title, any other directive gone,
 *  also when the line was cut inside one. */
export function dropDirectives(t: string): string {
  return t.replace(/::([a-zA-Z][\w-]*)\{([^}]*)(\}|$)/g, (_m, name: string, body: string, end: string) => {
    if (name.toLowerCase() !== "artifact" || !end) return " ";
    const title = parseAttrs(body).title?.trim();
    return title ? ` ${title} ` : " ";
  });
}
