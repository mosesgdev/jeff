// Zusagen, the pure part: what a promise Alex made is, how its deadline is read from the meeting's free text
// ("bis 07.12.", "diese Woche", "Ende Dezember"), which ones come over from the meeting summaries, and which three
// matter most before a meeting. No I/O here, so the tests drive it directly.

import { stepOf, type StepKind } from "../../web/src/lib/heute.ts";

export type ZusageStatus = "offen" | "erledigt" | "verworfen";

/** One line of a Zusage's history. `by`: who changed it (Alex in the app, Jeff, the import from a meeting). */
export type ZusageLog = { at: number; by: "alex" | "jeff" | "import" | "meeting"; what: string };

/** Where a Zusage came from: one promise (index) in one meeting's summary. */
export type ZusageSource = { kind: "meeting"; meeting: string; title: string; at: number; index: number; series: string; category: string };

export type Zusage = {
  id: string;
  text: string;
  /** Who it was promised to (the meeting's other people; Jeff for a conversation with Jeff). */
  to: string[];
  area: string | null;
  source: ZusageSource;
  /** The deadline as said ("vor der Entscheidung, ca. 15.12. früh") and as read (end of that day, ms). */
  dueText: string | null;
  due: number | null;
  /** The deadline as first promised: a moved deadline keeps the original here. */
  firstDue: number | null;
  status: ZusageStatus;
  /** Alex's own time for it in minutes (deciding, testing, handing over; not the work a session does): 15, 45 or
   *  90. Jeff's estimate until Alex sets it (`effortBy`). */
  effort: Effort;
  effortBy: "jeff" | "alex";
  /** Sessions that work on it (their state is the Zusage's progress). */
  sessions: string[];
  log: ZusageLog[];
  createdAt: number;
  updatedAt: number;
};

export type Store = {
  list: Zusage[];
  /** Promises already looked at (`<meeting>#<words>`, not the index: a summary made again numbers anew): never
   *  imported twice, never back after "verworfen". */
  seen: string[];
  /** Meetings from this time on are imported (set on the first run: the last 14 days). */
  since: number | null;
  /** Pre-meeting notices already offered (`<meeting>@<start>`). */
  told: Record<string, number>;
  /** When Jeff last checked which open Zusagen are already done (ms), and what he found. */
  checked?: { at: number; done: number; open: number; error?: string } | null;
};

export const IMPORT_DAYS = 14;
export type Effort = 15 | 45 | 90;
export const EFFORTS: Effort[] = [15, 45, 90];

/** Jeff's first estimate of Alex's own time, from Alex's own step (web/src/lib/heute.ts stepOf): writing a message
 *  or deciding is quick, handing the building to Jeff and accepting it, testing or talking it through takes a while.
 *  The building itself is a session's time, not Alex's. Alex corrects it with one tap (then it is his). */
const EFFORT_OF: Record<StepKind, Effort> = { schreiben: 15, entscheiden: 15, delegieren: 45, testen: 45, besprechen: 45 };
export const estimate = (text: string): Effort => EFFORT_OF[stepOf({ text, to: [] }).kind];
const DAY = 86_400_000;

const endOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(23, 59, 0, 0);
  return d.getTime();
};
const MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const WEEKDAYS = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];

