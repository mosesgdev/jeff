// Heute → Heute liefern (design: Heute-Artefakt V3, Variante C2): how much of today is still Alex's own, and which
// of the most binding Zusagen fit into it. Pure, so the tests and later the iPhone get the same numbers.
import { atHour, freeGaps, type Span } from "./planTime.ts";

/** Kept free every day for what comes up (Dreierrunde, 21 Dec: 1 h Puffer, no flat 90 min per Zusage). */
export const BUFFER = 60 * 60_000;
/** Heute liefern shows at most this many. */
export const DELIVER_MAX = 3;

export type Capacity = {
  /** Free time from now to the end of the working day, between the timed events. */
  free: number;
  /** What is left after the buffer. */
  left: number;
  /** Ids (in the given order) whose estimated time still fits, filled in order of urgency. */
  fits: string[];
  /** Sum of the estimates of the given items, in minutes. */
  need: number;
};

/** `items` in order of urgency, each with Alex's own time in minutes. */
export function capacity(now: number, day: number, work: [number, number], busy: Span[], items: { id: string; effort: number }[], buffer = BUFFER): Capacity {
  const end = atHour(day, work[1]);
  const free = freeGaps(day, busy, work, 15 * 60_000).reduce((a, g) => a + Math.max(0, Math.min(g.e, end) - Math.max(g.s, now)), 0);
  // in steps of 5 minutes: "1 h 05", not "1 h 7"
  const left = Math.floor(Math.max(0, free - buffer) / 300_000) * 300_000;
  let used = 0;
  const fits: string[] = [];
  // one that does not fit takes no time: a smaller one after it may still fit
  for (const it of items) {
    if (used + it.effort * 60_000 > left) continue;
    used += it.effort * 60_000;
    fits.push(it.id);
  }
  return { free, left, fits, need: items.reduce((a, i) => a + i.effort, 0) };
}

/** "1 h 15", "45 Min", "0 Min". */
export function minutes(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60}` : `${h} h`) : `${m} Min`;
}

/** The capacity in one plain sentence: "2 h 15 frei nach 1 h Puffer · 2 von 3 passen". */
export function capacityLine(c: Capacity, shown: number): { free: string; rest: string } {
  const n = c.fits.length;
  const rest = shown === 0 ? "" : n === shown ? (shown === 1 ? "die Zusage passt" : `alle ${shown} passen`) : n === 0 ? "heute passt keine mehr" : `${n} von ${shown} passen`;
  return { free: `${minutes(c.left)} frei`, rest: `nach 1 h Puffer${rest ? ` · ${rest}` : ""}` };
}

/* ---------- Jetzt: Alex's own next step, never the work itself ---------- */

export type StepKind = "delegieren" | "schreiben" | "testen" | "entscheiden" | "besprechen";
export type Step = { kind: StepKind; label: string; min: number };
/** A personal step takes Alex about this long (the work itself is a session's). */
export const STEP_MIN = 15;

/** What Alex himself does about a Zusage: hand the building to Jeff, write the message, test, decide or talk it
 *  through. From the verb of the promise; the label says it in one line. */
export function stepOf(z: { text: string; to: string[] }): Step {
  const s = z.text.toLowerCase();
  const who = firstNames(z.to);
  const core = z.text.replace(/^(Den|Die|Das|Der) /, "").replace(/\s*\(.*?\)\s*$/, "");
  const one = (kind: StepKind, label: string): Step => ({ kind, label, min: STEP_MIN });
  if (/(test|prüf|ausprobier)/.test(s)) return one("testen", `Testen: ${core}`);
  if (/(entscheid|ansehen|anschauen|freigeb|go geben|abnehm)/.test(s)) return one("entscheiden", `Entscheiden: ${core}`);
  if (/(schick|senden|send |weitergeb|weiterleit|melden|meldet|nachfrag|erinner|anleitung)/.test(s)) return one("schreiben", `Schreiben an ${who}: ${core}`);
  if (/(besprech|klären|abstimm|vereinbar)/.test(s)) return one("besprechen", `Besprechen mit ${who}: ${core}`);
  return one("delegieren", `An Jeff geben: ${core}`);
}

/** When the free stretch Alex is in ends: the next busy start, else the end of the working day. */
export function gapEnd(now: number, busy: Span[], end: number): number {
  const next = busy.filter((b) => b.s > now && b.s < end).sort((a, b) => a.s - b.s)[0];
  return next ? next.s : end;
}
/** Inside a busy stretch now (a meeting runs). */
export const busyNow = (now: number, busy: Span[]) => busy.some((b) => b.s <= now && b.e > now);

/** After every focus block 15 minutes stay free, and 1 h before the end of the working day (Dreierrunde). */
export function buffers(now: number, focus: Span[], end: number, daily = BUFFER): Span[] {
  const after = focus.map((f) => ({ s: f.e, e: f.e + 15 * 60_000 }));
  const last = { s: Math.max(end - daily, now), e: end };
  return [...after, ...(last.e > last.s ? [last] : [])].filter((b) => b.e > now);
}

/** A free hour for a side project's focus time: the first stretch of 60 min from the next quarter hour that keeps
 *  15 min to the next thing and stays out of the daily buffer. null when nothing fits. */
export function focusSlot(now: number, busy: Span[], end: number, len = 60 * 60_000, daily = BUFFER): Span | null {
  const q = 15 * 60_000;
  for (let s = Math.ceil((now + q) / q) * q; s + len <= end - daily; s += q) {
    const e = s + len;
    if (!busy.some((b) => b.s < e + q && b.e > s - q)) return { s, e };
  }
  return null;
}

/** First names, joined: "Niklas und Rafael". */
export const firstNames = (to: string[]) => {
  const n = [...new Set(to.map((p) => p.trim().split(/\s+/)[0]))];
  return n.length > 2 ? `${n.slice(0, -1).join(", ")} und ${n.at(-1)}` : n.join(" und ");
};

const WD = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
/** The next working day after today with its name ("Mittwoch"): two days on, Monday after a weekend. */
export function proposeDay(now: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() + 2);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return WD[d.getDay()];
}

/** A short draft to renegotiate overdue promises with the same people. Never sent by Jeff; Alex opens it. */
export function renegotiation(items: { text: string; to: string[] }[], now: number): string {
  const who = items[0]?.to ?? [];
  const names = [...new Set(who.map((p) => p.trim().split(/\s+/)[0]))];
  const hi = names.length ? `Hi ${names.join(", hi ")},` : "Hi,";
  const what = items.map((z) => `„${z.text.replace(/^(Den|Die|Das|Der) /, "")}“`).join(" und ");
  return `${hi} ${what} habe ich nicht wie zugesagt geschafft. Ich schlage ${proposeDay(now)} vor. Passt das für euch?`.replace("für euch", names.length === 1 ? "für dich" : "für euch");
}
