// Choices an agent offers in plain text: a question, then lettered or numbered options at the end of its
// answer ("Womit soll ich weitermachen?" + "A) …", "B) …"). The session page and the Eingang card turn
// them into a choice card; picking one sends it back as the reply. Shared by server and web.

export type TextAsk = { question: string; options: { label: string; description?: string; reply?: string }[] };

const OPT = /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:\(?([A-Ha-h]|[1-9])[).:]|Option\s+([A-Ha-h1-9])[:.)])(?:\*\*)?\s+(.+?)\s*$/;

/** The question and its options, or null when the text does not end with one (at least 2, at most 8). */
export function choicesIn(text?: string | null): TextAsk | null {
  if (!text) return null;
  const lines = text
    .replace(/```[\w-]*\n?/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const opts: string[] = [];
  let i = lines.length - 1;
  for (; i >= 0; i--) {
    const l = lines[i];
    if (!l.trim()) {
      if (opts.length) continue;
      break;
    }
    const m = OPT.exec(l);
    if (!m) break;
    opts.unshift(`${(m[1] ?? m[2]).toUpperCase()}) ${m[3]}`);
  }
  if (opts.length < 2 || opts.length > 8) return null;
  // The question: the nearest line above the options that asks something.
  let question = "";
  for (let j = i; j >= 0 && j >= i - 3; j--) {
    const l = lines[j]?.trim();
    if (!l) continue;
    if (/\?\s*\**\s*$/.test(l)) question = l.replace(/[*_#>`]+/g, "").trim();
    break;
  }
  if (!question) return null;
  return {
    question,
    options: opts.map((o) => {
      const reply = o.replace(/\*\*/g, "").trim();
      const t = reply.replace(/^[A-Z1-9]\)\s+/, "");
      // "Label: what it means" or "Label – what it means" splits into a short label and its detail.
      const m = /^(.{3,60}?)(?::|\s[–—-])\s+(.{8,})$/.exec(t);
      return m ? { label: m[1].trim(), description: m[2].trim(), reply } : { label: t, reply };
    }),
  };
}

/** The text without its trailing options (the choice card shows them), ending at the question. */
export function withoutChoices(text: string, ask: TextAsk): string {
  const i = text.lastIndexOf(ask.question.replace(/[*_#>`]+/g, "").slice(0, 20));
  if (i < 0) return text;
  const end = text.indexOf("\n", i);
  return end < 0 ? text : text.slice(0, end).trimEnd();
}
