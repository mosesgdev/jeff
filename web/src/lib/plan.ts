// Kalender → Planen (server/plan): focus blocks in Google Calendar, free tasks, the working day. One list for the
// app, fetched once and again whenever the server says the plan changed.
import { useSyncExternalStore } from "react";
import { get, post, send } from "./api.ts";
import { onLive } from "./live.ts";

export type BlockKind = "session" | "project" | "task";
export type PlanBlock = { id: string; cal: string; title: string; area: string | null; kind: BlockKind | null; ref: string | null; s: number; e: number; remind: boolean; html: string | null };
export type PlanTask = { id: string; title: string; area: string | null; at: number };
export type Plan = { blocks: PlanBlock[]; tasks: PlanTask[]; work: [number, number]; calendar: string | null };

let plan: Plan | null = null;
const fns = new Set<() => void>();
const set = (p: Plan) => ((plan = p), fns.forEach((f) => f()));
const load = () => get<Plan>("/api/plan").then(set, () => {});
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  onLive("plan.changed", load);
  onLive("live.open", load);
  load();
}

/** The plan (null while it loads). */
export function usePlan(): Plan | null {
  return useSyncExternalStore((f) => (wire(), fns.add(f), () => void fns.delete(f)), () => plan);
}

/** Shows a change at once; the server's answer (or the next load) replaces it. */
const local = (fn: (p: Plan) => Plan) => plan && set(fn(plan));

export type NewBlock = { title: string; area: string | null; kind: BlockKind | null; ref: string | null; s: number; e: number; remind?: boolean };
export const addBlock = (b: NewBlock) => post<PlanBlock>("/api/plan/blocks", b).then((x) => (local((p) => ({ ...p, blocks: [...p.blocks.filter((y) => y.id !== x.id), x] })), x));
export function changeBlock(id: string, patch: Partial<Pick<PlanBlock, "s" | "e" | "remind" | "title">>) {
  local((p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  return send<PlanBlock>("PATCH", `/api/plan/blocks/${encodeURIComponent(id)}`, patch).catch((e) => (load(), Promise.reject(e)));
}
export function removeBlock(id: string) {
  local((p) => ({ ...p, blocks: p.blocks.filter((b) => b.id !== id) }));
  return send("DELETE", `/api/plan/blocks/${encodeURIComponent(id)}`).catch((e) => (load(), Promise.reject(e)));
}
export const addTask = (title: string, area: string | null = null) => post<PlanTask>("/api/plan/tasks", { title, area }).then((t) => (local((p) => ({ ...p, tasks: [...p.tasks.filter((x) => x.id !== t.id), t] })), t));
export function removeTask(id: string) {
  local((p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== id) }));
  return send("DELETE", `/api/plan/tasks/${encodeURIComponent(id)}`).catch(() => load());
}
export const setWork = (from: number, to: number) => (local((p) => ({ ...p, work: [from, to] })), post<Plan>("/api/plan/work", { from, to }).then(set, () => load()));
