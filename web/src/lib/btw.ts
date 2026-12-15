// A side question (/btw) whose session could not be branched (Hermes copies only an idle session): its first
// message carries the history so far, then the question after BTW_ASK. Shared by the server (which writes it,
// server/sessions/hermes.ts) and the page (which shows only the question).
export const BTW_MARK = "[Nebenfrage aus der Session";
export const BTW_ASK = "--- Frage ---";

/** What the page shows of such a first message: the question alone. */
export const btwQuestion = (text: string) => (text.startsWith(BTW_MARK) && text.includes(BTW_ASK) ? text.slice(text.lastIndexOf(BTW_ASK) + BTW_ASK.length).trim() : text);

/** A side question's title: the question itself, cut at a word (as T3 side chats are named). */
export const sideTitle = (q: string) => {
  const t = q.replace(/\s+/g, " ").trim();
  return t.length > 70 ? t.slice(0, 70).replace(/\s\S*$/, "") + " …" : t;
};
