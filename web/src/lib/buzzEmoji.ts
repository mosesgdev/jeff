// Emoji in the composer as Buzz Desktop has them (Apache 2.0, commit a3811ada2c63, see NOTICE):
// - emojiQuery: verbatim from src/bundled/emoji/emoji-query.ts (when ":name" before the caret asks for an emoji);
// - normalize, rankShortcodes, semanticScore, the standard set and rankEmoji: from emoji-search.ts, without
//   community emoji, use counts and skin tones (Jeff has none yet);
// - EMOTICONS: verbatim from src/features/messages/composer-emoticons.ts; emoticonBefore is Jeff's plain-text
//   reading of its rule (a face typed as its own word, then a space; not in code; "8)" not closing a parenthesis).
// The emoji data (@emoji-mart/data, MIT) loads only when the first ":" asks for it.

const SHORTCODE = "[a-zA-Z0-9_+-]{2,64}";
const QUERY = new RegExp(`:(${SHORTCODE})$`, "u");
const CLOSED = new RegExp(`:${SHORTCODE}:$`, "u");
// Pictographs plus the code points that end skin-tone, flag, keycap and tag
// (England/Scotland/Wales) sequences.
const EMOJI = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u20E3|\u{E007F})[\uFE0E\uFE0F]?$/u;

/**
 * Start/whitespace/opening-bracket boundaries exclude URLs, times and closed codes.
 * A converted emoji or a completed shortcode at its own boundary also counts, so
 * `😄:wave` and `:bufo::wave` chain without a space while `std::vector` stays text.
 */
export function emojiQuery(text: string, caret: number) {
  if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const match = before.match(QUERY);
  if (!match) return null;
  const query = match[1] ?? "";
  const start = caret - query.length - 1;
  if (!atBoundary(before.slice(0, start))) return null;
  return { start, end: caret, query };
}

