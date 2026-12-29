// Projekte inside a Bereich (server/projects): the folders with a context.md in the Bereich's vault folder.
// Plus the Bereich's (or project's) documents: files there that are not notes.
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

/** `closed`: when Alex closed it (Abschließen), else null. A closed project keeps its folder, sessions and meetings;
 *  it only leaves the Bereich's list (folded under "Abgeschlossen") and the project pickers. */
export type Project = { id: string; area: string; name: string; path: string; aliases: string[]; people: string[]; updated: number; closed: number | null; /** first line of its context.md's "## Ziel" */ goal?: string | null; /** Koordinator on (Einstellungen; server/projects/coordinator.ts) */ coordinator?: boolean; /** "Sessions gleichzeitig", 1–5 */ parallel?: number };
/** `path` inside the vaults (for /api/vault/file), `file` the full path an agent on mini1 can read. */
export type Doc = { path: string; file?: string; name: string; updated: number; size: number; project: string | null };

type List = { projects: Project[]; vault: string | null; vaultWant: string };
const lists = new Map<string, List>();
// The last list per Bereich, shown while a changed one loads again (so nothing built on it blinks away). Kept on the
// device too: a page loaded fresh knows at once which project has its coordinator on and shows its view and column
// straight away, not first the plain project (Alex, 23 Dec).
const last = new Map<string, List>();
const KEEP = "jeff.projects.";
function remembered(area: string): List | undefined {
  if (last.has(area)) return last.get(area);
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEEP + area);
    const l = raw ? (JSON.parse(raw) as List) : undefined;
    if (l && Array.isArray(l.projects)) return last.set(area, l), l;
  } catch {
    /* nothing kept */
  }
  return undefined;
}
function keep(area: string, l: List) {
  last.set(area, l);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEEP + area, JSON.stringify(l));
  } catch {
    /* not kept */
  }
}
const fns = new Set<() => void>();
const bump = () => fns.forEach((f) => f());
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  onLive("projects.changed", (e) => (forget(String(e.area ?? "")), bump()));
  onLive("live.open", () => (lists.clear(), loading.clear(), bump()));
}
const forget = (area: string) => (lists.delete(area), loading.delete(area));
// One request per Bereich at a time, shared by every hook and menu that asks.
const loading = new Map<string, Promise<List>>();
function load(area: string) {
  const had = loading.get(area);
  if (had) return had;
  const p: Promise<List> = get<List>(`/api/projects?area=${encodeURIComponent(area)}`)
    .catch(() => ({ projects: [] as Project[], vault: null, vaultWant: "" }))
    .then((d) => {
      if (loading.get(area) === p) loading.delete(area), lists.set(area, d), keep(area, d), bump();
      return d;
    });
  loading.set(area, p);
  return p;
}
const NONE: List = { projects: [], vault: null, vaultWant: "" };

/** The Bereich's projects (null while loading). */
export function useProjects(area: string) {
  wire();
  const [, setN] = useState(0);
  useEffect(() => onProjects(() => setN((n) => n + 1)), []);
  const hit = lists.get(area);
  useEffect(() => {
    if (area && !lists.has(area)) void load(area);
  }, [area, hit]);
  return area ? (hit ?? remembered(area) ?? null) : NONE;
}

/** The projects of several Bereiche at once (the navbar's menu, the tree): what is known now, loaded where it is missing. */
export function useProjectsOf(areas: string[]): (area: string) => Project[] | null {
  wire();
  const [, setN] = useState(0);
  useEffect(() => onProjects(() => setN((n) => n + 1)), []);
  useEffect(() => {
    for (const a of areas) if (a && !lists.has(a)) void load(a);
  });
  return (a) => (a ? (lists.get(a) ?? remembered(a))?.projects ?? null : null);
}

/** The same outside React (a session's menu, built on a click): what is known now (null while loading), and it
 *  asks the server once when the list is missing; `onProjects` says when it arrived. */
export function projectsNow(area: string): List | null {
  if (!area) return NONE;
  wire();
  if (!lists.has(area)) void load(area);
  return lists.get(area) ?? remembered(area) ?? null;
}
/** Calls `fn` whenever a Bereich's project list changed or arrived; gives the unsubscribe. */
export function onProjects(fn: () => void) {
  wire();
  fns.add(fn);
  return () => void fns.delete(fn);
}

export const createProject = (area: string, name: string) => post<Project>("/api/projects", { area, name }).then((p) => (forget(area), bump(), p));

/** Closes a project (front matter in its context.md, one commit in /ops) or, with false, opens it again. */
export const closeProject = (area: string, id: string, closed = true) => post<Project>(`/api/projects/${closed ? "close" : "reopen"}`, { area, id }).then((p) => (put(p), forget(area), bump(), p));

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
  post<Project>("/api/projects/settings", { area, id, ...o }).then((p) => (put(p), forget(area), bump(), p));

/** Puts a project as the server just answered it into what is shown, so nothing falls back to the old value while
 *  the list loads again (a load already under way was started before the change and is dropped by forget). */
function put(p: Project) {
  const l = lists.get(p.area);
  if (l) lists.set(p.area, { ...l, projects: l.projects.map((x) => (x.id === p.id ? p : x)) });
  const k = remembered(p.area);
  if (k) keep(p.area, { ...k, projects: k.projects.map((x) => (x.id === p.id ? p : x)) });
}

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

export { coordinated, isActiveCoordinator } from "./coordinator.ts";

/** A Claude artifact found in the answers of a project's sessions (server/projects/artifacts.ts): each once, with
 *  the session it came from; `at` its time (ms). */
export type ProjectArtifact = { id: string; url: string; title: string; kind: string; updated: string; session: string; sessionTitle: string; at: number };

/** The project's artifacts, newest first (null while loading). `stamp`: when something in the project last changed
 *  (its sessions' newest activity); a change asks again (the server reads only the sessions that changed). */
export function useArtifacts(area: string, project: string | null, stamp = 0) {
  const [list, setList] = useState<ProjectArtifact[] | null>(null);
  useEffect(() => setList(null), [area, project]);
  useEffect(() => {
    if (!area || !project) return;
    let live = true;
    get<{ artifacts: ProjectArtifact[] }>(`/api/projects/artifacts?area=${encodeURIComponent(area)}&project=${encodeURIComponent(project)}`)
      .then((d) => live && setList(d.artifacts))
      .catch(() => live && setList((x) => x ?? []));
    return () => void (live = false);
  }, [area, project, stamp]);
  return list;
}

/** One session's own artifacts, newest first (not its Unter-Sessions'; also without a Bereich or project); null while
 *  loading. `stamp` as above. */
export function useSessionArtifacts(id: string | null, stamp = 0) {
  const [list, setList] = useState<ProjectArtifact[] | null>(null);
  useEffect(() => setList(null), [id]);
  useEffect(() => {
    if (!id) return;
    let live = true;
    get<{ artifacts: ProjectArtifact[] }>(`/api/projects/artifacts/session?id=${encodeURIComponent(id)}`)
      .then((d) => live && setList(d.artifacts ?? []))
      .catch(() => live && setList((x) => x ?? []));
    return () => void (live = false);
  }, [id, stamp]);
  return list;
}
