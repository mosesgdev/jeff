// A Hermes session's stored messages as turns with their steps, for the iPhone (`GET …/messages?steps=1`): each of
// Alex's messages, then everything Jeff did until the next one as one answer whose `items` have the shape of T3's items
// (agent/types.ts), so the phone folds both kinds of session the same way (ios/Jeff/Core/TurnSum.swift). The web app
// reads the gateway itself (web/src/lib/hermes.ts toMsgs, same rules).
import { argsContext, detail } from "../../web/src/lib/toolText.ts";
import { sentParts } from "../../web/src/lib/appNote.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { stripNote } from "../hermes/note.ts";
import { clarifyAnswer, type Turn } from "../hermes/turns.ts";

export type TurnItem =
  | { id: string; kind: "assistant" | "thinking"; text: string; at?: number }
  | { id: string; kind: "tool"; name: string; title?: string; input?: string; output?: string; status: "done" };
/** Alex's lines as in server/hermes/turns.ts ("joined", "answer"); an answer carries its steps. */
export type StepTurn = { role: Exclude<Turn["role"], "assistant">; text: string; at?: number } | { role: "assistant"; text: string; at?: number; items: TurnItem[]; took?: number };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");
/** What a step's open row shows on a phone; the whole output stays on the Mac. */
const cap = (t: string | undefined) => (t && t.length > 1200 ? t.slice(0, 1200) + "\n…" : t);

export function stepTurns(list: any[]): StepTurn[] {
  const out: StepTurn[] = [];
  let cur: Extract<StepTurn, { role: "assistant" }> | null = null;
  const calls = new Map<string, Extract<TurnItem, { kind: "tool" }>>();
  let userAt = 0;
  let n = 0;
  for (const m of ownRows(list)) {
    // Timeline rows (model switches, delegations) are not turns; a skill invocation is (shown as typed).
    if (m.display_kind && m.display_kind !== "skill_invocation") continue;
    const at = Math.round((Number(m.timestamp) || 0) * 1000);
    const when = at ? { at } : {};
    if (m.role === "user") {
      const parts = sentParts(textOf(m.content)).map((p) => p.trim()).filter(Boolean);
      parts.forEach((text, i) => out.push({ role: i ? "joined" : "user", text, ...when }));
      if (parts.length) (cur = null), (userAt = at);
      continue;
    }
    if (m.role === "tool") {
      const call = calls.get(m.tool_call_id);
      const said = cap(detail(textOf(m.content)));
      if (call && said) call.output = said;
      // His answer to a question stands where he gave it; what Jeff does after it is a run of its own.
      const answer = (m.tool_name ?? m.name) === "clarify" ? clarifyAnswer(m.content) : "";
      if (answer) out.push({ role: "answer", text: answer, ...when }), (cur = null), (userAt = at);
      continue;
    }
    if (m.role !== "assistant") continue;
    const text = stripNote(textOf(m.content)).trim();
    const asked: any[] = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const think = [m.reasoning, m.reasoning_content].find((x): x is string => typeof x === "string")?.trim() ?? "";
    if (!text && !think && !asked.length) continue;
    if (!cur) out.push((cur = { role: "assistant", text: "", ...when, items: [] }));
    if (think) cur.items.push({ id: `s${n++}`, kind: "thinking", text: cap(think)! });
    if (text) {
      cur.items.push({ id: `s${n++}`, kind: "assistant", text, ...when });
      cur.text = cur.text ? `${cur.text}\n\n${text}` : text;
    }
    if (userAt && at > userAt) cur.took = (at - userAt) / 1000;
    for (const c of asked) {
      const name = c.function?.name ?? c.name;
      const args = c.function?.arguments ?? c.arguments;
      const title = argsContext(args);
      const input = cap(detail(args));
      if (!name) continue;
      const item = { id: String(c.id ?? `s${n++}`), kind: "tool" as const, name, ...(title ? { title } : {}), ...(input ? { input } : {}), status: "done" as const };
      cur.items.push(item);
      calls.set(item.id, item);
    }
  }
  return out;
}
