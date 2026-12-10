// Projekte inside a Bereich (server/projects): the folders with a context.md in the Bereich's vault folder.
// Plus the Bereich's (or project's) documents: files there that are not notes.
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

/** `closed`: when Alex closed it (Abschließen), else null. A closed project keeps its folder, sessions and meetings;
 *  it only leaves the Bereich's list (folded under "Abgeschlossen") and the project pickers. */
export type Project = { id: string; area: string; name: string; path: string; aliases: string[]; people: string[]; updated: number; closed: number | null };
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
