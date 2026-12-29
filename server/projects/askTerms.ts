// A spoken question as search terms for jeff_project_ask (server/projects/ask.ts). Pure.
// "Wie ist der Stand", "Was ist seit gestern live?" carry no topic: only status words (`weak`), then the newest answers
// count. Everything else is searched for its topic words, with numbers (PR #2107, IM-1833) weighing most.
import { fold } from "../../agent/search.ts";

/** `forms`: word forms joined by "|", as the T3 agent takes them; `word`: as it was asked, for the answer. */
export type Term = { word: string; forms: string; weight: number; weak?: boolean };
export type Asked = { terms: Term[]; /** no topic word: the newest answers count */ status: boolean; since: number | null };

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean).map(fold));
const STOP = words(`
  der die das den dem des ein eine einen einem einer eines kein keine keinen keiner und oder aber auch als wie was wer wen wem wo wann warum wieso weshalb
  welche welcher welches welchen welchem wieviel wieviele viel viele ist sind war waren wird werden wurde wurden worden sein bin bist hat haben hatte hatten habe hast
  kannst könntest weiss weiß weisst weißt wissen schau schauen nachschauen such suche herausfinden erfahren möchtest kann können könnte konnte muss müssen soll sollen sollte sollten will wollen wollte darf dürfen mag möchte gibt gab geben es er sie wir ihr ich du man
  mir mich dir dich uns euch ihnen ihm ihn sich mein meine dein deine unser unsere ihre ihren seine seinen dieser diese dieses diesen diesem jener
  in im an am auf aus bei beim bis durch für gegen mit nach ohne seit um unter über von vom vor zu zum zur zwischen während wegen dass ob wenn weil denn dann
  da dort hier hin her nicht nichts nur noch schon mal denn doch ja nein so sehr mehr weniger etwa ungefähr eigentlich gerade jetzt immer wieder alle alles allen
  etwas jemand bitte sag sagen frag frage fragen erzähl zeig nenn mach machen macht gemacht gehen geht ging läuft laufen steht stehen liegt welch dazu davon
  dabei darüber dafür damit darin daran projekt projekts projekte bereich session sessions koordinator thema sache ding dinge genau kurz bescheid
  heute gestern vorgestern morgen woche wochen tag tage tagen monat monate stunde stunden nacht montag dienstag mittwoch donnerstag freitag samstag sonntag
  letzte letzten letzter letztes vergangene vergangenen uhr alex jeff pr prs pull request ticket nummer the a an of is are what how when which to for on and or
`);

/** Status words with their siblings: they rank, they never count as the topic. */
const STATUS: string[][] = [
  ["prod", "produktion", "production", "produktiv"],
  ["live", "deployt", "deployed", "deploy", "deployment", "ausgerollt", "ausgeliefert", "released", "release", "veröffentlicht"],
  ["gemergt", "gemerged", "merge", "merged"],
  ["fertig", "erledigt", "abgeschlossen", "done"],
  ["offen", "blockiert", "fehlt", "ausstehend"],
  ["stand", "status", "fortschritt", "zwischenstand"],
  ["neu", "neues", "neue", "neueste", "neuesten", "neuigkeiten", "aktuell", "aktuelle", "aktuellen", "aktueller", "aktuelles", "zuletzt"],
  ["passiert", "geändert", "getan", "geschafft", "tut", "weiter"],
];
const STATUS_OF = new Map(STATUS.flatMap((g) => g.map((w) => [fold(w), g] as const)));
/** They say nothing even as a ranking word ("Stand", "neu", "passiert"). */
const EMPTY = new Set([...STATUS[5], ...STATUS[6], ...STATUS[7]].map(fold));

/** A light German stem: endings off while enough stays, so "Termine" finds "Termin" and "Terminen". */
export function stem(folded: string): string {
  const long = folded.match(/^(.{6,})(?:ungen|ung)$/);
  if (long) return long[1];
  const short = folded.match(/^(.{4,}?)(?:en|er|es|em|e|n|s)$/);
  return short ? short[1] : folded;
}

