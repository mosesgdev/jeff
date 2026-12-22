/** What the Jeff app sends into a parent session on its own (server/sessions/index.ts reportText and noteToParent,
 *  server/projects/coordinator.ts launch): a child's report, a child's note, a queued start that failed. In the chat
 *  they show as one short line with the session's name and a click there, not as the raw block (Alex, 22 Dec). */
export type Report = { kind: "report" | "note" | "queue"; title: string; id: string | null; what: string };

const HEAD = /^\[(Rückmeldung aus Unter-Session|Hinweis aus Unter-Session|Hinweis aus der Warteschlange)\]\s*(?:(?:T3|Hermes)\s+)?„([^“]*)“\s*:?\s*([^\n]*)/;

export function parseReport(text: string): Report | null {
  const m = HEAD.exec(text.trimStart());
  if (!m) return null;
  const kind = m[1].startsWith("Rückmeldung") ? "report" : m[1].endsWith("Warteschlange") ? "queue" : "note";
  const id = /Session-Id: (\S+?)\.(?:\s|$)/.exec(text)?.[1] ?? null;
  const rest = m[3].trim().replace(/\.$/, "");
  const what = kind === "queue" ? "konnte nicht starten" : kind === "note" ? rest : rest || "hat sich gemeldet";
  return { kind, title: m[2], id, what };
}
