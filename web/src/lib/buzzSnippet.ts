// Search snippets as Buzz Desktop shows them (src/features/search/snippet.ts): the words of a query, a message as
// plain text, and the window around the first hit. Used by web/src/ui/comms/BuzzSearch.tsx.

export const fold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The words a query looks for (not operators, not -words), for highlighting. */
export function queryWords(q: string): string[] {
  const text = q.replace(/(^|\s)(from|in|after|before|on|during):\S+/gi, " ");
  const out: string[] = [];
  text.split('"').forEach((part, i) => {
    if (i % 2) return void (part.trim() && out.push(part.trim()));
    for (const w of part.split(/\s+/)) if (w && !w.startsWith("-") && /[\p{L}\p{N}]/u.test(w) && w.toLowerCase() !== "or") out.push(w);
  });
  return out;
}

/** Markdown marks out, as Buzz's preview shows a message (lists, emphasis, code, links as their text). */
export const plain = (t: string) =>
  t
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\\([\\`*_[\]()#<>~&])/g, "$1")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2");

/** The text around the first match (Buzz snippet.ts: about 40 characters before it), on one line. */
export function snippet(text: string, words: string[], max = 160): string {
  const first = (t: string) => {
    const f = fold(t);
    return Math.min(...words.map((w) => f.indexOf(fold(w))).filter((i) => i >= 0), Infinity);
  };
  let one = plain(text).replace(/\s+/g, " ").trim();
  // A hit only in a link's address (Buzz searches the raw text): show the text with its addresses.
  if (!isFinite(first(one))) one = text.replace(/\[([^\]]*)\]\(([^)]*)\)/g, "$1 $2").replace(/\s+/g, " ").trim();
  const at = first(one);
  if (!isFinite(at) || at < 50) return one.length > max ? one.slice(0, max - 1) + "…" : one;
  // Start at a word about 40 characters before the hit; inside one long word (a URL), 40 characters before it.
  const sp = one.lastIndexOf(" ", at - 1);
  const start = sp >= 0 && at - sp <= 60 ? Math.max(sp + 1, one.lastIndexOf(" ", at - 40) + 1) : at - 40;
  const cut = one.slice(start);
  return "…" + (cut.length > max ? cut.slice(0, max - 1) + "…" : cut);
}

