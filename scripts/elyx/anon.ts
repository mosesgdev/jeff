// Neutral stand-ins for the real data the Elyx screens and their comparison shots are built from.
// The repo is public: structure, counts, states and times come from mini1 as they are; names, titles and
// texts become placeholder words of about the same length (the same word always maps to the same stand-in),
// pictures become grey and custom Bereich logos fall back to the swatch.

const KEEP_KEYS = new Set([
  "id", "native", "harness", "area", "state", "where", "category", "by", "kind", "type", "status", "role",
  "start", "end", "link", "url", "color", "parent", "item", "meeting", "model", "provider", "mime",
  "icon", "profile", "method", "jsonrpc", "repo", "event", "titleSource", "origin",
]);
// Product words and UI vocabulary the app itself shows: never personal.
const KEEP_WORDS = new Set([
  "Jeff", "Hermes", "Alex", "Recall", "Team", "Opus", "Sonnet", "Claude", "Codex", "T3", "Code", "Mini", "MacBook",
  "Review", "Merge", "Session", "Sessions", "Meeting", "Meetings", "Termin", "Termine", "Daily", "Weekly", "Stand",
  "Up", "und", "oder", "mit", "für", "der", "die", "das", "den", "dem", "ein", "eine", "zu", "im", "in", "auf", "von",
  "nicht", "ist", "PR", "offen", "Checks", "laufen", "grün", "gemergt", "Zuhause", "Heute", "Morgen",
]);
const SHORT_KEEP = new Set(["CTA", "API", "PDF", "CSV", "URL", "SMS", "CRM", "SEO", "DSG", "FAQ", "MCP", "SSH", "CLI", "TSX", "CSS"]);
const POOL: Record<number, string[]> = {
  4: ["Plan", "Text", "Ziel", "Bild", "Form", "Teil", "Weg", "Satz", "Idee", "Ruhe", "Kurs", "Stil", "Feld", "Takt"],
  5: ["Liste", "Daten", "Notiz", "Frage", "Thema", "Ablauf", "Karte", "Seite", "Punkt", "Stand", "Spalte", "Probe"],
  6: ["Angebot", "Termin", "Muster", "Ansicht", "Ordner", "Abgleich", "Vorlage", "Bereich", "Schritt", "Entwurf"],
  7: ["Prüfung", "Übersicht", "Beispiel", "Aufgabe", "Rahmen", "Vorgang", "Anfrage", "Planung", "Struktur"],
  8: ["Vorschlag", "Anpassung", "Unterlage", "Abschnitt", "Beschluss", "Stichwort", "Aufstellung", "Auswertung"],
  9: ["Zusammenfassung", "Vorbereitung", "Rückmeldung", "Abstimmung", "Überarbeitung", "Formulierung", "Einordnung"],
};
const NAMES = ["Anna", "Ben", "Clara", "David", "Emma", "Felix", "Greta", "Hugo", "Ida", "Jonas", "Lena", "Max", "Nora", "Paul"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function word(w: string): string {
  if (KEEP_WORDS.has(w) || /\d/.test(w)) return w;
  // short words stay (articles, "btw", "AI"), except a short name in capitals such as a customer's initials
  if (w.length <= 3) return w.length === 3 && w === w.toUpperCase() && !SHORT_KEEP.has(w) ? "ABC" : w;
  const n = Math.min(9, Math.max(4, w.length));
  const pool = POOL[n];
  let r = pool[hash(w) % pool.length];
  if (w[0] === w[0].toLowerCase()) r = r.toLowerCase();
  if (w === w.toUpperCase() && w.length > 1) r = r.toUpperCase();
  return r;
}

/** Placeholder text with the same shape: punctuation, numbers, markdown and short words stay. */
export function anonText(s: string): string {
  if (/^(https?:|data:)/.test(s) || /^#[0-9a-f]{3,8}$/i.test(s) || /^[a-z0-9_]{1,14}$/.test(s) || /^\d{4}-\d\d-\d\d/.test(s)) return s;
  // a slug (a note's file name such as "kunde-2026-10-29"): every part counts, short ones too
  if (!/\s/.test(s) && /-/.test(s)) return s.replace(/\p{L}[\p{L}'’]*/gu, (w) => (w.length <= 3 && !KEEP_WORDS.has(w) ? word(w + "xx") : word(w)));
  return s.replace(/\p{L}[\p{L}'’]*/gu, word);
}

export function anonName(s: string): string {
  return NAMES[hash(s) % NAMES.length];
}

/** Walks an API response: keeps ids, states, dates and URLs, replaces everything a person wrote or is called. */
export function anon(v: unknown, key = ""): unknown {
  if (typeof v === "string") {
    if (KEEP_KEYS.has(key) || key.endsWith("At") || key.endsWith("Id")) return v;
    if (key === "people" || key === "who" || key === "from" || key === "author" || key === "sender") return anonName(v);
    return anonText(v);
  }
  if (Array.isArray(v)) return v.map((x) => anon(x, key));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = anon(x, k);
    return o;
  }
  return v;
}

/** /api/config: Bereich names stay (they are in the repo's fixtures), custom logos and personal keys go. */
export function anonConfig(c: any) {
  return {
    ...c,
    user: { ...c.user, buzz: null },
    areas: (c.areas ?? []).map((a: any) => ({ ...a, logo: null, customLogo: false })),
  };
}
