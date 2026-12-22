// Buzz's composer formats (src/features/messages/composer-dom.ts: inlineFormats, blockFormats, linkBindings) for
// Jeff's plain composer field: each tool writes the Markdown Buzz would send around the selection, and a second
// press takes it off again. Shortcuts as in Buzz, except the link: Buzz's ⌘K is Jeff's Eingang, so it is ⌘⇧U
// (Buzz's Slack alias). Spoiler is left out: Jeff does not show spoilers yet.

export type BuzzFormat = "bold" | "italic" | "strike" | "code" | "codeBlock" | "link" | "bullets" | "numbers" | "quote";
type Chord = { key: string; shift?: boolean; alt?: boolean };

export const FORMATS: { f: BuzzFormat; label: string; icon: "bold" | "italic" | "strike" | "code" | "codeBlock" | "link" | "list" | "numbers" | "blockquote"; keys: Chord[]; kbd: string }[] = [
  { f: "bold", label: "Fett", icon: "bold", keys: [{ key: "b" }], kbd: "⌘B" },
  { f: "italic", label: "Kursiv", icon: "italic", keys: [{ key: "i" }], kbd: "⌘I" },
  { f: "strike", label: "Durchgestrichen", icon: "strike", keys: [{ key: "x", shift: true }], kbd: "⌘⇧X" },
  { f: "code", label: "Code", icon: "code", keys: [{ key: "e" }, { key: "c", shift: true }], kbd: "⌘E" },
  { f: "codeBlock", label: "Codeblock", icon: "codeBlock", keys: [{ key: "c", alt: true }, { key: "c", alt: true, shift: true }], kbd: "⌘⌥C" },
  { f: "link", label: "Link", icon: "link", keys: [{ key: "u", shift: true }], kbd: "⌘⇧U" },
  { f: "bullets", label: "Liste", icon: "list", keys: [{ key: "8", shift: true }], kbd: "⌘⇧8" },
  { f: "numbers", label: "Nummerierte Liste", icon: "numbers", keys: [{ key: "7", shift: true }], kbd: "⌘⇧7" },
  { f: "quote", label: "Zitat", icon: "blockquote", keys: [{ key: "9", shift: true }, { key: "b", shift: true }], kbd: "⌘⇧9" },
];

/** The format a key press asks for, or null. `code` is the physical key, so ⌘⇧8 works on any layout. */
export function formatKey(e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): BuzzFormat | null {
  if (!(e.metaKey || e.ctrlKey)) return null;
  const k = /^Key([A-Z])$/.exec(e.code ?? "")?.[1]?.toLowerCase() ?? /^Digit(\d)$/.exec(e.code ?? "")?.[1] ?? e.key.toLowerCase();
  return FORMATS.find((x) => x.keys.some((c) => c.key === k && !!c.shift === e.shiftKey && !!c.alt === e.altKey))?.f ?? null;
}

export type Edit = { text: string; start: number; end: number };

const INLINE: Partial<Record<BuzzFormat, string>> = { bold: "**", italic: "_", strike: "~~", code: "`" };
const PREFIX: Partial<Record<BuzzFormat, (i: number) => string>> = { bullets: () => "- ", numbers: (i) => `${i + 1}. `, quote: () => "> " };
const HAS: Partial<Record<BuzzFormat, RegExp>> = { bullets: /^[-*] /, numbers: /^\d+[.)] /, quote: /^> ?/ };

/** Apply a format to `text` with the selection start…end; returns the new text and selection. */
export function applyFormat(text: string, start: number, end: number, f: BuzzFormat): Edit {
  const sel = text.slice(start, end);
  const mark = INLINE[f];
  if (mark) {
    // Already wrapped, inside or around the selection: take it off.
    if (text.slice(start - mark.length, start) === mark && text.slice(end, end + mark.length) === mark && !(f === "italic" && text[start - 2] === "_"))
      return { text: text.slice(0, start - mark.length) + sel + text.slice(end + mark.length), start: start - mark.length, end: end - mark.length };
    if (sel.length > 2 * mark.length && sel.startsWith(mark) && sel.endsWith(mark)) {
      const inner = sel.slice(mark.length, -mark.length);
      return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
    }
    // Spaces at the edges stay outside the marks, or Markdown would not see them.
    const lead = sel.length - sel.trimStart().length;
    const trail = sel.length - sel.trimEnd().length;
    const core = sel.trim();
    const s = start + lead;
    return { text: text.slice(0, s) + mark + core + mark + text.slice(end - trail), start: s + mark.length, end: s + mark.length + core.length };
  }
  if (f === "link") {
    if (/^https?:\/\/\S+$/.test(sel)) return { text: `${text.slice(0, start)}[](${sel})${text.slice(end)}`, start: start + 1, end: start + 1 };
    const url = "https://";
    const at = start + sel.length + 3;
    return { text: `${text.slice(0, start)}[${sel}](${url})${text.slice(end)}`, start: at, end: at + url.length };
  }
  if (f === "codeBlock") {
    const before = text.slice(0, start);
    const fence = /```\n$/.test(before) && text.slice(end).startsWith("\n```");
    if (fence) return { text: before.slice(0, -4) + sel + text.slice(end + 4), start: start - 4, end: end - 4 };
    const pre = before && !before.endsWith("\n") ? "\n" : "";
    const open = `${pre}\`\`\`\n`;
    return { text: `${before}${open}${sel}\n\`\`\`${text.slice(end)}`, start: start + open.length, end: start + open.length + sel.length };
  }
  // Block formats work on every line the selection touches.
  const a = text.lastIndexOf("\n", start - 1) + 1;
  const bEnd = text.indexOf("\n", end);
  const b = bEnd < 0 ? text.length : bEnd;
  const lines = text.slice(a, b).split("\n");
  const has = HAS[f]!;
  const all = lines.every((l) => has.test(l));
  const strip = (l: string) => l.replace(/^(?:[-*] |\d+[.)] |> ?)/, "");
  const next = lines.map((l, i) => (all ? l.replace(has, "") : PREFIX[f]!(i) + strip(l)));
  const block = next.join("\n");
  const first = next[0].length - lines[0].length;
  return { text: text.slice(0, a) + block + text.slice(b), start: Math.max(a, start + first), end: end + block.length - (b - a) };
}

/** A pasted table (HTML from a sheet or page, or tab-separated text) as a Markdown table, as Buzz's
 *  composer-clipboard.ts does: at most 1,000 cells, otherwise null and the paste stays as it is. */
export function pastedTable(html: string, plain: string): string | null {
  let rows: string[][] = [];
  if (html && /<table[\s>]/i.test(html) && typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const t = doc.querySelector("table");
    if (t) rows = [...t.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th,td")].map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()));
  }
  if (!rows.length && plain.includes("\t")) {
    const ls = plain.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    if (ls.length >= 2 && ls.every((l) => l.includes("\t"))) rows = ls.map((l) => l.split("\t").map((c) => c.trim()));
  }
  rows = rows.filter((r) => r.length);
  const w = Math.max(0, ...rows.map((r) => r.length));
  if (rows.length < 2 || w < 2 || rows.length * w > 1000) return null;
  const cell = (s: string) => s.replace(/\|/g, "\\|");
  const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
  return [line(rows[0]), `| ${Array(w).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
}
