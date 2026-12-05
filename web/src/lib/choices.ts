// Choices an agent offers in plain text: a question, then lettered or numbered options at the end of its
// answer ("Womit soll ich weitermachen?" + "A) …", "B) …"). The session page and the Eingang card turn
// them into a choice card; picking one sends it back as the reply. Shared by server and web.

export type TextOption = { label: string; description?: string; reply?: string };
/** One question with its options; `groups` when the answer asks for several decisions at once (each its own
 *  set of options, picked separately and sent back together). `options` then holds all of them. */
export type TextAsk = { question: string; options: TextOption[]; groups?: TextOption[][] };

const OPT = /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:\(?([A-Ha-h]|[1-9])[).:]|Option\s+([A-Ha-h1-9])[:.)])(?:\*\*)?\s+(.+?)\s*$/;

const CHOICE_WORD = /entscheid|wähl|option|variante|möglichkeit|welche[nrs]?\b|weg(e)?\b|decid|choose|choice/i;

function option(o: string): TextOption {
  const reply = o.replace(/\*\*/g, "").trim();
  const t = reply.replace(/^[A-Z1-9]\)\s+/, "");
  // "Label: what it means" or "Label – what it means" splits into a short label and its detail.
  const m = /^(.{3,60}?)(?::|\s[–—-])\s+(.{8,})$/.exec(t);
  return m ? { label: m[1].trim(), description: m[2].trim(), reply } : { label: t, reply };
}

/** The question and its options, or null when the text does not end with one (2 to 8 options per group,
 *  at most 3 groups). Options may sit in code fences; groups are split by a blank line, a fence, or a switch
 *  between letters and numbers. The question is the line above them that asks ("?") or introduces (":"). */
export function choicesIn(text?: string | null): TextAsk | null {
  if (!text) return null;
  const lines = text
    .split("\n")
    .map((l) => (/^\s*```/.test(l) ? "" : l.replace(/\s+$/, "")));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const groups: { kind: string; opts: string[] }[] = [];
  let cur: { kind: string; opts: string[] } | null = null;
  let i = lines.length - 1;
  for (; i >= 0; i--) {
    const l = lines[i];
    if (!l.trim()) {
      if (groups.length) {
        cur = null;
        continue;
      }
      break;
    }
    const m = OPT.exec(l);
    if (!m) break;
    const key = (m[1] ?? m[2]).toUpperCase();
    const kind = /\d/.test(key) ? "n" : "a";
    if (!cur || cur.kind !== kind) groups.unshift((cur = { kind, opts: [] }));
    cur.opts.unshift(`${key}) ${m[3]}`);
  }
  if (!groups.length || groups.length > 3 || groups.some((g) => g.opts.length < 2 || g.opts.length > 8)) return null;
  // The question: the nearest line above the options that asks something or introduces them.
  let question = "";
  for (let j = i; j >= 0 && j >= i - 3; j--) {
    const l = lines[j]?.trim();
    if (!l) continue;
    // A line ending in ":" only counts when it names a choice (so a plain list of steps stays text).
    if (/\?\s*\**\s*$/.test(l) || (/:\s*\**\s*$/.test(l) && CHOICE_WORD.test(l))) question = l.replace(/[*_#>`]+/g, "").trim();
    break;
  }
  if (!question) return null;
  const sets = groups.map((g) => g.opts.map(option));
  return { question, options: sets.flat(), ...(sets.length > 1 ? { groups: sets } : {}) };
}

/** The text without its trailing options (the choice card shows them), ending at the question. */
export function withoutChoices(text: string, ask: TextAsk): string {
  const i = text.lastIndexOf(ask.question.replace(/[*_#>`]+/g, "").slice(0, 20));
  if (i < 0) return text;
  const end = text.indexOf("\n", i);
  return end < 0 ? text : text.slice(0, end).trimEnd();
}
