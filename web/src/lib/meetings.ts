// Meetings of a Bereich (server/meetings, ported from legacy-app): one list per Bereich, refreshed live and once a
// minute, one meeting's detail, the summary call, the ticked promises (kept on the server), and the meeting
// as context for a new session.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { MeetingDetail, MeetingRow } from "../../../server/meetings/index.ts";
import type { MeetingLine, MeetingSummary } from "../../../server/meetings/parse.ts";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type { MeetingDetail, MeetingLine, MeetingRow, MeetingSummary };

type ListState = { list: MeetingRow[] | null; error?: string; configured: boolean };
const lists = new Map<string, ListState>();
const fns = new Set<() => void>();
let snap = 0;
const bump = () => ((snap += 1), fns.forEach((f) => f()));
const loading = new Set<string>();

function load(area: string) {
  if (loading.has(area)) return;
  loading.add(area);
  get<{ meetings: MeetingRow[]; configured: boolean }>(`/api/meetings?area=${encodeURIComponent(area)}`)
    .then((d) => lists.set(area, { list: d.meetings, configured: d.configured }))
    .catch((e: Error) => lists.set(area, { list: lists.get(area)?.list ?? [], error: e.message, configured: true }))
    .finally(() => (loading.delete(area), bump()));
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  const all = () => [...lists.keys()].forEach(load);
  onLive("meetings.changed", all);
  onLive("projects.changed", all);
  onLive("live.open", all);
  setInterval(() => !document.hidden && all(), 60_000);
}

/** The Bereich's meetings (null while loading): with a project there, Alex's own, and the coming ones. */
export function useMeetings(area: string): ListState | null {
  wire();
  useSyncExternalStore(
    (f) => (fns.add(f), () => void fns.delete(f)),
    () => snap,
  );
  useEffect(() => {
    if (area && !lists.has(area)) load(area);
  }, [area]);
  return area ? (lists.get(area) ?? null) : null;
}

const details = new Map<string, MeetingDetail>();
export function useMeeting(id: string) {
  const [s, setS] = useState<{ id: string; data?: MeetingDetail; error?: string }>({ id, data: details.get(id) });
  useEffect(() => {
    let live = true;
    const fetchIt = () =>
      get<MeetingDetail>(`/api/meetings/${encodeURIComponent(id)}`)
        .then((d) => (details.set(id, d), live && setS({ id, data: d })))
        .catch((e: Error) => live && setS({ id, data: details.get(id), error: e.message }));
    setS({ id, data: details.get(id) });
    fetchIt();
    const off = onLive("meetings.changed", fetchIt);
    return () => ((live = false), off());
  }, [id]);
  const cur = s.id === id ? s : { id };
  return { ...cur, set: (d: MeetingDetail) => (details.set(d.meeting.id, d), setS({ id: d.meeting.id, data: d })) };
}

export const summarize = (id: string) => post<{ summary: MeetingSummary }>(`/api/meetings/${encodeURIComponent(id)}/summary`).then((r) => r.summary);
export const setPromiseDone = (id: string, index: number, done: boolean) => post<{ done: number[] }>(`/api/meetings/${encodeURIComponent(id)}/done`, { index, done });
export const setMeetingProject = (id: string, area: string, project: string | null) => post(`/api/meetings/${encodeURIComponent(id)}/project`, { area, project });

// ---- display (as in legacy-app) ----

const GENERIC_TITLE = /^(manueller meeting[- ]?call|meeting|call|austausch|besprechung|termin|test)$/i;
/** "Ben Bauer, Clara Klein +2": the other people, never Alex himself. */
export function names(people: string[], max = 2): string {
  const shown = people.slice(0, max).join(", ");
  return people.length > max ? `${shown} +${people.length - max}` : shown;
}
export const generic = (m: MeetingRow) => GENERIC_TITLE.test(m.title.trim()) || /^[\p{L}\d-]+\.[\p{L}\d.-]+$/u.test(m.title.trim());
/** The title, or the people when the title names nothing. */
export const titleOf = (m: MeetingRow) => (generic(m) && m.people.length ? names(m.people) : m.title);

