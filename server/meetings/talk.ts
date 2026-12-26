// Gespräche mit Jeff (Alex, 19 Dec): a Hermes session Alex mostly spoke (GPT Live, dictation) or saved by hand
// ("Als Gespräch speichern") is also a meeting, to read again later. Pure functions, no I/O: which sessions count,
// their turns as a transcript, the summary prompt, and where the conversation goes (its Bereich).
import { artifactOf, parseAttrs } from "../../web/src/lib/answer.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { createHash } from "node:crypto";
import type { MeetingLine, MeetingSummary } from "./parse.ts";

export const TALK = "gespraech";
const PREFIX = "gs-";
/** The meeting id of a session's conversation: stable, short, safe in a URL. */
export const talkId = (session: string) => PREFIX + createHash("sha1").update(session).digest("hex").slice(0, 16);
export const isTalkId = (id: string) => id.startsWith(PREFIX);

export type Turn = { role: "user" | "assistant"; text: string; at: number | null };
type Facts = { harness: string; side?: boolean; conversation?: boolean | null; voice?: number };

/** Whether a session is a conversation: Alex's own switch first; otherwise only a Hermes session in which most of
 *  Alex's messages were spoken. A work session he typed never shows up on its own. */
export function isTalk(s: Facts, userTurns: number): boolean {
  if (s.conversation === true) return true;
  if (s.conversation === false || s.harness !== "hermes" || s.side) return false;
  const v = s.voice ?? 0;
  return v > 0 && v * 2 >= Math.max(userTurns, 1);
}
/** Worth reading its turns for: switched on, or at least one spoken message. */
export const maybeTalk = (s: Facts) => s.conversation === true || (s.conversation !== false && s.harness === "hermes" && !s.side && (s.voice ?? 0) > 0);

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => (p?.type === undefined || p?.type === "text" ? (p?.text ?? "") : "")).join("") : "");
const timeOf = (m: any): number | null => {
  const t = m?.timestamp ?? m?.created_at ?? m?.time ?? null;
  if (typeof t === "number" && t > 0) return t < 1e12 ? Math.round(t * 1000) : t;
  if (typeof t === "string" && t) {
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) return n < 1e12 ? Math.round(n * 1000) : n;
    const p = Date.parse(t);
    return Number.isNaN(p) ? null : p;
  }
  return null;
};

/** Alex's messages and Jeff's answers as Hermes stores them, without tool calls and their output, timeline rows
 *  and thoughts. Jeff's pieces until Alex's next message are one answer. `user` cleans Alex's text (the app's
 *  hidden note, attachments), `jeff` Jeff's. */
export function turnsFrom(raw: any[], clean: { user: (t: string) => string; jeff: (t: string) => string }): Turn[] {
  const out: Turn[] = [];
  for (const m of ownRows(raw)) {
    if (m?.role !== "user" && m?.role !== "assistant") continue;
    if (m.display_kind && m.display_kind !== "skill_invocation") continue;
    const text = (m.role === "user" ? clean.user : clean.jeff)(textOf(m.content)).trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (m.role === "assistant" && last?.role === "assistant") last.text += `\n\n${text}`;
    else out.push({ role: m.role, text, at: timeOf(m) });
  }
  return out;
}

/** The App's hint block ("[Jeff · App] …") in any form it was stored in. */
export const dropAppNote = (t: string) => t.split(/\n*\[Jeff · App\]\n/)[0];
/** Jeff's directive lines and MEDIA rows out of the meeting text: an artifact stays as its link, every other
 *  `::name{…}` line goes (web/src/lib/answer.ts). Inside a code fence everything stays. */
export function dropViewRows(t: string): string {
  let fence = false;
  const out: string[] = [];
  for (const line of t.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const d = !fence && line.match(/^\s*::([a-zA-Z][\w-]*)\{(.*)\}\s*$/);
    if (d) {
      const a = parseAttrs(d[2]);
      const art = d[1].toLowerCase() === "artifact" ? artifactOf(a.url ?? "", a.title) : null;
      if (art) out.push(`[${art.title.replace(/[[\]]/g, "")}](${art.url})`);
    } else if (fence || !/^MEDIA:\S+\s*$/.test(line)) out.push(line);
  }
  return out.join("\n").trimEnd();
}

