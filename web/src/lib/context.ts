// What Jeff knows around a conversation (server/context): a Bereich's memory, crons, skills and next
// appointments, and the subagents a session spawned. Read-only; refreshed while a page shows them.
import { useEffect, useState } from "react";
import { get } from "./api.ts";
import { onLive } from "./live.ts";

export type Cron = { name: string; schedule: string; next: string | null; last: string | null; lastOk: boolean | null; on: boolean };
export type Meeting = { id: string; title: string; start: string; end: string | null; allDay: boolean; link: string | null; where: string | null };
export type Note = { path: string; title: string; updated: number };
export type MemoryEntry = { title: string; hook?: string; path?: string };
export type NoteText = { path: string; title: string; text: string; updated: number };
/** null = no source for this place, [] = there and empty. `vault`: the Bereich's folder in the Obsidian
 *  vaults (/ops is the source of truth), `vaultWant` where it would be. */
export type AreaContext = { vault: string | null; vaultWant: string; offen: string[] | null; notes: Note[] | null; memory: MemoryEntry[] | null; crons: Cron[] | null; skills: string[] | null; meetings: Meeting[] | null; meetingsError: string | null };

export const readNote = (path: string) => get<NoteText>(`/api/vault/note?path=${encodeURIComponent(path)}`);
export type StoredAgent = { id: string; goal: string; started: number; ended: number | null; tools: number; messages: number; depth: number };

const ctxCache = new Map<string, AreaContext>();

/** `project`: the Bereich narrowed to one project (its folder's notes and memory). */
export function useAreaContext(area: string, project?: string | null): AreaContext | null {
  const key = project ? `${area}/${project}` : area;
  const [c, setC] = useState<AreaContext | null>(() => ctxCache.get(key) ?? null);
  useEffect(() => {
    let live = true;
    setC(ctxCache.get(key) ?? null);
    const load = () =>
      get<AreaContext>(`/api/context?area=${encodeURIComponent(area)}${project ? `&project=${encodeURIComponent(project)}` : ""}`).then(
        (d) => (ctxCache.set(key, d), live && setC(d)),
        () => {},
      );
    load();
    const t = setInterval(load, 5 * 60_000);
    const off = onLive("live.open", load);
    return () => ((live = false), clearInterval(t), off());
  }, [area, project, key]);
  return c;
}

/** Stored subagents of a session; `tick` reloads (a live subagent started or ended). */
export function useSessionAgents(id: string | null, tick: unknown): StoredAgent[] {
  const [list, setList] = useState<StoredAgent[]>([]);
  useEffect(() => {
    if (!id) return setList([]);
    let live = true;
    get<{ agents: StoredAgent[] }>(`/api/sessions/${encodeURIComponent(id)}/agents`).then(
      (d) => live && setList(d.agents),
      () => {},
    );
    return () => void (live = false);
  }, [id, tick]);
  return list;
}

const DAY = 864e5;
/** "Heute 14:00", "Morgen 9:30", "Di 10:00", "ganztägig". */
export function when(m: Meeting): string {
  const d = new Date(m.allDay ? m.start + "T00:00:00" : m.start);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((d.getTime() - today.getTime()) / DAY);
  const day = diff <= 0 ? "Heute" : diff === 1 ? "Morgen" : d.toLocaleDateString("de-DE", { weekday: "short" }).replace(".", "");
  return m.allDay ? `${day} · ganztägig` : `${day} ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`;
}

/** The same as `when`, in two cells for the side column's date column: the day, and the time (null all day). */
export function whenParts(m: Meeting): { day: string; time: string | null } {
  const d = new Date(m.allDay ? m.start + "T00:00:00" : m.start);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((d.getTime() - today.getTime()) / DAY);
  const day = diff <= 0 ? "Heute" : diff === 1 ? "Morgen" : d.toLocaleDateString("de-DE", { weekday: "short" }).replace(".", "");
  return { day, time: m.allDay ? null : d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) };
}

/** "in 12 min", "morgen 03:30", "So 07:00" for a cron's next run. */
export function nextRun(iso: string | null): string {
  if (!iso) return "pausiert";
  const d = new Date(iso);
  const ms = d.getTime() - Date.now();
  if (ms < 0) return "überfällig";
  if (ms < 60 * 60_000) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((d.getTime() - today.getTime()) / DAY);
  const t = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return diff === 0 ? `heute ${t}` : diff === 1 ? `morgen ${t}` : `${d.toLocaleDateString("de-DE", { weekday: "short" }).replace(".", "")} ${t}`;
}