/** The deadline in a promise's free text, relative to the meeting it was made in. End of that day, or null. */
export function parseDue(bis: string | null | undefined, base: number): number | null {
  const s = String(bis ?? "").toLowerCase().trim();
  if (!s) return null;
  const b = new Date(base);
  const m = /(\d{1,2})\.\s?(\d{1,2})\.?(\d{2,4})?/.exec(s);
  if (m) {
    const day = +m[1], month = +m[2] - 1;
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : b.getFullYear();
    let t = endOfDay(new Date(year, month, day).getTime());
    // "bis 05.01." said in December is next year
    if (!m[3] && t < base - 60 * DAY) t = endOfDay(new Date(++year, month, day).getTime());
    return t;
  }
  if (/\bheute\b/.test(s)) return endOfDay(base);
  if (/übermorgen/.test(s)) return endOfDay(base + 2 * DAY);
  if (/\bmorgen\b/.test(s)) return endOfDay(base + DAY);
  const sunday = (t: number) => endOfDay(t + ((7 - new Date(t).getDay()) % 7) * DAY);
  if (/nächste[nr]? woche/.test(s)) return sunday(base + 7 * DAY);
  if (/(diese[rn]? woche|ende der woche|wochenende)/.test(s)) return sunday(base);
  if (/jahresende|ende des jahres/.test(s)) return endOfDay(new Date(b.getFullYear(), 11, 31).getTime());
  const mo = MONTHS.findIndex((x) => s.includes(x));
  if (mo >= 0) {
    let y = b.getFullYear();
    if (mo < b.getMonth() - 1) y++;
    const last = new Date(y, mo + 1, 0).getTime();
    return endOfDay(/anfang/.test(s) ? new Date(y, mo, 7).getTime() : /mitte/.test(s) ? new Date(y, mo, 15).getTime() : last);
  }
  const wd = WEEKDAYS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(s));
  if (wd >= 0) {
    const ahead = (wd - b.getDay() + 7) % 7 || 7;
    return endOfDay(base + ahead * DAY);
  }
  return null;
}

export const isOverdue = (z: Pick<Zusage, "status" | "due">, now = Date.now()) => z.status === "offen" && z.due !== null && z.due < now;

/** Most binding first: overdue (oldest first), then by deadline, then without one (newest first). */
export function byUrgency(a: Zusage, b: Zusage, now = Date.now()) {
  const oa = isOverdue(a, now), ob = isOverdue(b, now);
  if (oa !== ob) return oa ? -1 : 1;
  if (a.due !== null && b.due !== null) return a.due - b.due;
  if (a.due !== null) return -1;
  if (b.due !== null) return 1;
  return b.source.at - a.source.at;
}

/** A meeting's promises as the meetings module hands them over. */
export type SourceMeeting = {
  id: string;
  title: string;
  start: string;
  category: string;
  series: string;
  area: string | null;
  people: string[];
  zusagen: { index: number; wer: string; text: string; bis: string | null; mine: boolean }[];
  done: number[];
};

const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2));
/** The same promise in other words: a summary written again says it slightly differently (and numbers it anew). */
export function samePromise(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return false;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size) >= 0.7;
}

const said = /\(\s*(im call |im meeting |bereits )?erledigt\s*\)|\bim call erledigt\b/i;
export const zusageId = (meeting: string, index: number) => `z-${meeting.replace(/[^\w-]/g, "").slice(0, 60)}-${index}`;

/** Alex's promises from meetings since `store.since` that are not yet in the store. Ticked in the meeting or noted
 *  as done in the call: imported as erledigt (so they never come back as open). Returns the new store. */
