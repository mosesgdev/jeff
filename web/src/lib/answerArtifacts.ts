// The artifacts in a session's answers, with the chat's own recognition (answer.ts splitAnswer: ::artifact lines and
// lines that are only a claude.ai artifact link). Pure: the server (server/projects/artifacts.ts) and the T3 agent
// (scripts/t3-agent.ts, GET /sessions/artifacts, which searches every answer of a thread in full) share it.
import { splitAnswer, UNTITLED } from "./answer.ts";

export type Found = { id: string; url: string; title: string; kind: string; updated: string; /** order within its session: the later, the newer */ n: number };

/** The artifacts in a session's answers, each once: its first link stands, a later ::artifact may give it its title,
 *  kind and time; `n` is where it last came up. */
export function artifactsIn(answers: string[]): Found[] {
  const by = new Map<string, Found>();
  let n = 0;
  for (const text of answers)
    for (const b of splitAnswer(text)) {
      if (b.k !== "artifact") continue;
      n++;
      const had = by.get(b.a.id);
      if (!had) by.set(b.a.id, { id: b.a.id, url: b.a.url, title: b.a.title, kind: b.a.kind, updated: b.a.updated, n });
      else {
        if (had.title === UNTITLED && b.a.title !== UNTITLED) had.title = b.a.title;
        had.kind ||= b.a.kind;
        if (b.a.updated && b.a.updated > had.updated) had.updated = b.a.updated;
        had.n = n;
      }
    }
  return [...by.values()];
}

/** A thread's artifacts from its transcript items: every answer of the agent, in full. */
export function artifactsOfItems(items: { kind: string; text?: string }[]): Found[] {
  return artifactsIn(items.filter((x) => x.kind === "assistant" && !!x.text?.trim()).map((x) => x.text!));
}
