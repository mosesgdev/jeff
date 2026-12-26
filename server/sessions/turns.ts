// A Hermes session's stored messages as turns with their steps, for the iPhone (`GET …/messages?steps=1`): each of
// Alex's messages, then everything Jeff did until the next one as one answer whose `items` have the shape of T3's items
// (agent/types.ts), so the phone folds both kinds of session the same way (ios/Jeff/Core/TurnSum.swift). The web app
// reads the gateway itself (web/src/lib/hermes.ts toMsgs, same rules).
import { argsContext, detail } from "../../web/src/lib/toolText.ts";
import { stripNote } from "../hermes/note.ts";

export type TurnItem =
  | { id: string; kind: "assistant" | "thinking"; text: string; at?: number }
  | { id: string; kind: "tool"; name: string; title?: string; input?: string; output?: string; status: "done" };
export type Turn = { role: "user"; text: string } | { role: "assistant"; text: string; items: TurnItem[]; took?: number };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");
/** What a step's open row shows on a phone; the whole output stays on the Mac. */
const cap = (t: string | undefined) => (t && t.length > 1200 ? t.slice(0, 1200) + "\n…" : t);

export function stepTurns(list: any[]): Turn[] {
  const out: Turn[] = [];
  let cur: Extract<Turn, { role: "assistant" }> | null = null;
  let userAt = 0;
  let n = 0;
  for (const m of list ?? []) {
    // Timeline rows (model switches, delegations) are not turns; a skill invocation is (shown as typed).
    if (m.display_kind && m.display_kind !== "skill_invocation") continue;
    const text = stripNote(textOf(m.content)).trim();
    if (m.role === "user") {
      if (!text) continue;
      out.push({ role: "user", text });
      cur = null;
      userAt = Number(m.timestamp) || 0;
      continue;
    }
    if (m.role === "tool") {
      const call = cur?.items.find((x) => x.kind === "tool" && x.id === m.tool_call_id);
      const said = cap(detail(textOf(m.content)));
      if (call?.kind === "tool" && said) call.output = said;
      continue;
    }
    if (m.role !== "assistant") continue;
    const calls: any[] = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const think = [m.reasoning, m.reasoning_content].find((x): x is string => typeof x === "string")?.trim() ?? "";
    if (!text && !think && !calls.length) continue;
    if (!cur) out.push((cur = { role: "assistant", text: "", items: [] }));
    const at = Number(m.timestamp) || 0;
    if (think) cur.items.push({ id: `s${n++}`, kind: "thinking", text: cap(think)! });
    if (text) {
      cur.items.push({ id: `s${n++}`, kind: "assistant", text, ...(at ? { at: at * 1000 } : {}) });
      cur.text = cur.text ? `${cur.text}\n\n${text}` : text;
    }
    if (userAt && at > userAt) cur.took = at - userAt;
    for (const c of calls) {
      const name = c.function?.name ?? c.name;
      const args = c.function?.arguments ?? c.arguments;
      const title = argsContext(args);
      const input = cap(detail(args));
      if (name) cur.items.push({ id: String(c.id ?? `s${n++}`), kind: "tool", name, ...(title ? { title } : {}), ...(input ? { input } : {}), status: "done" });
    }
  }
  return out;
}
