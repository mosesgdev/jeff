// Jeff's answers: Markdown plus a few line directives the app note asks for (server/hermes/note.ts):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   ::artifact{url="https://claude.ai/artifact/…" title="…" kind="…" updated="ISO"}  a Claude artifact: a card
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// A line that is only a claude.ai artifact link (bare or [Titel](url)) is an artifact card too.
// Plain TS (no React), so node --test reads it; the chat renders the blocks in views/chat/Rich.tsx.

type Attrs = Record<string, string>;
/** key="value" pairs; a value may hold anything but a double quote. */
export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  for (const m of s.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

/** A Claude artifact (published with Claude Code's Artifact tool), as its claude.ai link. */
/** `updated`: when it was published (ISO, from jeff_publish_artifact), "" when unknown. */
export type Artifact = { url: string; id: string; title: string; kind: string; updated: string };
/** The title of a card no one named (a bare link). */
export const UNTITLED = "Claude-Artefakt";

/** claude.ai/artifact/{id} and claude.ai/code/artifact/{uuid}; nothing else is an artifact link. */
const ART_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/([A-Za-z0-9_-]{6,64})\/?(?:[?#][^\s)]*)?$/;
const ART_URL_IN = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{6,64}\/?(?:[?#][^\s)\]>"']*)?/g;

/** An artifact from a link and an optional title; null for any other URL. */
export function artifactOf(url: string, title = "", kind = "", updated = ""): Artifact | null {
  const u = url.trim();
  const m = ART_URL.exec(u);
  if (!m) return null;
  // Only an ISO time counts (Date.parse alone takes "1" as a date).
  const t = /^\d{4}-\d{2}-\d{2}T/.test(updated) ? Date.parse(updated) : NaN;
  return { url: u, id: m[1], title: title.trim() || UNTITLED, kind: kind.trim(), updated: Number.isNaN(t) ? "" : new Date(t).toISOString() };
}

const DIRECTIVE = /^\s*::(view|browser|artifact)\{(.*)\}\s*$/;
const MEDIA = /^\s*MEDIA:\s*(\/\S.*?)\s*$/;
/** A line that is only a link: <url>, url, or [title](url) (also as a list item). */
const LINK_LINE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[([^\]]*)\]\(\s*<?(\S+?)>?\s*\)|<?(https:\/\/\S+?)>?)\s*$/;
export type Block = { k: "md"; text: string } | { k: "media"; path: string } | { k: "artifact"; a: Artifact } | { k: "row"; kind: "view" | "browser"; a: Attrs };

/** Splits an answer into Markdown, MEDIA files, artifacts and directive rows. Code fences are left alone. */
export function splitAnswer(text: string): Block[] {
  const out: Block[] = [];
  let buf: string[] = [];
  let fence = false;
  const flush = () => (buf.join("").trim() && out.push({ k: "md", text: buf.join("\n") }), (buf = []));
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const d = !fence && line.match(DIRECTIVE);
    const m = !fence && !d && line.match(MEDIA);
    const l = !fence && !d && !m && line.match(LINK_LINE);
    const linked = l ? artifactOf(l[2] ?? l[3] ?? "", l[1] ?? "") : null;
    if (d) {
      const a = parseAttrs(d[2]);
      const art = d[1] === "artifact" ? artifactOf(a.url ?? "", a.title, a.kind, a.updated) : null;
      if (art) flush(), out.push({ k: "artifact", a: art });
      else if (d[1] !== "artifact" && (d[1] === "browser" ? /^https?:\/\//.test(a.url ?? "") : a.name)) (flush(), out.push({ k: "row", kind: d[1] as "view" | "browser", a }));
      else buf.push(line);
    } else if (m) flush(), out.push({ k: "media", path: m[1] });
    else if (linked) flush(), out.push({ k: "artifact", a: linked });
    else buf.push(line);
  }
  flush();
  return out;
}

/** Plain text of an answer, without directive lines (for copying). Artifacts keep their link. */
export const answerText = (text: string) =>
  splitAnswer(text)
    .map((b) => (b.k === "md" ? b.text : b.k === "media" ? b.path : b.k === "artifact" ? b.a.url : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

/** The artifacts in a session's answers, newest first, each once (by id): cards, and links inside text. */
export function artifactsIn(texts: string[]): Artifact[] {
  const seen = new Map<string, Artifact>();
  const put = (a: Artifact) => {
    const old = seen.get(a.id);
    seen.delete(a.id);
    // A later bare link keeps the title an earlier card gave.
    seen.set(a.id, old && a.title === UNTITLED ? { ...a, title: old.title, kind: a.kind || old.kind, updated: a.updated || old.updated } : a);
  };
  for (const t of texts)
    for (const b of splitAnswer(t)) {
      if (b.k === "artifact") put(b.a);
      if (b.k === "md")
        for (const m of b.text.replace(/```[\s\S]*?```/g, "").matchAll(ART_URL_IN)) {
          const a = artifactOf(m[0]);
          if (a) put(a);
        }
    }
  return [...seen.values()].reverse();
}

/** The kinds the note names, in German for the card's meta line; anything else shows as given. */
const KIND_LABEL: Record<string, string> = { document: "Dokument", presentation: "Präsentation", spreadsheet: "Tabelle", site: "Seite", image: "Bild", pdf: "PDF", email: "E-Mail", dashboard: "Dashboard", diagram: "Diagramm" };
export const kindLabel = (k: string) => KIND_LABEL[k] ?? (k ? k[0].toUpperCase() + k.slice(1) : "Artefakt");

/** A link to show: a claude.ai artifact's share token (?sk=…) never appears on screen; the link that loads
 *  keeps it. Other sites' links show as they are. */
export function shownUrl(url: string): string {
  if (!isArtifactUrl(url)) return url;
  return url.replace(/([?&])sk=[^&#]*(&?)/, (_m, pre: string, amp: string) => (amp ? pre : "")).replace(/\?(?=#|$)/, "");
}

/** A claude.ai artifact page (for the browser pane's slim bar). */
export function isArtifactUrl(url: string): boolean {
  return ART_PAGE.test(url);
}
const ART_PAGE = /^https:\/\/(?:preview\.)?claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{6,64}(?:[/?#]|$)/;

/** "Stand 21:04" today, else "Stand 8.12., 21:04"; "" without a time. */
export function standLabel(iso: string, now = new Date()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const hm = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Stand ${hm}`;
  return `Stand ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() === now.getFullYear() ? "" : d.getFullYear()}, ${hm}`;
}
