// What an Eingang card (and any summary of it) may show of a Hermes session: only the final, visible answer
// of a finished turn. Thoughts, tool calls, tool output and the lines Jeff says between steps never count,
// and a turn that is still working (its last message a tool call or a tool result) has no answer yet.
import { stripNote } from "../hermes/note.ts";

export type RawMsg = { role?: string; content?: unknown; tool_calls?: unknown; display_kind?: string | null };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");
const calls = (m: RawMsg) => Array.isArray(m.tool_calls) && m.tool_calls.length > 0;

export function finalTurn(list: RawMsg[]): { role: "user" | "assistant"; text: string } | null {
  const msgs = (list ?? []).filter((m) => !m.display_kind && (m.role === "user" || m.role === "assistant" || m.role === "tool"));
  let i = msgs.length - 1;
  // Trailing assistant messages with nothing to say (a thought only) are no step and no answer.
  while (i >= 0 && msgs[i].role === "assistant" && !calls(msgs[i]) && !stripNote(textOf(msgs[i].content)).trim()) i--;
  if (i < 0) return null;
  const last = msgs[i];
  if (last.role === "user") {
    const t = stripNote(textOf(last.content)).trim();
    return t ? { role: "user", text: t } : null;
  }
  if (last.role === "tool" || calls(last)) return null; // still working
  const out: string[] = [];
  for (; i >= 0 && msgs[i].role === "assistant" && !calls(msgs[i]); i--) {
    const t = stripNote(textOf(msgs[i].content)).trim();
    if (t) out.unshift(t);
  }
  return out.length ? { role: "assistant", text: out.join("\n\n") } : null;
}
