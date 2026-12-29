// What a call is about, from Alex's own words (Alex, 29 Dec; PRODUCT.md "Bereich automatisch"): a call often opens with
// "Kannst du mich hören", so it is sorted only once there is something to judge by (server/sessions/index.ts callSaid).
// Pure functions: which words count, when there are enough, and the text the model gets.
import { cut, spokenText } from "./triage.ts";

/** Words with content before the running call is sorted: two to three spoken sentences. */
export const CALL_WORDS = 25;
/** Never on the first message alone: the call may only be starting. */
export const CALL_MESSAGES = 2;
/** At the end of the call this is enough to try; fewer is a hearing check, nothing is set and nothing asked. */
export const CALL_LEAST = 3;

const plain = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/** Greetings and hearing checks as a whole ("kannst du mich jetzt besser hören", "bist du noch da", "can you hear me"). */
const OPENERS = [
  /\b(kannst|konntest|konnen|konnt|kann) (du|sie|ihr|man) (mich|uns) (\w+ ){0,3}?(horen|verstehen)\b/g,
  /\b(horst|verstehst|hort|versteht) (du|ihr) mich\b/g,
  /\b(bist|seid) (du|ihr) (\w+ )?(da|dran|bereit|wach)\b/g,
  /\b(funktioniert|geht|klappt) (das|es|der ton|das mikro|das mikrofon)( jetzt| schon| wieder)?\b/g,
  /\bwie gehts?( es)?( dir| ihnen)?( heute)?\b/g,
  /\bguten? (morgen|tag|abend|nacht)\b/g,
  /\bgruss? (dich|gott)\b/g,
  /\bauf wieder(horen|sehen)\b/g,
  /\b(can|do) you (hear|understand) me\b/g,
  /\bare you (still )?there\b/g,
  /\bhow are you( doing)?( today)?\b/g,
  /\bgood (morning|afternoon|evening|night)\b/g,
];
/** Words that carry no topic on their own. */
const FILLER = new Set(
  "hallo hi hey hei servus moin salut hello jeff alex ja jo jep nein ne nee ok okay oki gut genau perfekt super passt alles klar cool top danke dankeschon bitte also ah ahm oh ohm hm mhm hmm mm um uh so na ach tja halt eben mal kurz jetzt nun wieder besser test teste testen eins zwei drei one two three yes no yeah thanks thank please well now ciao tschuss bye bis dann spater ich du er sie es wir mich dich mir dir i you me it".split(" "),
);

/** How many words of a spoken message say something: without the greeting, the hearing check and fillers. */
export function contentWords(text: string): number {
  let t = plain(spokenText(text));
  for (const r of OPENERS) t = t.replace(r, " ");
  return t.split(" ").filter((w) => w.length > 1 && !FILLER.has(w)).length;
}

const words = (said: string[]) => said.reduce((n, t) => n + contentWords(t), 0);
/** Enough said to sort the running call. */
export const enough = (said: string[]) => said.length >= CALL_MESSAGES && words(said) >= CALL_WORDS;
/** Something was said at all: worth one try when the call ends. */
export const something = (said: string[]) => words(said) >= CALL_LEAST;

/** What the model gets: what Alex said, one line per message, without those that say nothing. */
export const callText = (said: string[], max = 900) => cut(said.filter((t) => contentWords(t) > 0).map(spokenText).join(" / "), max);
