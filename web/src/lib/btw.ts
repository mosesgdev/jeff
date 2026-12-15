// A side question (/btw): its first turn always carries a fixed frame, BTW_MARK first, then the question after
// BTW_ASK (and, when the session could not be branched because it was mid-turn, the history in between). The
// frame tells the agent it is not the main session; the mark is also where the side question's own chat
// starts: everything before it is history copied from the parent and is never shown. Shared by the server
// (which writes the frame, server/sessions/hermes.ts and t3.ts), the page and the iPhone (Views/Btw.swift).
export const BTW_MARK = "[Nebenfrage aus der Session";
export const BTW_ASK = "--- Frage ---";
const NOTE = "\n\n[Jeff · App]\n";

/** The first turn of a side question. `history`: the parent's history as text (only when it could not be copied). */
export function btwFrame(title: string, question: string, history?: string) {
  return [
    `${BTW_MARK} „${title}“, Jeff-App] Das ist eine Nebenfrage (/btw) zur Session „${title}“. Beantworte nur diese Frage, kurz; du bist nicht die Hauptsession und schreibst nichts in sie.`,
    ...(history !== undefined ? ["Die Hauptsession arbeitet gerade weiter. Hier ist ihr Verlauf bis jetzt.", "--- Verlauf ---", history || "(noch kein Verlauf)"] : []),
    BTW_ASK,
    question,
  ].join("\n\n");
}

/** What is shown of a framed first turn: the question alone. */
export const btwQuestion = (text: string) => (text.startsWith(BTW_MARK) && text.includes(BTW_ASK) ? text.slice(text.lastIndexOf(BTW_ASK) + BTW_ASK.length).split(NOTE)[0].trim() : text);

/** The side question's own chat: from its first turn (the last framed user turn; for side questions from before
 *  the frame, the last user turn that is exactly the question) on, that turn shown as the question. null = the
 *  turn is not in `msgs` yet (still being written): then nothing of `msgs` belongs to the side question. */
export function forkSlice<M extends { role: string; text: string }>(msgs: M[], question?: string | null): M[] | null {
  const q = question?.trim();
  let i = -1;
  for (let k = msgs.length - 1; k >= 0 && i < 0; k--) if (msgs[k].role === "user" && msgs[k].text.startsWith(BTW_MARK)) i = k;
  for (let k = msgs.length - 1; k >= 0 && i < 0 && q; k--) if (msgs[k].role === "user" && msgs[k].text.split(NOTE)[0].trim() === q) i = k;
  if (i < 0) return null;
  return msgs.slice(i).map((m, k) => (k === 0 ? { ...m, text: btwQuestion(m.text.split(NOTE)[0]) } : m));
}

/** A side question's title: the question itself, cut at a word (as T3 side chats are named). */
export const sideTitle = (q: string) => {
  const t = q.replace(/\s+/g, " ").trim();
  return t.length > 70 ? t.slice(0, 70).replace(/\s\S*$/, "") + " …" : t;
};
