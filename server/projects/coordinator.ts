// Koordinator pro Projekt (Alex, 22 Dec; PRODUCT.md "Koordinator"). Optional per project (Einstellungen, front matter
// `koordinator: an`); off, everything stays as before. On, one standing Hermes conversation takes Alex's tasks and
// questions for the project and hands work to sessions with jeff_start_session; their reports come back to it by the
// existing ways (parent, the project inherited, reportToParent).
//
// - Exactly one coordinator per project: the record carries `coordinator: <project>`. It is made with Alex's first
//   message (never on switching on); concurrent first messages wait for the one start (a lock per project).
// - Its instruction goes once, hidden like the project's context (coordinatorText.ts, sessions/index.ts).
// - The limit (`koordinator-sessions`, 1–5, default 3): the server holds it for the coordinator's own children.
//   A start over the limit waits in a queue (data/coordinator-queue.json, survives a restart) and starts by itself
//   once one of them no longer runs; the tool's answer says "wartet". A start that fails tells the coordinator once
//   and leaves the queue (no retry loop). Waiting tasks are listed and can be removed.
// - Switched off, the conversation stays an ordinary session, running sessions run on, nothing waiting is lost
//   silently: Alex decides first (start them now or drop them). Switched on again, the same conversation goes on.
//   A closed project starts nothing from the queue.
//   GET  /api/projects/coordinator?area=&project=   { session, on, parallel, running, waiting }
//   POST /api/projects/coordinator/send { area, project, text, files? }   Alex's message (makes it the first time)
//   POST /api/projects/coordinator/remove { id }   drops a waiting task
//   POST /api/projects/settings { area, id, coordinator?, parallel?, waiting? }   (index.ts setSettings, guarded here)
import { randomUUID } from "node:crypto";
import { HttpError, need, route } from "../core/http.ts";
import { onPublish, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { projectOf, projectsOf, setSettings, type Project } from "./index.ts";
import { sendAsAlex, sessionList, startSession, tellSession, uploads } from "../sessions/index.ts";
import type { SessionRecord, StartRequest, Upload } from "../sessions/types.ts";

export type Waiting = { id: string; area: string; project: string; /** the coordinator session */ caller: string; title: string; prompt: string; runner: "t3" | "hermes"; createdAt: number };

const queue = new JsonFile<{ waiting: Waiting[] }>("coordinator-queue.json", { waiting: [] });

/** The project's coordinator conversation, on or off (null before Alex's first message). */
export const coordinatorOf = (area: string, project: string): SessionRecord | null =>
  sessionList()
    .filter((s) => s.coordinator === project && s.area === area && !s.archived)
    .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;

/** The project of a coordinating session while its coordinator is switched on and the project open, else null. */
export function activeProjectOf(s: SessionRecord | undefined): Project | null {
  if (!s?.coordinator || !s.area) return null;
  const p = projectOf(s.area, s.coordinator);
  return p && p.coordinator && !p.closed ? p : null;
}

/** The coordinator's children that run right now (what the limit counts). */
export const runningChildren = (caller: string) => sessionList().filter((s) => s.parent === caller && !s.side && !s.branch && s.state === "running");

export const waitingOf = (area: string, project: string) => queue.value.waiting.filter((w) => w.area === area && w.project === project);

const changed = (area: string, project: string) => publish({ t: "coordinator.changed", area, project });

/* ---------- Alex's message ---------- */
const making = new Map<string, Promise<SessionRecord>>();

/** Alex's message to the project's coordinator. The first one makes the conversation (once, even from two windows at
 *  the same moment); later ones go to it like any message of his. */
export async function askCoordinator(area: string, project: string, text: string, files: Upload[] = []) {
  const p = projectOf(area, project);
  if (!p) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
  if (!p.coordinator) throw new HttpError(409, "Der Koordinator ist für dieses Projekt aus.");
  if (p.closed) throw new HttpError(409, "Das Projekt ist abgeschlossen.");
  const key = `${area}/${project}`;
  const pending = making.get(key);
  if (pending) await pending.catch(() => {});
  const have = coordinatorOf(area, project);
  if (have) return { session: have, ...(await sendAsAlex(have.id, text, files)) };
  const start = startSession({ area, project, coordinator: project, title: `Koordinator ${p.name}`, titleSource: "user", prompt: text, files, harness: "hermes" } as StartRequest & { harness: string });
  making.set(key, start);
  try {
    const s = await start;
    changed(area, project);
    return { session: s, ok: true };
  } finally {
    making.delete(key);
  }
}

/* ---------- The limit and the queue ---------- */

/** A sub-session a coordinator asks for (jeff_start_session). Within the limit it starts now; over it, it waits. A
 *  caller that is no active coordinator starts as always. */
export async function coordinatedStart(caller: SessionRecord, req: { title: string; prompt: string; runner: "t3" | "hermes"; area: string | null; project?: string }, start: () => Promise<SessionRecord>): Promise<{ started: SessionRecord } | { waiting: Waiting; position: number; running: number; limit: number }> {
  const p = activeProjectOf(caller);
  if (!p) return { started: await start() };
  const running = runningChildren(caller.id).length;
  const already = waitingOf(p.area, p.id).length;
  if (running < p.parallel && !already) return { started: await start() };
  const w: Waiting = { id: randomUUID(), area: p.area, project: p.id, caller: caller.id, title: req.title, prompt: req.prompt, runner: req.runner, createdAt: Date.now() };
  queue.update((v) => v.waiting.push(w));
  queue.flush();
  changed(p.area, p.id);
  return { waiting: w, position: waitingOf(p.area, p.id).length, running, limit: p.parallel };
}

export function removeWaiting(id: string) {
  const w = queue.value.waiting.find((x) => x.id === id);
  if (!w) throw new HttpError(404, "Diese Aufgabe wartet nicht mehr.");
  queue.update((v) => (v.waiting = v.waiting.filter((x) => x.id !== id)));
  queue.flush();
  changed(w.area, w.project);
  return { ok: true };
}

/** Starts one waiting task as the coordinator's child. A failure tells the coordinator once; the task leaves the queue
 *  either way, so nothing loops. */
async function launch(w: Waiting) {
  queue.update((v) => (v.waiting = v.waiting.filter((x) => x.id !== w.id)));
  queue.flush();
  changed(w.area, w.project);
  try {
    const s = await startSession({ area: w.area, project: w.project, parent: w.caller, title: w.title, prompt: w.prompt, harness: w.runner } as StartRequest & { harness: string });
    console.log(`[coordinator] ${w.area}/${w.project}: started waiting „${w.title}“ as ${s.id}`);
  } catch (e) {
    const why = (e as Error).message;
    console.warn(`[coordinator] ${w.area}/${w.project}: „${w.title}“ failed to start: ${why}`);
    await tellSession(w.caller, `[Hinweis aus der Warteschlange] „${w.title}“ konnte nicht starten: ${why}\nDie Aufgabe ist aus der Schlange genommen. Starte sie neu, wenn sie noch gebraucht wird. Diese Nachricht kommt von der Jeff-App, nicht von Alex.`).catch((x: Error) => console.warn(`[coordinator] note to ${w.caller} failed: ${x.message}`));
  }
}

let draining: Promise<void> | null = null;
let again = false;
/** Starts waiting tasks while their coordinator has room: only while it is switched on and the project open. */
export function drain(): Promise<void> {
  if (draining) return ((again = true), draining);
  draining = (async () => {
    do {
      again = false;
      const callers = [...new Set(queue.value.waiting.map((w) => w.caller))];
      for (const caller of callers) {
        const s = sessionList().find((x) => x.id === caller);
        const p = activeProjectOf(s);
        if (!s || !p) continue;
        let room = p.parallel - runningChildren(caller).length;
        while (room-- > 0) {
          const next = queue.value.waiting.filter((w) => w.caller === caller).sort((a, b) => a.createdAt - b.createdAt)[0];
          if (!next) break;
          await launch(next);
        }
      }
    } while (again);
  })().finally(() => (draining = null));
  return draining;
}

/** Turning the coordinator off while tasks wait: Alex chose to start them now (as its children, past the limit) or
 *  to drop them. Without a choice nothing changes. */
async function settle(area: string, project: string, choice: "start" | "drop") {
  for (const w of waitingOf(area, project).sort((a, b) => a.createdAt - b.createdAt)) {
    if (choice === "drop") removeWaiting(w.id);
    else await launch(w);
  }
}

export async function saveSettings(area: string, id: string, o: { coordinator?: boolean; parallel?: number; waiting?: "start" | "drop" }) {
  const p = projectOf(area, id);
  if (!p) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
  const waiting = waitingOf(area, id);
  if (o.coordinator === false && p.coordinator && waiting.length) {
    if (!o.waiting) throw new HttpError(409, `${waiting.length === 1 ? "Eine Aufgabe wartet" : `${waiting.length} Aufgaben warten`} noch: erst starten oder verwerfen.`);
    await settle(area, id, o.waiting);
  }
  const next = await setSettings(area, id, { coordinator: o.coordinator, parallel: o.parallel });
  changed(area, id);
  void drain();
  return next;
}

export function coordinatorState(area: string, project: string) {
  const p = projectOf(area, project);
  if (!p) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
  const s = coordinatorOf(area, project);
  return { session: s?.id ?? null, on: p.coordinator && !p.closed, parallel: p.parallel, running: s ? runningChildren(s.id).length : 0, waiting: waitingOf(area, project).sort((a, b) => a.createdAt - b.createdAt).map(({ prompt, ...w }) => ({ ...w, prompt: prompt.slice(0, 400) })) };
}

/** Every project with its coordinator switched on, for one Bereich (the Bereich's project rows say "Koordinator"). */
export const coordinatedProjects = (area: string) => projectsOf(area).filter((p) => p.coordinator && !p.closed).map((p) => p.id);

let started = false;
export function startCoordinators() {
  if (started) return;
  started = true;
  // Whenever a session changes state (a child stopped running) or a project changed (switched on, a new limit):
  // start what may start. Also after a restart, once the harnesses are there.
  let soon: NodeJS.Timeout | null = null;
  const kick = () => {
    if (!queue.value.waiting.length || soon) return;
    soon = setTimeout(() => ((soon = null), void drain()), 200);
    soon.unref?.();
  };
  onPublish((ev) => {
    if (ev.t === "session.changed" || ev.t === "projects.changed") kick();
  });
  setTimeout(kick, 10_000).unref?.();
  setInterval(kick, 60_000).unref?.();
}

export function coordinatorRoutes() {
  route("GET", "/api/projects/coordinator", (req) => coordinatorState(need(req.query.get("area"), "area"), need(req.query.get("project"), "project")));
  route("POST", "/api/projects/coordinator/send", async (req) => {
    const b = await req.body();
    const files = uploads(b.files);
    const r = await askCoordinator(need(b.area, "area"), need(b.project, "project"), files.length ? String(b.text ?? "") : need(b.text, "text"), files);
    return { session: r.session.id, ...("slash" in r ? { slash: r.slash } : {}) };
  });
  route("POST", "/api/projects/coordinator/remove", async (req) => removeWaiting(need((await req.body()).id, "id")));
  route("POST", "/api/projects/settings", async (req) => {
    const b = await req.body();
    return saveSettings(need(b.area, "area"), need(b.id, "id"), {
      ...(typeof b.coordinator === "boolean" ? { coordinator: b.coordinator } : {}),
      ...(b.parallel !== undefined ? { parallel: Number(b.parallel) } : {}),
      ...(b.waiting === "start" || b.waiting === "drop" ? { waiting: b.waiting } : {}),
    });
  });
}

/** Tests only. */
export const _testQueue = queue;