const KIND: Record<string, string> = { alex: "Alex", clients: "Kunden", sales: "Vertrieb", team: "Team", extern: "Extern", _inbox: "Eingang", inbox: "Eingang", kalender: "Kalender", gespraech: "Gespräch mit Jeff" };
export const kindLabel = (k: string) => KIND[k] ?? k;
/** A conversation with Jeff (a session Alex mostly spoke, or saved as one): server/meetings/talk.ts. */
export const isTalk = (m: Pick<MeetingRow, "category">) => m.category === "gespraech";

/** A date-only note ("2026-10-05") has no time of day; a local date avoids the UTC shift. */
const parse = (iso: string) => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return d ? { ms: new Date(+d[1], +d[2] - 1, +d[3]).getTime(), timed: false } : { ms: Date.parse(iso), timed: true };
};
export const startMs = (iso: string) => parse(iso).ms;
export const hm = (iso: string) => {
  const p = parse(iso);
  return p.timed && !Number.isNaN(p.ms) ? new Date(p.ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "";
};
const localDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
/** "Fr 30.10."; the year only for another year. */
export const shortDay = (iso: string) => {
  const ms = startMs(iso);
  const same = new Date(ms).getFullYear() === new Date().getFullYear();
  return new Date(ms).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric", ...(same ? {} : { year: "numeric" }) }).replace(/^(\p{L}+)\.?,?\s*/u, "$1 ");
};
/** Heute, Morgen, Gestern, else the short day. */
export const dayLabel = (iso: string) => {
  const diff = Math.round((localDay(Date.now()) - localDay(startMs(iso))) / 86_400_000);
  return diff === 0 ? "Heute" : diff === 1 ? "Gestern" : diff === -1 ? "Morgen" : shortDay(iso);
};
/** "Heute 14:00", "Mo 8.12. 09:30": the row's time column. */
export const whenOf = (m: MeetingRow) => `${dayLabel(m.start)}${hm(m.start) ? ` ${hm(m.start)}` : ""}`;
export const minutes = (m: MeetingRow) => (m.end && /T\d/.test(m.start) ? Math.max(0, Math.round((Date.parse(m.end) - Date.parse(m.start)) / 60_000)) : 0);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The meeting as context for a session: title, date, people, the summary, the moments (or the opening lines). */
export function meetingContext(d: MeetingDetail, projectName?: string | null): string {
  const m = d.meeting;
  const s = d.summary;
  const when = `${shortDay(m.start)}${hm(m.start) ? ` ${hm(m.start)}` : ""}${m.end && hm(m.end) ? `–${hm(m.end)}` : ""}`;
  const part = (label: string, items: string[]) => (items.length ? [`${label}:`, ...items.map((x) => `- ${x}`)] : []);
  const done = new Set(d.done);
  const excerpt = s?.momente.length ? s.momente.slice(0, 6).map((x) => `[${x.ts}] ${x.text}`) : d.transcript.slice(0, 12).map((l) => `${l.ts ? `[${l.ts}] ` : ""}${l.who ? `${l.who}: ` : ""}${clip(l.text, 220)}`);
  return [
    `Meeting: ${m.title}${m.upcoming ? " (kommt noch)" : ""}`,
    `Datum: ${when}`,
    m.people.length ? `Teilnehmer: ${m.people.join(", ")}` : "",
    projectName ? `Projekt: ${projectName}` : "",
    ...(s
      ? [
          ...part("Kernpunkte", s.kernpunkte),
          ...part("Entscheidungen", s.entscheidungen),
          ...part("Zusagen", s.zusagen.map((z, i) => `${z.wer ? `${z.wer}: ` : ""}${z.text}${z.bis ? ` (bis ${z.bis})` : ""}${done.has(i) ? " [erledigt]" : ""}`)),
          ...part("Offene Fragen", s.fragen.map((f) => f.text)),
        ]
      : []),
    ...(d.prep?.open.length ? part("Offene Zusagen vom letzten Termin", d.prep.open.map((z) => `${z.wer ? `${z.wer}: ` : ""}${z.text}`)) : []),
    ...(excerpt.length ? part(s?.momente.length ? "Wichtige Stellen aus dem Transkript" : "Transkript, Anfang", excerpt) : []),
  ]
    .filter(Boolean)
    .join("\n");
}
