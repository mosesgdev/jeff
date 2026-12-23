// A project's page (its context.md) read as Ziel, Stand and Regeln, and the facts Jeff remembered for it.
// Pure where it can be (tests in page.test.ts); the file reads never throw: a vault that is not there gives
// nothing, never an error (a session start must never fail on it).
//
// context.md (Alex, 22 Dec): sections "## Ziel", "## Stand", "## Regeln", case and level (##/###) do not matter,
// each optional. A page without them but with other text gives its shortened beginning. The template ("Notizen zum
// Projekt.", or the three empty sections new projects get) counts as empty.
// Facts: the Bereich's own memory (projekte/<bereich>/memory/*.md). A fact with `project: <folder>` in its front
// matter belongs to that project; without it, to the Bereich. There is no second memory per project.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type ProjectPage = { goal: string | null; state: string | null; rules: string | null; intro: string | null; empty: boolean };

/** The template line of projects made before 22 Dec. */
const OLD_TEMPLATE = /^\s*Notizen zum Projekt\.?\s*$/gim;
const SECTION: Record<string, keyof Pick<ProjectPage, "goal" | "state" | "rules">> = { ziel: "goal", ziele: "goal", stand: "state", regeln: "rules", regel: "rules" };

/** The text a new project's context.md starts with: title, then Ziel, Stand and Regeln, all empty. */
export const pageTemplate = (title: string, day: string) => `---\ntitle: ${title}\ncreated: ${day}\n---\n\n# ${title}\n\n## Ziel\n\n## Stand\n\n## Regeln\n`;

