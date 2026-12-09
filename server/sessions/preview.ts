// A session's preview is one line for lists and cards: no app directives (::view, ::browser), no MEDIA
// paths, no code fences or Markdown marks. Cut directives even when the line was truncated inside one.
export function cleanLine(t: string, n = 200): string {
  return t
    .replace(/::(view|browser)\{[^}]*(\}|$)/g, " ")
    .replace(/\[Angehängte (?:Audio)?[Dd]atei: [^\]\n]*\]/g, " ")
    .replace(/MEDIA:\s*\S+/g, " ")
    .replace(/```\w*/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
}