function atBoundary(prefix: string): boolean {
  if (prefix === "" || /[\s([{]$/u.test(prefix) || EMOJI.test(prefix)) return true;
  const closed = prefix.match(CLOSED);
  return closed !== null && atBoundary(prefix.slice(0, -closed[0].length));
}

export type EmojiMatch = Readonly<{ id: string; shortcode: string; name: string; text: string }>;
type Standard = EmojiMatch & { terms: readonly string[] };

export const normalize = (value: string) => value.toLowerCase().replace(/[-_\s]/g, "");

type ShortcodeScore = Readonly<{ tier: number; score: number }>;

function subsequenceSpan(query: string, target: string) {
  let first = -1;
  let last = -1;
  let queryIndex = 0;
  for (let index = 0; index < target.length && queryIndex < query.length; index++) {
    if (target[index] !== query[queryIndex]) continue;
    if (first < 0) first = index;
    last = index;
    queryIndex++;
  }
  return queryIndex === query.length ? last - first : undefined;
}

function shortcodeScore(query: string, shortcode: string): ShortcodeScore | undefined {
  const target = normalize(shortcode);
  if (query === target) return { tier: 0, score: 0 };
  if (target.startsWith(query)) return { tier: 1, score: 0 };
  const index = target.indexOf(query);
  if (index >= 0) return { tier: 2, score: index };
  const span = subsequenceSpan(query, target);
  return span === undefined ? undefined : { tier: 3, score: span };
}

export function rankShortcodes<T>(query: string, items: readonly T[], shortcode: (item: T) => string) {
  const needle = normalize(query);
  if (!needle) return [];
  return items
    .flatMap((item) => {
      const match = shortcodeScore(needle, shortcode(item));
      return match ? [{ item, ...match }] : [];
    })
    .sort((a, b) => a.tier - b.tier || a.score - b.score || shortcode(a.item).length - shortcode(b.item).length || shortcode(a.item).localeCompare(shortcode(b.item)));
}

type RawData = { emojis: Record<string, { id: string; name: string; keywords: string[]; skins: { native: string }[] }>; aliases: Record<string, string>; categories: { id: string; emojis: string[] }[] };
let raw: Promise<RawData> | undefined;
/** The emoji-mart data set, loaded once (Vite serves the JSON as a module; tests hand it in with setEmojiData). */
export function emojiData(): Promise<RawData> {
  raw ??= import("@emoji-mart/data").then((m) => m.default as unknown as RawData).catch((e: unknown) => ((raw = undefined), Promise.reject(e)));
  return raw;
}
export const setEmojiData = (d: unknown) => void ((raw = Promise.resolve(d as RawData)), (standard = undefined));
let standard: Promise<readonly Standard[]> | undefined;
function loadStandard() {
  standard ??= emojiData().then((data) => {
    const aliases = new Map<string, string[]>();
    for (const [alias, id] of Object.entries(data.aliases)) aliases.set(id, [...(aliases.get(id) ?? []), alias]);
    return Object.values(data.emojis).flatMap((emoji) => {
      const native = emoji.skins[0]?.native;
      return native
        ? [{ id: `unicode/${emoji.id}`, shortcode: emoji.id, name: emoji.name, text: native, terms: [emoji.id.toLowerCase(), ...emoji.name.toLowerCase().split(/[-_\s]+/), ...emoji.keywords.map((t) => t.toLowerCase()), ...(aliases.get(emoji.id) ?? []).map((t) => t.toLowerCase())].filter(Boolean) }]
        : [];
    });
  });
  return standard;
}

function semanticScore(query: string, terms: readonly string[]) {
  let best: number | undefined;
  for (const [index, term] of terms.entries()) {
    if (!term.startsWith(query)) continue;
    const score = index * 2 + (term === query ? 0 : 1);
    best = best === undefined ? score : Math.min(best, score);
  }
  return best;
}

/** Emoji for a typed name, Buzz's order: the literal shortcode, exact and prefix matches, names and keywords, fuzzy. */
export async function searchEmoji(query: string, limit = 8): Promise<readonly EmojiMatch[]> {
  const native = await loadStandard();
  if (!normalize(query)) return [];
  const rank = (items: readonly Standard[]) => rankShortcodes(query, items, (item) => item.shortcode);
  const semantic = native
    .flatMap((item) => {
      const score = semanticScore(query.toLowerCase(), item.terms);
      return score === undefined ? [] : [{ item, score }];
    })
    .sort((a, b) => a.score - b.score || a.item.id.localeCompare(b.item.id))
    .map(({ item }) => item);
  const semanticIds = new Set(semantic.map((item) => item.id));
  const combined = [...semantic, ...rank(native).map(({ item }) => item).filter((item) => !semanticIds.has(item.id))];
  const literal = query.toLowerCase();
  const strong = rank(combined)
    .filter(({ tier }) => tier <= 1)
    .map((match) => (match.item.shortcode.toLowerCase() === literal ? { ...match, tier: -1 } : match));
  const promoted = new Set(strong.map(({ item }) => item.id));
  const ranked = [...strong, ...combined.filter((item) => !promoted.has(item.id)).map((item) => ({ item, tier: semanticIds.has(item.id) ? 2 : 3 }))].sort((a, b) => a.tier - b.tier).map(({ item }) => item);
  return ranked.slice(0, limit).map(({ terms: _t, ...item }) => item);
}

// Slack's table, so faces convert as Slack users expect, then a few common
// faces it lacks. The curly-quote cry is what macOS smart quotes type.
export const EMOTICONS: Readonly<Record<string, string>> = {
  ":o)": "🐵", "</3": "💔", "=)": "😃", "=-)": "😃", ":D": "😄", ":-D": "😄", ":>": "😆", ":->": "😆", ";)": "😉", ";-)": "😉", "8)": "😎",
  ":|": "😐", ":-|": "😐", ":\\": "😕", ":-\\": "😕", ":/": "😕", ":-/": "😕", ":*": "😘", ":-*": "😘", ":p": "😛", ":-p": "😛", ":P": "😛",
  ":-P": "😛", ":b": "😛", ":-b": "😛", ";p": "😜", ";-p": "😜", ";b": "😜", ";-b": "😜", ";P": "😜", ";-P": "😜", "):": "😞", ":(": "😞",
  ":-(": "😞", ">:(": "😠", ">:-(": "😠", ":'(": "😢", "D:": "😧", ":o": "😮", ":-o": "😮", ":O": "😮", ":-O": "😮", ":)": "🙂", "(:": "🙂",
  ":-)": "🙂", "<3": "❤️", ":’(": "😢", XD: "😆", xD: "😆", "B-)": "😎", "8-)": "😎", "-_-": "😑",
};
// Longest first, so >:( wins over :(.
const FACES = Object.keys(EMOTICONS).sort((a, b) => b.length - a.length);

/** After a space typed at the end of `text`: the text with a face just before it turned into its emoji, or null. */
export function emoticonBefore(text: string): string | null {
  if (!text.endsWith(" ")) return null;
  const before = text.slice(0, -1);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  // Not inside code: an unclosed backtick on the line, or an open fence.
  if ((line.match(/`/g)?.length ?? 0) % 2 || (before.match(/^```/gm)?.length ?? 0) % 2) return null;
  const face = FACES.find((f) => {
    const at = before.length - f.length;
    return before.endsWith(f) && (at === 0 || /\s/.test(before[at - 1] ?? ""));
  });
  if (!face) return null;
  const start = before.length - face.length;
  if (face === "8)") {
    let depth = 0;
    for (const ch of line.slice(0, line.length - face.length)) depth = ch === "(" ? depth + 1 : ch === ")" && depth ? depth - 1 : depth;
    if (depth > 0) return null;
  }
  return before.slice(0, start) + EMOTICONS[face] + " ";
}