export function importFrom(store: Store, meetings: SourceMeeting[], now = Date.now(), agent = "Jeff"): { store: Store; added: Zusage[] } {
  const since = store.since ?? now - IMPORT_DAYS * DAY;
  const seen = new Set(store.seen);
  const added: Zusage[] = [];
  for (const m of meetings) {
    const at = Date.parse(m.start);
    if (!Number.isFinite(at) || at < since || at > now) continue;
    // a promise is to someone else: what Alex noted for himself in a conversation with Jeff is not one (Alex, 22 Dec)
    if (!m.people.length) continue;
    for (const z of m.zusagen) {
      const key = `${m.id}#${[...words(z.text)].sort().join(" ").slice(0, 120)}`;
      if (!z.mine || seen.has(key)) continue;
      seen.add(key);
      // a summary made again numbers its promises anew: one already here from the same meeting is not new
      if ([...store.list, ...added].some((x) => x.source.meeting === m.id && samePromise(x.text, z.text))) continue;
      const due = parseDue(z.bis, at);
      const doneThere = m.done.includes(z.index) || said.test(z.text);
      const text = z.text.replace(said, "").replace(/\s{2,}/g, " ").trim();
      added.push({
        id: zusageId(m.id, z.index),
        text,
        to: m.people.length ? m.people : [agent],
        area: m.area,
        source: { kind: "meeting", meeting: m.id, title: m.title, at, index: z.index, series: m.series, category: m.category },
        dueText: z.bis,
        due,
        firstDue: due,
        status: doneThere ? "erledigt" : "offen",
        effort: estimate(text),
        effortBy: "jeff",
        sessions: [],
        log: [{ at: now, by: "import", what: `Aus „${m.title}“ übernommen${doneThere ? ", dort schon erledigt" : ""}` }],
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  return { store: { ...store, since, seen: [...seen], list: [...store.list, ...added] }, added };
}

/** A summary made again numbers its promises anew: each Zusage points at its promise's current number (by its
 *  words), so a tick here ticks the right one there. Returns how many moved. */
export function remapIndex(store: Store, meetings: Pick<SourceMeeting, "id" | "zusagen">[]): number {
  const byId = new Map(meetings.map((m) => [m.id, m]));
  let n = 0;
  for (const z of store.list) {
    const m = byId.get(z.source.meeting);
    if (!m) continue;
    const cur = m.zusagen.find((p) => p.index === z.source.index);
    if (cur && samePromise(cur.text, z.text)) continue;
    const hit = m.zusagen.find((p) => samePromise(p.text, z.text));
    if (hit && hit.index !== z.source.index) ((z.source.index = hit.index), n++);
  }
  return n;
}

/** A promise ticked (or opened again) in the meeting view follows here. Returns the ids that changed. */
export function followMeetings(store: Store, meetings: Pick<SourceMeeting, "id" | "done">[], now = Date.now()): string[] {
  const done = new Map(meetings.map((m) => [m.id, new Set(m.done)]));
  const changed: string[] = [];
  for (const z of store.list) {
    const d = done.get(z.source.meeting);
    if (!d) continue;
    const ticked = d.has(z.source.index);
    if (ticked && z.status === "offen") setStatus(z, "erledigt", "meeting", now), changed.push(z.id);
    else if (!ticked && z.status === "erledigt" && (z.log.at(-1)?.by === "meeting" || z.log.at(-1)?.by === "alex")) setStatus(z, "offen", "meeting", now), changed.push(z.id);
  }
  return changed;
}

const STATUS_WORD: Record<ZusageStatus, string> = { offen: "Wieder offen", erledigt: "Erledigt", verworfen: "Verworfen" };
export function setStatus(z: Zusage, status: ZusageStatus, by: ZusageLog["by"], now = Date.now()) {
  if (z.status === status) return;
  z.status = status;
  z.updatedAt = now;
  z.log.push({ at: now, by, what: STATUS_WORD[status] });
}

const day = (t: number) => new Date(t).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" });
export function setEffort(z: Zusage, effort: Effort, by: ZusageLog["by"], now = Date.now()) {
  if (z.effort === effort && z.effortBy === (by === "alex" ? "alex" : z.effortBy)) return;
  z.log.push({ at: now, by, what: `Aufwand ${z.effort ?? "?"} → ${effort} Min` });
  z.effort = effort;
  if (by === "alex") z.effortBy = "alex";
  z.updatedAt = now;
}

/** Records from before the estimate get one (no log line: nothing changed for Alex). Doubles that came in before
 *  the check in importFrom (same meeting, same promise in other words) are put aside, the first one stays. */
export function backfill(store: Store, now = Date.now()): boolean {
  let n = 0;
  // from before the rule above: notes from a conversation with Jeff were taken as promises "an Jeff"
  for (const z of store.list) {
    if (z.status !== "offen" || z.source.category !== "gespraech") continue;
    setStatus(z, "verworfen", "jeff", now);
    z.log[z.log.length - 1].what = "Verworfen: keine Zusage an jemand anderen (Gespräch mit Jeff)";
    n++;
  }
  // Jeff's estimate follows the current rule (Alex's own stay)
  for (const z of store.list) {
    if (z.effortBy === "alex" && EFFORTS.includes(z.effort)) continue;
    const e = estimate(z.text);
    if (z.effort !== e || z.effortBy !== "jeff") ((z.effort = e), (z.effortBy = "jeff"), n++);
  }
  for (const [i, z] of store.list.entries()) {
    if (z.status !== "offen") continue;
    const twin = store.list.slice(0, i).find((x) => x.status !== "verworfen" && x.source.meeting === z.source.meeting && samePromise(x.text, z.text));
    if (twin) (setStatus(z, "verworfen", "jeff", now), (z.log[z.log.length - 1].what = "Verworfen: doppelt (Zusammenfassung neu erstellt)"), n++);
  }
  return n > 0;
}

export function setDue(z: Zusage, due: number | null, by: ZusageLog["by"], now = Date.now()) {
  if (z.due === due) return;
  z.log.push({ at: now, by, what: `Frist ${z.due ? day(z.due) : "keine"} → ${due ? day(due) : "keine"}` });
  z.due = due;
  z.dueText = due ? day(due) : null;
  z.updatedAt = now;
}

/* ---------- Jeff checks what is already done ---------- */

/** Jeff's verdict on one open Zusage: done (with the evidence), still open, or not to tell. */
export type Verdict = { id: string; status: "erledigt" | "offen" | "unklar"; beleg?: string };

/** The prompt for one headless Jeff run: the open Zusagen and the sessions of the last weeks; he checks with his
 *  own tools and answers in JSON only. Nothing is ever moved or sent. */
export function checkPrompt(open: Zusage[], sessions: { title: string; state: string; area: string | null; at: number }[], now = Date.now()): string {
  const d = (t: number) => new Date(t).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" });
  return [
    `Heute ist ${new Date(now).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`,
    "Alex hat in Meetings Zusagen gemacht. Viele davon sind längst erledigt, ohne dass sie abgehakt wurden. Prüf mit deinen Werkzeugen (Sessions und ihre Verläufe, Git-Repos, Vault, WhatsApp, Buzz, Mail), welche schon erledigt sind.",
    "Regeln: Erledigt nur mit konkretem Beleg (Commit, Session-Ergebnis, gesendete Nachricht, Notiz). Ohne Beleg: offen oder unklar. Nichts verschieben, nichts senden, niemandem schreiben.",
    "",
    "Offene Zusagen:",
    ...open.map((z) => `- id=${z.id} | ${z.text} | an ${z.to.join(", ")} | aus „${z.source.title}“ ${d(z.source.at)}${z.due ? ` | Frist ${d(z.due)}` : ""}`),
    "",
    "Sessions der letzten Wochen (Titel | Stand | Bereich | zuletzt):",
    ...sessions.slice(0, 120).map((s) => `- ${s.title} | ${s.state} | ${s.area ?? "-"} | ${d(s.at)}`),
    "",
    'Antworte nur mit JSON, ohne Text davor oder danach: [{"id":"…","status":"erledigt|offen|unklar","beleg":"ein kurzer Satz, woran du es siehst"}]',
  ].join("\n");
}

/** The verdicts in Jeff's answer (the first JSON array in it); anything unreadable is left out. */
export function parseVerdicts(out: string): Verdict[] {
  const i = out.indexOf("["), j = out.lastIndexOf("]");
  if (i < 0 || j <= i) return [];
  try {
    const arr = JSON.parse(out.slice(i, j + 1));
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((v) => v && typeof v.id === "string" && ["erledigt", "offen", "unklar"].includes(v.status))
      .map((v) => ({ id: v.id, status: v.status, beleg: typeof v.beleg === "string" ? v.beleg.replace(/\s+/g, " ").trim().slice(0, 240) : undefined }));
  } catch {
    return [];
  }
}

/** Done with evidence: ticked by Jeff, the evidence in the log (Alex can take it back). Only open ones change; one
 *  Alex opened again by hand after Jeff ticked it stays open. Returns the ids Jeff ticked. */
export function applyVerdicts(store: Store, verdicts: Verdict[], now = Date.now()): string[] {
  const ticked: string[] = [];
  for (const v of verdicts) {
    if (v.status !== "erledigt" || !v.beleg) continue;
    const z = store.list.find((x) => x.id === v.id);
    if (!z || z.status !== "offen") continue;
    if (z.log.some((l) => l.by === "alex" && l.what === "Wieder offen")) continue;
    setStatus(z, "erledigt", "jeff", now);
    z.log[z.log.length - 1].what = `Erledigt laut Jeff: ${v.beleg}`;
    ticked.push(z.id);
  }
  return ticked;
}

/* ---------- before a meeting ---------- */

/** What a session's state says about the Zusage it works on. */
export type Progress = "offen" | "läuft" | "hängt" | "fertig";
export type SessionLite = { id: string; state: string; archived?: boolean };

export function progressOf(z: Zusage, sessions: SessionLite[]): Progress {
  const mine = sessions.filter((s) => z.sessions.includes(s.id));
  if (mine.some((s) => s.state === "waiting" || s.state === "failed")) return "hängt";
  if (mine.some((s) => s.state === "running")) return "läuft";
  if (mine.length && mine.every((s) => s.state === "done" || s.state === "replied" || s.archived)) return "fertig";
  return "offen";
}

/** One neutral sentence Alex can say about it in the meeting. */
export function sayLine(z: Zusage, p: Progress, now = Date.now()): string {
  if (p === "fertig") return "Ist fertig, kurz zeigen und abhaken.";
  if (p === "läuft") return z.due && z.due >= now ? `Ist in Arbeit, kommt bis ${day(z.due)}.` : "Ist in Arbeit, neuen Termin nennen.";
  if (p === "hängt") return "Hängt noch, kurz sagen woran.";
  if (isOverdue(z, now)) return "Neuen Termin vereinbaren.";
  return z.due ? `Kommt bis ${day(z.due)}.` : "Termin vereinbaren.";
}

const first = (p: string) => p.trim().split(/\s+/)[0].toLowerCase();

/** The Zusagen that belong to a meeting: promised to someone in it, or made in the same series. */
export function forMeeting(list: Zusage[], meeting: { people: string[]; series: string }): Zusage[] {
  const people = new Set(meeting.people.map(first).filter(Boolean));
  return list.filter((z) => z.status === "offen" && (z.to.some((p) => people.has(first(p))) || (!!meeting.series && z.source.series === meeting.series)));
}

export type BriefItem = { id: string; text: string; due: number | null; dueText: string | null; overdue: boolean; progress: Progress; say: string; source: string };
export type Brief = { meeting: { id: string; title: string; start: number; people: string[] }; count: number; with: string; items: BriefItem[] };

/** "9 offene Punkte mit Niklas und Rafael": the count and the three most binding, with their progress. */
export function brief(list: Zusage[], meeting: { id: string; title: string; start: string; people: string[]; series: string }, sessions: SessionLite[], now = Date.now()): Brief | null {
  const open = forMeeting(list, meeting).sort((a, b) => byUrgency(a, b, now));
  if (!open.length) return null;
  const names = [...new Set(open.flatMap((z) => z.to).map((p) => p.split(/\s+/)[0]))].filter((p) => meeting.people.some((m) => first(m) === p.toLowerCase()));
  const shown = names.length ? names : meeting.people.map((p) => p.split(/\s+/)[0]);
  return {
    meeting: { id: meeting.id, title: meeting.title, start: Date.parse(meeting.start), people: meeting.people },
    count: open.length,
    with: shown.length > 2 ? `${shown.slice(0, -1).join(", ")} und ${shown.at(-1)}` : shown.join(" und "),
    items: open.slice(0, 3).map((z) => {
      const p = progressOf(z, sessions);
      return { id: z.id, text: z.text, due: z.due, dueText: z.dueText, overdue: isOverdue(z, now), progress: p, say: sayLine(z, p, now), source: `${z.source.title} ${day(z.source.at)}` };
    }),
  };
}

/** The card shows from 10 minutes before a meeting until 15 minutes into it; the notice goes out at 5 minutes. */
export const CARD_BEFORE = 10 * 60_000;
export const CARD_AFTER = 15 * 60_000;
export const NOTICE_BEFORE = 5 * 60_000;
export const cardTime = (start: number, now = Date.now()) => start - now <= CARD_BEFORE && now - start <= CARD_AFTER;
export const noticeTime = (start: number, now = Date.now()) => start > now && start - now <= NOTICE_BEFORE + 30_000;
