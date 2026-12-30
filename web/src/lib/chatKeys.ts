// What a message in the transcript is called. Not its number: only the last 80 are shown, and Hermes sums up old turns, so
// after the history is read again the same message has another number, and with it React wrote another message's text into
// the paragraph Alex was reading. Alex's messages and notes are named after their words, Jeff's after what stands before.
import type { ChatMsg } from "./hermes.ts";

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export function chatKeys(msgs: readonly Pick<ChatMsg, "role" | "text" | "cmd">[]): string[] {
  const seen = new Map<string, number>();
  let before = "0";
  return msgs.map((m) => {
    const name = m.role === "assistant" ? `a-${before}` : `${m.role[0]}-${hash(m.cmd ?? m.text)}`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    const key = n > 1 ? `${name}-${n}` : name;
    if (m.role !== "assistant") before = key;
    return key;
  });
}
