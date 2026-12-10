// Reminders on single messages (server/reminders). The list comes once and then from the live stream;
// what is due is decided here by the clock, so a reminder shows up in the Eingang on time.
import { useEffect, useState, useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type Reminder = { id: string; source: "buzz" | "wa"; msg: string; c?: string; ch: string; root?: string; due: number; where: string; who: string; text: string; set: number };
export type ReminderInput = Omit<Reminder, "id" | "due" | "set">;

let list: Reminder[] = [];
const fns = new Set<() => void>();
const set = (l: Reminder[]) => ((list = l), fns.forEach((f) => f()));
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  onLive("reminders.changed", (e) => set(e.list));
  onLive("live.open", () => get<Reminder[]>("/api/reminders").then(set, () => {}));
  get<Reminder[]>("/api/reminders").then(set, () => {});
}

export function useReminders() {
  return useSyncExternalStore((f) => (wire(), fns.add(f), () => void fns.delete(f)), () => list);
}

/** Reminders that are due now; re-checked every 30 s. */
export function useDueReminders() {
  const all = useReminders();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return all.filter((r) => r.due <= now);
}

export const remind = (r: ReminderInput, due: number | null) => {
  const id = `${r.source}:${r.msg}`;
  set(due === null ? list.filter((x) => x.id !== id) : [...list.filter((x) => x.id !== id), { ...r, id, due, set: Date.now() }]);
  return post("/api/reminders", { ...r, due });
};
export const reminderDone = (id: string) => (set(list.filter((x) => x.id !== id)), post(`/api/reminders/${encodeURIComponent(id)}/done`));

/** "In einer Stunde", "Heute Abend" (18:00, or in an hour when that has passed) and "Morgen 9:00". */
export const inAnHour = () => Date.now() + 3600_000;
export const tonight = () => {
  const d = new Date();
  d.setHours(18, 0, 0, 0);
  return d.getTime() > Date.now() + 15 * 60_000 ? d.getTime() : inAnHour();
};
export const tomorrowNine = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
};
