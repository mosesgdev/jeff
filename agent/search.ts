// Searching one session's messages for terms (jeff_project_ask, server/projects/ask.ts). Pure, and used on both
// machines: by the T3 agent (GET /sessions/search) and by the server for Hermes transcripts, so a hit means the same.
// A term is one or more word forms joined by "|" ("prod|produktion"); text is compared word by word, folded: case,
// accents and ß, and ae/oe/ue like ä/ö/ü on both sides.

export type Entry = { role: "user" | "assistant"; text: string; /** ms; null when the harness has no time for it */ at: number | null };
/** A cut-out of one message. `terms`: the positions of the terms it has; `last`: the last thing said before the other's turn. */
export type Hit = Entry & { terms: number[]; last?: boolean };
export type Searched = { messages: number; /** per term, how many messages have it */ df: number[]; hits: Hit[]; /** the newest closing answers, whatever they say */ recent: Hit[] };

export const EXCERPT = 480;

export const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([aou])e/g, "$1");

/** Whether a folded word is a form of the term: numbers whole; short words whole; longer ones as the beginning of a
 *  word, and from 6 letters on also inside one (German compounds). */
export function wordIs(word: string, form: string): boolean {
  if (word === form) return true;
  if (/^\d+$/.test(form) || form.length < 4) return false;
  return word.startsWith(form) || (form.length >= 6 && word.includes(form));
}

type Mark = { from: number; to: number; term: number };
function marks(text: string, terms: string[][]): Mark[] {
  const out: Mark[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const w = fold(m[0]);
    for (let t = 0; t < terms.length; t++) if (terms[t].some((f) => wordIs(w, f))) out.push({ from: m.index, to: m.index + m[0].length, term: t });
  }
  return out;
}

/** The `max` characters that hold the most different terms (the beginning when there are none), cut at words. */
export function excerpt(text: string, ms: Mark[], max = EXCERPT): string {
  const flat = (s: string) => s.replace(/\[([^\]\n]+)\]\(https?:[^)\s]*\)/g, "$1").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  if (text.length <= max) return flat(text);
  let from = 0;
  let best = 0;
  for (const m of ms) {
    const start = Math.max(0, m.from - 150);
    const n = new Set(ms.filter((x) => x.from >= start && x.to <= start + max).map((x) => x.term)).size;
    if (n > best) (best = n), (from = start);
  }
  from = Math.min(from, text.length - max);
  if (from > 0) {
    // At the start of a line or sentence when one is near, else at a word.
    const lead = text.slice(from, from + 120);
    const cut = lead.search(/\n|[.!?] /);
    const first = ms.find((x) => x.from >= from)?.from ?? Infinity;
    const word = lead.search(/\s/);
    from += cut >= 0 && from + cut < first ? cut + 1 : word >= 0 && from + word < first ? word + 1 : 0;
  }
  const end = Math.min(text.length, from + max);
  let body = text.slice(from, end);
  if (end < text.length) body = body.replace(/\s+\S*$/, "");
  return `${from > 0 ? "… " : ""}${flat(body)}${end < text.length ? " …" : ""}`;
}

export const parseTerms = (terms: string[]) => terms.map((t) => t.split("|").map(fold).filter(Boolean));

/** Every message is searched. At most `hits` cut-outs: most different terms first, then closing answers, then the newest. */
export function searchEntries(entries: Entry[], terms: string[], o: { hits?: number; recent?: number } = {}): Searched {
  const list = entries.filter((e) => e.text.trim());
  const forms = parseTerms(terms);
  const df = forms.map(() => 0);
  const found: { i: number; ms: Mark[]; n: number }[] = [];
  const closing = (i: number) => list[i].role === "assistant" && list[i + 1]?.role !== "assistant";
  const cut = (i: number, ms: Mark[]): Hit => ({ role: list[i].role, text: excerpt(list[i].text, ms), at: list[i].at, terms: [...new Set(ms.map((m) => m.term))].sort((a, b) => a - b), ...(closing(i) ? { last: true } : {}) });
  list.forEach((e, i) => {
    const ms = marks(e.text, forms);
    const has = new Set(ms.map((m) => m.term));
    for (const t of has) df[t]++;
    if (has.size) found.push({ i, ms, n: has.size });
  });
  found.sort((a, b) => b.n - a.n || Number(closing(b.i)) - Number(closing(a.i)) || b.i - a.i);
  const recent: Hit[] = [];
  for (let i = list.length - 1; i >= 0 && recent.length < (o.recent ?? 0); i--) if (closing(i)) recent.push(cut(i, marks(list[i].text, forms)));
  return { messages: list.length, df, hits: found.slice(0, o.hits ?? 6).map((f) => cut(f.i, f.ms)), recent };
}

/** At most `n` of these run at once; the others wait. */
export function limiter(n: number) {
  let busy = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (busy >= n) await new Promise<void>((go) => queue.push(go));
    else busy++;
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      if (next) next();
      else busy--;
    }
  };
}
