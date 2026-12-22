// Projekte inside a Bereich (server/projects): the folders with a context.md in the Bereich's vault folder.
// Plus the Bereich's (or project's) documents: files there that are not notes.
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

/** `closed`: when Alex closed it (Abschließen), else null. A closed project keeps its folder, sessions and meetings;
 *  it only leaves the Bereich's list (folded under "Abgeschlossen") and the project pickers. */
export type Project = { id: string; area: string; name: string; path: string; aliases: string[]; people: string[]; updated: number; closed: number | null; /** first line of its context.md's "## Ziel" */ goal?: string | null; /** Koordinator on (Einstellungen; server/projects/coordinator.ts) */ coordinator?: boolean; /** "Sessions gleichzeitig", 1–5 */ parallel?: number };
export type Doc = { path: string; name: string; updated: number; size: number; project: string | null };

type List = { projects: Project[]; vault: string | null; vaultWant: string };
const lists = new Map<string, List>();
// The last list per Bereich, shown while a changed one loads again (so nothing built on it blinks away).
const last = new Map<string, List>();
const fns = new Set<() => void>();
const bump = () => fns.forEach((f) => f());
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  onLive("projects.changed", (e) => (lists.delete(String(e.area ?? "")), bump()));
  onLive("live.open", () => (lists.clear(), bump()));
}

/** The Bereich's projects (null while loading). */
export function useProjects(area: string) {
  wire();
  const [, setN] = useState(0);
  useEffect(() => {
    const f = () => setN((n) => n + 1);
    fns.add(f);
    return () => void fns.delete(f);
  }, []);
  const hit = lists.get(area);
  useEffect(() => {
    if (!area || lists.has(area)) return;
    let live = true;
    get<{ projects: Project[]; vault: string | null; vaultWant: string }>(`/api/projects?area=${encodeURIComponent(area)}`)
      .then((d) => live && (lists.set(area, d), last.set(area, d), bump()))
      .catch(() => live && (lists.set(area, { projects: [], vault: null, vaultWant: "" }), bump()));
    return () => void (live = false);
  }, [area, hit]);
  return area ? (hit ?? last.get(area) ?? null) : { projects: [] as Project[], vault: null, vaultWant: "" };
}

export const createProject = (area: string, name: string) => post<Project>("/api/projects", { area, name }).then((p) => (lists.delete(area), bump(), p));

/** Closes a project (front matter in its context.md, one commit in /ops) or, with false, opens it again. */
export const closeProject = (area: string, id: string, closed = true) => post<Project>(`/api/projects/${closed ? "close" : "reopen"}`, { area, id }).then((p) => (lists.delete(area), bump(), p));

/** What a picker offers: the open projects, plus a closed one that is already chosen (so it still shows). */
export const pickable = (projects: Project[], current?: string | null) => projects.filter((p) => !p.closed || p.id === current);

/** Files in the Bereich's folder (or one project's) that are not notes, newest first. */
export function useDocuments(area: string, project: string | null) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  useEffect(() => {
    if (!area) return setDocs(null);
    let live = true;
    const load = () =>
      get<{ documents: Doc[] }>(`/api/documents?area=${encodeURIComponent(area)}${project ? `&project=${encodeURIComponent(project)}` : ""}`)
        .then((d) => live && setDocs(d.documents))
        .catch(() => live && setDocs([]));
    load();
    const off = onLive("projects.changed", load);
    return () => ((live = false), off?.());
  }, [area, project]);
  return docs;
}

export const fileUrl = (path: string) => `/api/vault/file?path=${encodeURIComponent(path)}`;

/** A fact Jeff remembered in the Bereich's memory folder; `project` from its front matter (null = the Bereich's own). */
export type Fact = { title: string; hook: string | null; path: string; project: string | null; date: number | null };

/** The Bereich's facts (null while loading). Reloads when the vault changes (projects.changed). */
export function useFacts(area: string) {
  const [facts, setFacts] = useState<Fact[] | null>(null);
  useEffect(() => {
    if (!area) return setFacts([]);
    let live = true;
    const load = () =>
      get<{ facts: Fact[] }>(`/api/facts?area=${encodeURIComponent(area)}`)
        .then((d) => live && setFacts(d.facts))
        .catch(() => live && setFacts([]));
    load();
    const off = onLive("projects.changed", load);
    return () => ((live = false), off?.());
  }, [area]);
  return facts;
}

/** A project's page as the right column shows it: Ziel, Stand, Regeln (or the page's beginning), the path of its
 *  context.md and the facts filed for it. `empty`: still the template. */
export type ProjectPage = { path: string; goal: string | null; state: string | null; rules: string | null; intro: string | null; empty: boolean; facts: Fact[] };

export function useProjectPage(area: string, id: string | null) {
  const [page, setPage] = useState<ProjectPage | null | false>(null);
  useEffect(() => {
    if (!area || !id) return setPage(null);
    let live = true;
    setPage(null);
    const load = () =>
      get<ProjectPage>(`/api/projects/page?area=${encodeURIComponent(area)}&id=${encodeURIComponent(id)}`)
        .then((d) => live && setPage(d))
        .catch(() => live && setPage(false));
    load();
    const off = onLive("projects.changed", load);
    return () => ((live = false), off?.());
  }, [area, id]);
  return page;
}

export { AUTO_PROJECT } from "./autoProject.ts";

/** The project's settings (server/projects/coordinator.ts saveSettings): the coordinator on or off and how many of its
 *  sessions run at once. Turning it off while tasks wait needs Alex's choice: start them now or drop them. */
export const saveProjectSettings = (area: string, id: string, o: { coordinator?: boolean; parallel?: number; waiting?: "start" | "drop" }) =>
  post<Project>("/api/projects/settings", { area, id, ...o }).then((p) => (lists.delete(area), bump(), p));

/** A task the coordinator handed out that waits for room (its limit). */
export type Waiting = { id: string; area: string; project: string; caller: string; title: string; prompt: string; runner: "t3" | "hermes"; createdAt: number };
export type CoordState = { session: string | null; on: boolean; parallel: number; running: number; waiting: Waiting[] };

/** The coordinator of a project: its conversation (null before Alex's first message) and what waits. */
export function useCoordinator(area: string, project: string | null) {
  const [st, setSt] = useState<CoordState | null>(null);
  useEffect(() => {
    if (!area || !project) return setSt(null);
    let live = true;
    const load = () =>
      get<CoordState>(`/api/projects/coordinator?area=${encodeURIComponent(area)}&project=${encodeURIComponent(project)}`)
        .then((d) => live && setSt(d))
        .catch(() => live && setSt(null));
    load();
    const offs = [onLive("coordinator.changed", (e) => e.area === area && e.project === project && load()), onLive("projects.changed", load), onLive("live.open", load)];
    return () => ((live = false), offs.forEach((f) => f?.()));
  }, [area, project]);
  return st;
}

/** Alex's message to the coordinator; the first one makes the conversation. */
export const askCoordinator = (area: string, project: string, text: string, files?: unknown[]) => post<{ session: string }>("/api/projects/coordinator/send", { area, project, text, ...(files?.length ? { files } : {}) });
export const removeWaiting = (id: string) => post<{ ok: boolean }>("/api/projects/coordinator/remove", { id });

export { isActiveCoordinator } from "./coordinator.ts";
