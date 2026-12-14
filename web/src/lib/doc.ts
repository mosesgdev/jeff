// What the document viewer (ui/views/DocView.tsx) does with a file, decided by its name alone.
export type DocKind = "md" | "text" | "csv" | "pdf" | "html" | "image" | "video" | "none";

const TEXT = new Set([
  "txt", "log", "json", "jsonl", "yaml", "yml", "toml", "ini", "xml", "sql", "sh", "zsh", "bash",
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "swift", "kt", "java", "c", "h", "cpp", "css", "scss",
]);

export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

export function docKind(name: string): DocKind {
  const e = extOf(name);
  if (e === "md" || e === "markdown") return "md";
  if (e === "csv" || e === "tsv") return "csv";
  if (e === "pdf") return "pdf";
  if (e === "html" || e === "htm") return "html";
  if (/^(png|jpe?g|gif|webp|svg)$/.test(e)) return "image";
  if (/^(mp4|mov|webm)$/.test(e)) return "video";
  if (TEXT.has(e)) return "text";
  return "none";
}

/** Kinds read as text (fetched, size-checked) before they show. */
export const isText = (k: DocKind) => k === "md" || k === "text" || k === "csv" || k === "html";

/** Text larger than this is not rendered; the viewer offers the download instead. */
export const TEXT_MAX = 2 * 1024 * 1024;

/** A simple CSV/TSV reader: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string, sep = text.split("\n", 1)[0].includes("\t") && !text.split("\n", 1)[0].includes(",") ? "\t" : ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (f += '"'), i++;
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"' && f === "") q = true;
    else if (c === sep) row.push(f), (f = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f), rows.push(row), (row = []), (f = "");
    } else f += c;
  }
  if (f !== "" || row.length) row.push(f), rows.push(row);
  return rows;
}

/** YAML front matter (`---` … `---` at the top) as key/value pairs, and the Markdown after it. */
export function frontMatter(md: string): { meta: [string, string][]; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { meta: [], body: md };
  const meta: [string, string][] = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w.-]+):\s*(.*)$/.exec(line);
    if (kv) meta.push([kv[1], kv[2].replace(/^["']|["']$/g, "")]);
    else if (meta.length && line.trim()) meta[meta.length - 1][1] += " " + line.trim().replace(/^-\s*/, "");
  }
  return { meta, body: md.slice(m[0].length) };
}
