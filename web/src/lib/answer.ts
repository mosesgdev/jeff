// Jeff's answers: Markdown plus a few line directives the app note asks for (server/hermes/note.ts):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   ::artifact{path="/abs" kind="document" title="…" version="v2"}  a file the agent made (a card with a preview)
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// Plain TS (no React), so node --test reads it; the chat renders the blocks in views/chat/Rich.tsx.

type Attrs = Record<string, string>;
/** key="value" pairs; a value may hold anything but a double quote. */
export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  for (const m of s.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

export const ARTIFACT_KINDS = ["document", "presentation", "spreadsheet", "site", "image", "pdf", "email"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/** A file an agent made, shown as its own card (T3 calls these artifacts). */
export type Artifact = {
  path: string;
  kind: ArtifactKind;
  title: string;
  /** "v2"; empty = the only one. */
  version: string;
  /** Not yet approved by Alex: shown in the tint. */
  draft: boolean;
  /** Lower-case extension without the dot ("pdf"), "" when the path has none. */
  ext: string;
};

/** The extensions a MEDIA: line turns into an artifact card, and the kind each one is. */
const BY_EXT: Record<string, ArtifactKind> = { html: "site", htm: "site", pdf: "pdf", docx: "document", md: "document", pptx: "presentation", xlsx: "spreadsheet", png: "image", eml: "email" };
const MEDIA_ARTIFACT = new Set(["html", "pdf", "docx", "pptx", "xlsx", "png", "md"]);

export const extOf = (path: string) => /\.([a-z0-9]{1,5})$/i.exec(path)?.[1].toLowerCase() ?? "";
export const nameOf = (path: string) => path.split("/").pop() || path;
const DRAFT = /^(draft|entwurf|unapproved|nicht freigegeben)$/i;

/** An artifact from a directive's attributes; null without an absolute path. */
export function artifactOf(a: Attrs): Artifact | null {
  const path = (a.path ?? "").trim();
  if (!path.startsWith("/") || path.includes("\0")) return null;
  const ext = extOf(path);
  const kind = (ARTIFACT_KINDS as readonly string[]).includes(a.kind) ? (a.kind as ArtifactKind) : (BY_EXT[ext] ?? "document");
  const title = (a.title ?? "").trim() || nameOf(path).replace(/\.[^.]+$/, "");
  const version = (a.version ?? "").trim().replace(/^(\d)/, "v$1");
  return { path, kind, title, version, draft: DRAFT.test(a.status ?? "") || a.draft === "true" || a.draft === "1", ext };
}

/** A MEDIA: path with a known extension becomes a card too (kind from the extension). */
export const mediaArtifact = (path: string): Artifact | null => (MEDIA_ARTIFACT.has(extOf(path)) ? artifactOf({ path }) : null);

const DIRECTIVE = /^\s*::(view|browser|artifact)\{(.*)\}\s*$/;
const MEDIA = /^\s*MEDIA:\s*(\/\S.*?)\s*$/;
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
    if (d) {
      const a = parseAttrs(d[2]);
      const art = d[1] === "artifact" ? artifactOf(a) : null;
      if (art) flush(), out.push({ k: "artifact", a: art });
      else if (d[1] !== "artifact" && (d[1] === "browser" ? /^https?:\/\//.test(a.url ?? "") : a.name)) (flush(), out.push({ k: "row", kind: d[1] as "view" | "browser", a }));
      else buf.push(line);
    } else if (m) {
      const art = mediaArtifact(m[1]);
      flush();
      out.push(art ? { k: "artifact", a: art } : { k: "media", path: m[1] });
    } else buf.push(line);
  }
  flush();
  return out;
}

/** Plain text of an answer, without directive lines (for copying). */
export const answerText = (text: string) =>
  splitAnswer(text)
    .map((b) => (b.k === "md" ? b.text : b.k === "media" ? b.path : b.k === "artifact" ? b.a.path : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

/** The artifacts in a session's answers, newest first, each path and version once. */
export function artifactsIn(texts: string[]): Artifact[] {
  const seen = new Map<string, Artifact>();
  for (const t of texts)
    for (const b of splitAnswer(t))
      if (b.k === "artifact") {
        const key = b.a.path + "\n" + b.a.version;
        seen.delete(key);
        seen.set(key, b.a);
      }
  return [...seen.values()].reverse();
}

/** The versions of one artifact in a list: same title (case-insensitive), newest first as in the list. */
export const versionsOf = (a: Artifact, list: Artifact[]) => {
  const k = a.title.trim().toLowerCase();
  const v = list.filter((x) => x.title.trim().toLowerCase() === k);
  return v.some((x) => x.path === a.path && x.version === a.version) ? v : [a, ...v];
};

export const KIND_LABEL: Record<ArtifactKind, string> = { document: "Dokument", presentation: "Präsentation", spreadsheet: "Tabelle", site: "Webseite", image: "Bild", pdf: "PDF", email: "E-Mail" };

/** How the pane shows a file: natively, as text, converted to PDF on the server, or only as a download. */
export type ArtifactView = "html" | "pdf" | "image" | "markdown" | "text" | "office" | "file";
export function viewOf(a: Pick<Artifact, "ext">): ArtifactView {
  const e = a.ext;
  if (e === "html" || e === "htm") return "html";
  if (e === "pdf") return "pdf";
  if (/^(png|jpe?g|gif|webp)$/.test(e)) return "image";
  if (e === "md") return "markdown";
  if (e === "txt" || e === "csv") return "text";
  if (/^(docx|pptx|xlsx|doc|ppt|xls|odt|odp|ods)$/.test(e)) return "office";
  return "file";
}

export const sizeLabel = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB`);
