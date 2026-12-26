// What a tool step's row shows: its arguments or result, and one line of what it works on. Pure text, also used by
// the server for the iPhone (server/sessions/turns.ts).
const DETAIL_MAX = 8000;
/** A tool's arguments or result for its open row: JSON indented by two, other text as it is, both capped.
 *  Empty ({} / "" / null) gives undefined, so the row offers nothing to open. */
export function detail(v: unknown): string | undefined {
  let x = v;
  if (typeof x === "string") {
    const t = x.trim();
    if (!t) return undefined;
    if (/^[[{]/.test(t)) {
      try {
        x = JSON.parse(t);
      } catch {
        return t.length > DETAIL_MAX ? t.slice(0, DETAIL_MAX) + "\n…" : t;
      }
    } else return t.length > DETAIL_MAX ? t.slice(0, DETAIL_MAX) + "\n…" : t;
  }
  if (x == null || (typeof x === "object" && !Array.isArray(x) && !Object.keys(x as object).length)) return undefined;
  const out = typeof x === "object" ? JSON.stringify(x, null, 2) : String(x);
  return out.length > DETAIL_MAX ? out.slice(0, DETAIL_MAX) + "\n…" : out;
}

/** One line of what a tool call works on (command, path, query …). */
export function argsContext(args: unknown): string | undefined {
  let a: any = args;
  if (typeof a === "string") {
    try {
      a = JSON.parse(a);
    } catch {
      return a.slice(0, 160);
    }
  }
  if (!a || typeof a !== "object") return undefined;
  for (const k of ["command", "path", "query", "queries", "url", "urls", "pattern", "code", "name", "names", "goal", "question", "method", "action"]) {
    const v = a[k];
    if (v == null || v === "") continue;
    const s = Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ") : typeof v === "string" ? v : JSON.stringify(v);
    return s.replace(/\s+/g, " ").slice(0, 160);
  }
  return undefined;
}
