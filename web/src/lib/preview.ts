// A session's preview line for lists: no app directives (::view, ::browser), no MEDIA paths, no Markdown
// marks, no code fences, one line.
export function cleanPreview(t?: string | null): string {
  if (!t) return "";
  return sessionRefs(t, (title) => `„${title}“`)
    .replace(/::(view|browser)\{[^}]*\}?/g, "")
    .replace(/::(view|browser)\{.*$/g, "")
    .replace(/MEDIA:\s*\S+/g, "")
    .replace(/```\w*/g, "")
    .replace(/[*_`#>]+/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[,;:]\s*$/, "");
}

/** An answer for a card: like cleanPreview, but its paragraphs and lines kept. */
export function cleanAnswer(t?: string | null): string {
  if (!t) return "";
  return sessionRefs(t, (title) => `„${title}“`)
    .replace(/::(view|browser)\{[^}]*\}?/g, "")
    .replace(/MEDIA:\s*\S+/g, "")
    .replace(/```\w*/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Choices Jeff offers in his question, e.g. "(locker oder konkreter)" or "Soll ich A oder B nehmen?".
 *  Short options only; anything longer is answered in words. */
export function choicesOf(t?: string | null): string[] {
  const x = cleanPreview(t);
  const m = x.match(/\(([^()]{1,40}?) oder ([^()]{1,40}?)\)/) ?? x.match(/\b(?:ob|lieber|entweder)\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)\s+oder\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)/);
  if (!m) return [];
  const c = [m[1], m[2]].map((s) => s.trim().replace(/[?.!,]+$/, ""));
  return c.every((s) => s && s.split(" ").length <= 4) ? c.map((s) => s[0].toUpperCase() + s.slice(1)) : [];
}

/* ---------- references to other sessions ---------- */
/** Hermes writes another session as `@session:<profile>/<id>`. Nobody should see that id: it becomes the
 *  session's title (lists) or a chip that opens it (Markdown, see Rich). */
const SES_REF = /@session:[\w.-]+\/([\w.-]+)/g;
let namer: (native: string) => { id: string; title: string } | null = () => null;
export const setSessionNamer = (f: typeof namer) => void (namer = f);
export function sessionRefs(t: string, as: (title: string, id: string | null) => string) {
  return t.replace(SES_REF, (_m, native: string) => {
    const s = namer(native);
    return as(s?.title ?? "eine andere Session", s?.id ?? null);
  });
}