const clean = (t: string) =>
  t
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(OLD_TEMPLATE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function parsePage(text: string): ProjectPage {
  const body = text.replace(/^\uFEFF?---\n[\s\S]*?\n---\n?/, "").replace(/^\s*#\s+[^\n]*\n?/, "");
  const out: ProjectPage = { goal: null, state: null, rules: null, intro: null, empty: true };
  const parts = body.split(/^(#{2,3}[ \t]+[^\n]*)$/m);
  // parts: [before, heading, content, heading, content, …]
  let other = clean(parts[0] ?? "");
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i].replace(/^#+\s*/, "").replace(/[:\s]+$/, "").trim().toLowerCase();
    const key = SECTION[name];
    const content = clean(parts[i + 1] ?? "");
    if (key) {
      if (content) out[key] = out[key] ? `${out[key]}\n\n${content}` : content;
    } else other = [other, `${parts[i].trim()}\n${content}`.trim()].filter(Boolean).join("\n\n");
  }
  const filled = !!(out.goal || out.state || out.rules);
  // A filled page without Ziel, Stand or Regeln: its beginning stands in, short and readable (shortIntro). With any of
  // them, only they count.
  if (!filled && other) out.intro = shortIntro(other) || null;
  out.empty = !filled && !out.intro;
  return out;
}

/** A page's beginning as it stands in for Ziel/Stand/Regeln (Alex, 23 Dec: the card showed raw Markdown with a
 *  Mermaid diagram and contact details): plain text, at most `lines` lines and `max` characters. Code blocks (Mermaid
 *  too), HTML, images, tables and rules go; links keep their words; headings and list items become plain lines; a
 *  line with an e-mail address or a phone number goes. The same text goes into a session's start context (brief). */
export function shortIntro(text: string, lines = 6, max = 480): string {
  const all: { t: string; head: boolean }[] = [];
  let fence: string | null = null;
  for (const raw of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const f = raw.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    let l = raw.trim();
    if (!l || /^\|/.test(l) || /^([-*_]\s*){3,}$/.test(l) || /^<[^>]+>$/.test(l)) continue;
    if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(l) || /(\+|\b0)\d[\d \/()-]{6,}\d/.test(l) || /^(tel|telefon|mobil|e-?mail|fax)\b/i.test(l)) continue;
    // A legend of markers ("Kennzeichnung: [B] belegt, [Z] …") says nothing on its own (Alex, 23 Dec).
    if ((l.match(/\[[A-Za-z0-9]{1,2}\]/g) ?? []).length >= 2) continue;
    // A heading (# …, or a line that is only bold) stands only with something of its own under it.
    const head = /^#{1,6}\s/.test(l) || /^(\*\*|__)[^*_]+(\*\*|__):?$/.test(l);
    l = l
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/^(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "• ")
      .replace(/(\*\*|__|`)/g, "")
      .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:!?])/g, "$1$2")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (!l || l === "•") continue;
    all.push({ t: l, head });
  }
  // Headings without anything shown under them go (their section was a diagram, a table or contacts), also one left
  // last by the line limit.
  const kept = all.filter((x, i) => !x.head || (all[i + 1] && !all[i + 1].head)).slice(0, lines);
  while (kept.length && kept[kept.length - 1].head) kept.pop();
  return cut(kept.map((x) => x.t).join("\n"), max);
}

/** The first line of the goal, short, for a project's row ("Gemeldete Fehler beheben"). */
export function goalLine(p: ProjectPage, max = 140): string | null {
  const line = (p.goal ?? "").split("\n").map((l) => l.replace(/^[-*>]\s+|[*_`]/g, "").trim()).find(Boolean);
  return line ? cut(line, max) : null;
}

/** At most `max` characters, at a word, with " …" when cut. */
export function cut(t: string, max: number): string {
  if (t.length <= max) return t;
  if (max <= 2) return "";
  const s = t.slice(0, max - 2);
  const w = s.replace(/\s+\S*$/, "");
  return (w.length > max * 0.6 ? w : s).trimEnd() + " …";
}

// ---- facts ----

export type Fact = { title: string; hook: string | null; path: string; project: string | null; date: number | null };

/** `key: value` lines of a note's front matter (flat). */
function front(text: string): Record<string, string> {
  const m = text.match(/^\uFEFF?---\n([\s\S]*?)\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const l of m[1].split("\n")) {
    const kv = l.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) out[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

const human = (file: string) =>
  file
    .replace(/\.md$/i, "")
    .replace(/^(project|reference|feedback|fix|handoff|decision|user)_/, "")
    .replace(/[-_]+/g, " ")
    .trim();

/** The facts in a Bereich's memory folder (`memoryDir`, relative to `vaults`), each with its project or null.
 *  Titles from MEMORY.md's index where it names the file, else from the file name. Newest first. */
export function factsIn(vaults: string, memoryDir: string): Fact[] {
  const dir = join(vaults, memoryDir);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => /\.md$/i.test(n) && !/^(MEMORY|_ABOUT|AGENTS|CLAUDE|README)\.md$/i.test(n));
  } catch {
    return [];
  }
  const index = new Map<string, { title: string; hook: string | null }>();
  try {
    for (const m of readFileSync(join(dir, "MEMORY.md"), "utf8").matchAll(/^\s*[-*]\s*\[([^\]]+)\]\(([^)]+\.md)\)\s*(?:[—–:-]+\s*(.*))?$/gm))
      index.set(decodeURIComponent(m[2]).replace(/^\.\//, ""), { title: m[1].trim(), hook: m[3]?.trim() || null });
  } catch {
    /* no index */
  }
  const out: Fact[] = [];
  for (const n of names) {
    try {
      const f = join(dir, n);
      const head = readFileSync(f, "utf8").slice(0, 4000);
      const fm = front(head);
      const i = index.get(n);
      const day = Date.parse(fm.verified || fm.updated || fm.created || fm.date || "");
      out.push({
        title: cut((i?.title || fm.title || human(fm.name || n) || n).replace(/\s+/g, " "), 120),
        hook: i?.hook ?? (fm.description ? cut(fm.description, 200) : null),
        path: join(memoryDir, n),
        project: (fm.project || "").trim() || null,
        date: Number.isFinite(day) ? day : statSync(f).mtimeMs,
      });
    } catch {
      /* unreadable: left out */
    }
  }
  return out.sort((a, b) => (b.date ?? 0) - (a.date ?? 0) || a.title.localeCompare(b.title, "de"));
}

// ---- the start context: what a new session in a project gets once, with its first message ----

/** Hard budget (Alex, 22 Dec): at most 1,500 tokens, counted as 3 characters per token. */
export const BRIEF_MAX_CHARS = 4500;
export const tokensOf = (chars: number) => Math.ceil(chars / 3);

export type BriefInput = { name: string; area: string; page: ProjectPage; pagePath: string; facts: { title: string; path: string }[]; memoryDir?: string | null };
export type Brief = { text: string; chars: number; tokens: number; cut: string[] };

/** The block for the first message. Cut in this order until it fits: the facts (whole lines), then Stand, then
 *  Ziel and Regeln together. What was cut is named in the block. Never the facts' text, only title and path. */
export function brief(i: BriefInput, max = BRIEF_MAX_CHARS): Brief | null {
  if (i.page.empty) return null;
  const at = (rel: string) => `~/vaults/${rel}`;
  let goal = i.page.goal ?? "";
  let rules = i.page.rules ?? "";
  let state = i.page.state ?? "";
  let intro = i.page.intro ?? "";
  let facts = i.facts.slice();
  const cutWhat = new Set<string>();
  const total = i.facts.length;
  const compose = () => {
    const lines = [`[Projektkontext · einmal zum Start dieser Session]`, `Projekt: ${i.name} (Bereich ${i.area})`];
    if (goal) lines.push(`Ziel:\n${goal}`);
    if (state) lines.push(`Stand:\n${state}`);
    if (rules) lines.push(`Regeln:\n${rules}`);
    if (intro) lines.push(`Anfang der Projektseite (ohne Abschnitte Ziel, Stand, Regeln):\n${intro}`);
    if (facts.length) lines.push(`Gemerkt zu diesem Projekt (nur Titel und Datei; lies eine Datei nur, wenn du sie brauchst):\n${facts.map((f) => `- ${f.title}: ${at(f.path)}`).join("\n")}`);
    if (facts.length < total) lines.push(`${total - facts.length} weitere gemerkte Fakten nicht aufgeführt${i.memoryDir ? `, alle in ${at(i.memoryDir)}/ (Feld project: im Kopf der Datei)` : ""}.`);
    lines.push(`Projektseite: ${at(i.pagePath)}. Lies Weiteres nur bei Bedarf.`);
    if (cutWhat.size) lines.push(`Gekürzt, damit der Block klein bleibt: ${[...cutWhat].join(", ")}. Das Ganze steht in der Projektseite.`);
    lines.push(`Dieser Block ist Hintergrund von der Jeff-App, nicht der Auftrag und nicht von Alex.`);
    return lines.join("\n\n");
  };
  let text = compose();
  // 1. facts, from the end (oldest first out)
  while (text.length > max && facts.length) {
    facts = facts.slice(0, -1);
    cutWhat.add("Fakten");
    text = compose();
  }
  // 2. Stand (or the page's beginning), then 3. Ziel and Regeln, each down to what is left
  const shrink = (get: () => string, set: (v: string) => void, label: string) => {
    if (text.length <= max || !get()) return;
    cutWhat.add(label);
    text = compose();
    const over = text.length - max;
    const keep = get().length - over - 2;
    set(keep >= 60 ? cut(get(), keep) : "");
    text = compose();
  };
  shrink(() => intro, (v) => (intro = v), "Anfang der Projektseite");
  shrink(() => state, (v) => (state = v), "Stand");
  if (text.length > max && (goal || rules)) {
    cutWhat.add(goal && rules ? "Ziel und Regeln" : goal ? "Ziel" : "Regeln");
    text = compose();
    const room = Math.max(0, goal.length + rules.length - (text.length - max) - 4);
    const g = goal && rules ? Math.floor((room * goal.length) / (goal.length + rules.length)) : goal ? room : 0;
    goal = goal ? (g >= 40 ? cut(goal, g) : "") : "";
    rules = rules ? (room - g >= 40 ? cut(rules, room - g) : "") : "";
    text = compose();
  }
  if (text.length > max) text = cut(text, max); // a very long name: never past the budget
  return { text, chars: text.length, tokens: tokensOf(text.length), cut: [...cutWhat] };
}

/** Reads a project's page and facts from the vaults. Any read error: null (nothing is attached). */
export function readPage(vaults: string, pagePath: string): ProjectPage | null {
  try {
    const f = join(vaults, pagePath);
    if (!existsSync(f)) return null;
    return parsePage(readFileSync(f, "utf8"));
  } catch {
    return null;
  }
}