const DAY = 864e5;
const TZ = "Europe/Berlin";
/** Midnight in Berlin, `back` days before `now`. */
export function dayStart(now: number, back = 0): number {
  const ymd = new Date(now).toLocaleDateString("sv-SE", { timeZone: TZ });
  const noon = Date.parse(`${ymd}T12:00:00Z`) - back * DAY;
  const day = new Date(noon).toISOString().slice(0, 10);
  const hour = Number(new Date(noon).toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }));
  return Date.parse(`${day}T00:00:00Z`) - (hour - 12) * 3600_000;
}
const DAYS = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
const COUNT: Record<string, number> = { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, zehn: 10 };

/** From when on the question asks ("seit gestern", "diese Woche", "in den letzten 3 Tagen", "seit 24.12."), else null. */
export function sinceOf(q: string, now: number): number | null {
  const t = q.toLowerCase();
  const n = t.match(/(?:letzten?|vergangenen?|seit)\s+(\d{1,3}|zwei|drei|vier|fünf|sechs|sieben|zehn)\s+(stunden?|tage?n?|wochen?)/);
  if (n) {
    const k = COUNT[n[1]] ?? Number(n[1]);
    return n[2].startsWith("stunde") ? now - k * 3600_000 : dayStart(now, k * (n[2].startsWith("woche") ? 7 : 1));
  }
  const d = t.match(/\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})\b)?/);
  if (d) {
    const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: TZ });
    const at = (y: number) => Date.parse(`${y}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}T12:00:00Z`);
    let y = d[3] ? Number(d[3].length === 2 ? `20${d[3]}` : d[3]) : Number(today.slice(0, 4));
    if (!d[3] && at(y) > now + DAY) y--;
    if (Number.isFinite(at(y))) return dayStart(at(y));
  }
  if (/\bvorgestern\b/.test(t)) return dayStart(now, 2);
  if (/\bgestern\b|letzte nacht/.test(t)) return dayStart(now, 1);
  if (/\bheute\b/.test(t)) return dayStart(now);
  const today = new Date(dayStart(now) + DAY / 2).getUTCDay();
  if (/(letzte|vergangene)[rn]?\s+woche/.test(t)) return dayStart(now, ((today + 6) % 7) + 7);
  if (/diese[rn]?\s+woche/.test(t)) return dayStart(now, (today + 6) % 7);
  const w = DAYS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(t));
  if (w >= 0) return dayStart(now, (today - w + 7) % 7 || 7);
  return null;
}

/** `ignore`: words that name the project itself: in its own sessions they say nothing. */
export function askedFor(question: string, now = Date.now(), ignore: string[] = []): Asked {
  const own = words(ignore.join(" ").replace(/[^\p{L}\p{N}]+/gu, " "));
  const text = question.normalize("NFC").replace(/\b\d{1,2}\.\s?\d{1,2}\.(?:\s?\d{2,4}\b)?/g, " ").replace(/(?:letzten?|vergangenen?|seit)\s+\d{1,3}\s+(?:stunden?|tage?n?|wochen?)/gi, " ");
  const terms: Term[] = [];
  const had = new Set<string>();
  const add = (t: Term) => void (had.has(t.forms) || terms.length >= 12 || (had.add(t.forms), terms.push(t)));
  for (const m of text.matchAll(/(#?)([\p{L}\p{N}]+)/gu)) {
    const w = fold(m[2]);
    if (/^\d+$/.test(w)) {
      if (m[1] || w.length >= 3) add({ word: `${m[1]}${m[2]}`, forms: w, weight: 3 });
      continue;
    }
    if (w.length < 2 || STOP.has(w) || own.has(w)) continue;
    const group = STATUS_OF.get(w);
    if (group) {
      if (!EMPTY.has(w)) add({ word: m[2], forms: [...new Set(group.map(fold))].join("|"), weight: 0.5, weak: true });
      continue;
    }
    add({ word: m[2], forms: stem(w), weight: 1 });
  }
  return { terms, status: !terms.some((t) => !t.weak), since: sinceOf(question, now) };
}
