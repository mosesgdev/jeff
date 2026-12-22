// Zusagen (server/zusagen): Alex's promises with whom, from where and until when, and the card before a meeting.
// One list for the app, fetched once and again whenever the server says it changed.
import { useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type ZusageStatus = "offen" | "erledigt" | "verworfen";
export type Zusage = {
  id: string;
  text: string;
  to: string[];
  area: string | null;
  source: { kind: "meeting"; meeting: string; title: string; at: number; index: number; series: string; category: string };
  dueText: string | null;
  due: number | null;
  firstDue: number | null;
  status: ZusageStatus;
  /** Alex's own time in minutes; Jeff's estimate until Alex sets it. */
  effort: 15 | 45 | 90;
  effortBy: "jeff" | "alex";
  sessions: string[];
  log: { at: number; by: string; what: string }[];
  createdAt: number;
  updatedAt: number;
  overdue: boolean;
};
export type BriefItem = { id: string; text: string; due: number | null; dueText: string | null; overdue: boolean; progress: "offen" | "läuft" | "hängt" | "fertig"; say: string; source: string };
export type Brief = { meeting: { id: string; title: string; start: number; people: string[] }; count: number; with: string; items: BriefItem[] };
export type ZusagenView = { list: Zusage[]; brief: Brief | null; now: number; /** When Jeff last checked what is done. */ checked?: { at: number; done: number; open: number; error?: string } | null; checking?: boolean };

let view: ZusagenView | null = null;
const fns = new Set<() => void>();
const set = (v: ZusagenView) => ((view = v), fns.forEach((f) => f()));
const at = () => {
  // ?at=<ms> in the page's address shows the page as at that time (to look at the card before a meeting).
  const m = /[?&]at=(\d+)/.exec(location.search);
  return m ? `?at=${m[1]}` : "";
};
const load = () => get<ZusagenView>(`/api/zusagen${at()}`).then(set, () => {});
let wired = false;
let tick: ReturnType<typeof setInterval> | null = null;
function wire() {
  if (wired) return;
  wired = true;
  onLive("zusagen.changed", load);
  onLive("live.open", load);
  // the card before a meeting comes and goes with the clock
  tick = setInterval(load, 60_000);
  load();
}

/** The Zusagen and the current meeting card (null while they load). */
export function useZusagen(): ZusagenView | null {
  return useSyncExternalStore((f) => (wire(), fns.add(f), () => void fns.delete(f)), () => view);
}

/** Tick off (or open again): shown at once, the server's answer replaces it. */
export function setZusage(id: string, patch: { status?: ZusageStatus; due?: number | null; effort?: 15 | 45 | 90; sessions?: string[] }) {
  if (view && patch.effort) {
    const e = patch.effort;
    set({ ...view, list: view.list.map((z) => (z.id === id ? { ...z, effort: e, effortBy: "alex" as const } : z)) });
  }
  if (view && patch.status) {
    const s = patch.status;
    set({ ...view, list: view.list.map((z) => (z.id === id ? { ...z, status: s, overdue: s === "offen" && z.overdue } : z)), brief: view.brief && s !== "offen" ? { ...view.brief, count: Math.max(0, view.brief.count - (view.brief.items.some((i) => i.id === id) ? 1 : 0)), items: view.brief.items.filter((i) => i.id !== id) } : view.brief });
  }
  return post<Zusage>(`/api/zusagen/${encodeURIComponent(id)}`, patch).finally(load);
}

export const stopZusagen = () => tick && clearInterval(tick);
