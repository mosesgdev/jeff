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