const hm = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "");
/** The conversation as meeting lines: who (Alex's name or Jeff's), the time of day, the text. */
export const talkLines = (turns: Turn[], me: string, agent: string): MeetingLine[] => turns.map((t) => ({ ts: hm(t.at), who: t.role === "user" ? me : agent, text: t.text }));

/** The transcript file Hermes reads for the summary. */
export const talkMarkdown = (title: string, lines: MeetingLine[]) => [`# ${title}`, "", "## Transkript", "", ...lines.map((l) => `**[${l.ts || "--:--"}] ${l.who}:** ${l.text.replace(/\n+/g, " ")}`)].join("\n");

export function talkPrompt(file: string, me: string, agent: string, areas: { id: string; name: string }[]): string {
  return [
    `Lies das Gespräch ${file} (nur lesen, nichts schreiben). Es ist ein gesprochenes Gespräch (Mind-Dump) von ${me} mit ${agent}, seinem Assistenten. "${me}" bin ich.`,
    `Antworte ausschliesslich mit einem JSON-Objekt ohne Markdown, auf Deutsch, knapp:`,
    `{"kernpunkte":["…"],"entscheidungen":["…"],"zusagen":[{"wer":"${me} oder ${agent}","text":"…","bis":"Frist oder null","ts":"HH:MM oder null"}],`,
    `"fragen":[{"text":"offene Frage","ts":"HH:MM oder null"}],"momente":[{"ts":"HH:MM","text":"wichtige Stelle"}],"bereiche":["id"]}`,
    `zusagen: alles, was nach dem Gespräch noch offen ist: Zusagen von ${agent} oder ${me}, und Themen, die ${me} ansprechen wollte, die aber noch nicht besprochen wurden (wer: ${me}).`,
    `bereiche: die Bereiche, die das Gespräch inhaltlich betrifft, nur ids aus dieser Liste: ${areas.map((a) => `${a.id} (${a.name})`).join(", ")}.`,
    `Hoechstens 5 Kernpunkte, 6 Momente. Leere Listen, wenn nichts zutrifft. Keine E-Mail-Adressen, keine Links.`,
  ].join(" ");
}

/** The Bereiche Hermes named (known ids only, each once). */
export function bereicheIn(out: string, ids: string[]): string[] {
  const s = out.indexOf("{"),
    e = out.lastIndexOf("}");
  if (s < 0 || e <= s) return [];
  try {
    const raw = (JSON.parse(out.slice(s, e + 1)) as { bereiche?: unknown }).bereiche;
    return Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === "string" && ids.includes(x)))] : [];
  } catch {
    return [];
  }
}

export type TalkPlace = { area: string; project: string | null; by: "manuell" | "inhalt" | "bereich" };
/** Where a conversation goes: Alex's correction; else the one Bereich it is about; about several: Persönlich;
 *  no summary yet: the session's Bereich, else Persönlich. */
export function talkArea(o: { manual?: { area: string; project: string | null } | null; bereiche?: string[] | null; session: string | null; personal: string }): TalkPlace {
  if (o.manual) return { ...o.manual, by: "manuell" };
  const b = o.bereiche ?? [];
  if (b.length === 1) return { area: b[0], project: null, by: "inhalt" };
  if (b.length > 1) return { area: o.personal, project: null, by: "inhalt" };
  return { area: o.session ?? o.personal, project: null, by: "bereich" };
}

/** A new summary of the same conversation keeps Alex's ticks on the promises it still lists (same text). */
export function carryDone(old: MeetingSummary | null, next: MeetingSummary, done: number[]): number[] {
  if (!old) return [];
  const texts = new Set(done.map((i) => old.zusagen[i]?.text.trim().toLowerCase()).filter(Boolean));
  return next.zusagen.flatMap((z, i) => (texts.has(z.text.trim().toLowerCase()) ? [i] : []));
}

/** Summarize again once the conversation grew and has been quiet for a while (never while Jeff works). */
export function needsSummary(o: { summary: MeetingSummary | null; turns: number; running: boolean; lastAt: number; now: number; tried?: number }): boolean {
  if (o.running || !o.turns || o.tried === o.turns) return false;
  if (!o.summary) return true;
  return (o.summary.turns ?? 0) < o.turns && o.now - o.lastAt > 10 * 60_000;
}
