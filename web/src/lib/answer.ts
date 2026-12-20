// An answer's own lines beside its Markdown (server/hermes/note.ts asks Jeff for them):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// Split out of Rich.tsx so node's tests reach it without JSX.

export type Attrs = Record<string, string>;
/** key="value" pairs; a value may hold anything but a double quote. */
export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  for (const m of s.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

const DIRECTIVE = /^\s*::(view|browser)\{(.*)\}\s*$/;
const MEDIA = /^\s*MEDIA:\s*(\/\S.*?)\s*$/;
export type Block = { k: "md"; text: string } | { k: "media"; path: string } | { k: "row"; kind: "view" | "browser"; a: Attrs };

/** Splits an answer into Markdown, MEDIA files and directive rows. Code fences are left alone. */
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
      if (d[1] === "browser" ? /^https?:\/\//.test(a.url ?? "") : a.name) (flush(), out.push({ k: "row", kind: d[1] as "view" | "browser", a }));
      else buf.push(line);
    } else if (m) flush(), out.push({ k: "media", path: m[1] });
    else buf.push(line);
  }
  flush();
  return out;
}

/** Plain text of an answer, without directive lines (for copying). */
export const answerText = (text: string) =>
  splitAnswer(text)
    .map((b) => (b.k === "md" ? b.text : b.k === "media" ? b.path : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

/** While an answer streams, its last line may be half a directive (`::view{name="bu`) or half a table head
 *  (`| a | b |` before its `|---|---|` row): shown raw for a moment, it would jump into a row or a table a
 *  token later; a MEDIA path that still grows would load a file that does not exist. Such a tail waits until it is whole; everything else shows as it comes. */
export function holdPartial(text: string): string {
  const lines = text.split("\n");
  let fence = false;
  for (const l of lines) if (/^\s*```/.test(l)) fence = !fence;
  if (fence) return text; // inside an open code block nothing is a directive or a table
  const last = (lines.at(-1) ?? "").trim();
  if (last && ["::view{", "::browser{", "MEDIA:"].some((k) => k.startsWith(last) || last.startsWith(k)) && !DIRECTIVE.test(last)) return lines.slice(0, -1).join("\n");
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
