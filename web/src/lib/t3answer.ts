// How Jeff answers a T3 question card. T3 (since 0.0.45) keys answers by the question's own id ("0", "1", …),
// not by its text; an agent older than that sends no id, so the text stays the fallback.

/** The key T3 wants for a question's answer: its id, or its text when the agent sends none. */
export const answerKey = (p: { id?: string; question: string } | undefined, fallback = "") => p?.id ?? p?.question ?? fallback;

/** A whole card's answers, one per question, keyed for T3. Null while any question still has no answer. */
export function answersFor(prompts: { id?: string; question: string }[], answerOf: (i: number) => string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (let i = 0; i < prompts.length; i++) {
    const a = answerOf(i).trim();
    if (!a) return null;
    out[answerKey(prompts[i])] = a;
  }
  return out;
}

/** T3's refusals in Jeff's words. */
export const t3ErrorText = (m: string) => (/answer each question/i.test(m) ? "Bitte jede Frage beantworten" : m);
