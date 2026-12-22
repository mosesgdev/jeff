// Voice from a session (Alex, 21 Dec): a GPT-Live call Alex starts while a session is open knows that session
// at once. Each call stays its own session; it only gets a compact picture of where it was started: title,
// Bereich, project, the last turns (shortened, size-capped) and what the session waits for. The server builds it
// (server/voice/index.ts) for the voice model's instructions; the page hands the same block to Jeff's Hermes
// session as the first message's attached context (hidden in the transcript, like Hermes' own @-refs).
// Pure, so the page and the server share it and the tests run without either.

export type OriginTurn = { role: "user" | "assistant"; text: string };
export type OriginInfo = {
  id: string;
  title: string;
  /** The Bereich's name (null: Jeff's own page). */
  area: string | null;
  /** The project's name inside that Bereich. */
  project: string | null;
  /** "Hermes" or "T3 Code". */
  harness: string;
  state: string;
  /** What the session waits for, if it waits: its question (with choices) or an approval. */
  waiting?: { kind: "question" | "approval"; text: string; options?: string[] } | null;
  /** T3: one status line (its PR and checks, or its branch). */
  note?: string | null;
  turns: OriginTurn[];
};

/** Marks the context block in a first message: the transcripts show only what stands before it (server
 *  userTurn, web/src/lib/hermes.ts userMsg). */
export const CONTEXT_MARK = "\n\n--- Attached Context ---\n";

export const ORIGIN_LIMITS = { turns: 14, user: 500, assistant: 900, total: 6000 };

const STATE: Record<string, string> = { running: "arbeitet gerade", waiting: "wartet auf Alex", replied: "hat geantwortet, wartet auf Alex' nächstes Wort", done: "erledigt", failed: "hängt fest (letzter Lauf fehlgeschlagen)", idle: "ruht" };

/** A turn without the app's hidden notes, attached context, quoted reports' boilerplate and markdown noise, in one
 *  paragraph, cut at `max` on a word. */
export function cleanTurn(text: string, max: number) {
  const t = text
    .split("\n\n[Jeff · App]\n")[0]
    .split(/\n+--- Attached Context ---/)[0]
    .replace(/```[\s\S]*?```/g, " [Code] ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " [Bild] ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
    .replace(/[*_`]{1,3}/g, "")
    .replace(/^::\w+\{.*\}\s*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= max) return t;
  return t.slice(0, max).replace(/\s+\S*$/, "") + " …";
}

/** The compact context of the session a call was started from, at most `limits.total` characters. Newest turns
 *  win: older ones drop first when the block would grow too long. */
export function originContext(o: OriginInfo, limits = ORIGIN_LIMITS): string {
  const head = [
    `Alex hat den Voice Mode aus dieser Session gestartet. „Hier“, „das“, „es“ und „die Session“ meinen sie, solange er nichts anderes sagt.`,
    `Session: „${cleanTurn(o.title, 160)}“ (${o.harness}, Id ${o.id})`,
    `Bereich: ${o.area ?? "Jeffs eigene Seite (kein Bereich)"}${o.project ? ` · Projekt: ${cleanTurn(o.project, 80)}` : ""}`,
    `Stand: ${STATE[o.state] ?? o.state}${o.note ? ` · ${cleanTurn(o.note, 160)}` : ""}`,
  ];
  if (o.waiting) {
    const opts = o.waiting.options?.length ? ` (Optionen: ${o.waiting.options.map((x) => cleanTurn(x, 60)).join(", ")})` : "";
    head.push(`Offen: ${o.waiting.kind === "approval" ? "Freigabe" : "Frage"} an Alex: ${cleanTurn(o.waiting.text, 400)}${opts}`);
  }
  const who = (r: OriginTurn["role"]) => (r === "user" ? "Alex" : o.harness === "T3 Code" ? "Agent" : "Jeff");
  const lines = o.turns
    .filter((t) => t.text?.trim())
    .slice(-limits.turns)
    .map((t) => `${who(t.role)}: ${cleanTurn(t.text, t.role === "user" ? limits.user : limits.assistant)}`)
    .filter((l) => !/^\w+: $/.test(l));
  const title = "Letzte Nachrichten (älteste zuerst, gekürzt):";
  const size = (ls: string[]) => [...head, title, ...ls].join("\n").length;
  while (lines.length && size(lines) > limits.total) lines.shift();
  const out = [...head, ...(lines.length ? [title, ...lines] : ["Noch keine Nachrichten in der Session."])].join("\n");
  return out.length > limits.total ? out.slice(0, limits.total - 2).replace(/\s+\S*$/, "") + " …" : out;
}

/** The first message of a call's Hermes session: what Alex said, then the origin's context (hidden when shown). */
export const withOrigin = (spoken: string, context: string | null | undefined) => (context ? `${spoken}${CONTEXT_MARK}${context}` : spoken);
