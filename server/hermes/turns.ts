// A Hermes session's turns as the phone reads them (GET /api/sessions/:id/messages), from the raw stored messages (the
// gateway's session.resume and the REST history have the same shape). Everything Alex wrote is in them: messages Hermes
// joined into one turn stand one by one again, and his answer to a question (kept only as the clarify tool's result)
// stands where he gave it. `at`: when it was stored (ms).
import { sentParts } from "../../web/src/lib/appNote.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { stripNote } from "./note.ts";

export type Turn = { /** "joined": a further message of the same stored turn; "answer": to a question. Both are Alex's; only "user"
 *  counts as a turn (a slash command's note finds its place by that number). */
role: "user" | "joined" | "assistant" | "answer"; text: string; at?: number };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");
const atOf = (m: any) => (Number(m.timestamp) > 0 ? { at: Math.round(Number(m.timestamp) * 1000) } : {});

/** What Alex answered to a clarify question, from the tool's stored result; "" when he did not. */
export function clarifyAnswer(content: unknown): string {
  try {
    const list = JSON.parse(textOf(content))?.responses;
    if (!Array.isArray(list)) return "";
    return list
      .map((r: any) => (Array.isArray(r?.user_response) ? r.user_response.join(", ") : typeof r?.user_response === "string" && (!r.status || r.status === "answered") ? r.user_response : "").trim())
      .filter(Boolean)
      .join("\n");
  } catch {
    return "";
  }
}

/** Jeff's consecutive texts are one turn. */
export function turnsOf(raw: any[]): Turn[] {
  const out: Turn[] = [];
  for (const m of ownRows(raw)) {
    if (m.display_kind && m.display_kind !== "skill_invocation") continue;
    if (m.role === "tool") {
      const t = (m.tool_name ?? m.name) === "clarify" ? clarifyAnswer(m.content) : "";
      if (t) out.push({ role: "answer", text: t, ...atOf(m) });
      continue;
    }
    if (m.role === "user") {
      const parts = sentParts(textOf(m.content)).map((p) => p.trim()).filter(Boolean);
      parts.forEach((text, i) => out.push({ role: i ? "joined" : "user", text, ...atOf(m) }));
      continue;
    }
    if (m.role !== "assistant") continue;
    const t = stripNote(textOf(m.content)).trim();
    if (!t) continue;
    const last = out[out.length - 1];
    if (last?.role === "assistant") last.text += "\n\n" + t;
    else out.push({ role: "assistant", text: t, ...atOf(m) });
  }
  return out;
}
