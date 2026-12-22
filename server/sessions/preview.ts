// A session's preview is one line for lists and cards: no directive syntax (an artifact by its title, any other
// ::name{…} gone, web/src/lib/answer.ts), no MEDIA paths, no code fences or Markdown marks. Cut directives even
// when the line was truncated inside one.
import { dropDirectives } from "../../web/src/lib/answer.ts";

export function cleanLine(t: string, n = 200): string {
  return dropDirectives(t)
    .replace(/\[Angehängte (?:Audio)?[Dd]atei: [^\]\n]*\]/g, " ")
    .replace(/MEDIA:\s*\S+/g, " ")
    .replace(/```\w*/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
}
