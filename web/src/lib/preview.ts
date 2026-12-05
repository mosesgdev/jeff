// A session's preview line for lists: no app directives (::view, ::browser), no MEDIA paths, no Markdown
// marks, no code fences, one line.
export function cleanPreview(t?: string | null): string {
  if (!t) return "";
  return t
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

/** Choices Jeff offers in his question, e.g. "(locker oder konkreter)" or "Soll ich A oder B nehmen?".
 *  Short options only; anything longer is answered in words. */
export function choicesOf(t?: string | null): string[] {
  const x = cleanPreview(t);
  const m = x.match(/\(([^()]{1,40}?) oder ([^()]{1,40}?)\)/) ?? x.match(/\b(?:ob|lieber|entweder)\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)\s+oder\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)/);
  if (!m) return [];
  const c = [m[1], m[2]].map((s) => s.trim().replace(/[?.!,]+$/, ""));
  return c.every((s) => s && s.split(" ").length <= 4) ? c.map((s) => s[0].toUpperCase() + s.slice(1)) : [];
}
