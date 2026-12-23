// A project's Claude artifacts (Alex, 23 Dec: "Wo ist meine Sidebar mit Projektkontext, Artefakten und Sessions?"):
// every artifact the agents of the project's sessions published in their answers (the coordinator, its Unter-Sessions
// and every other session of the project that is not archived), found with the chat's own recognition
// (web/src/lib/answer.ts splitAnswer: ::artifact lines and lines that are only a claude.ai artifact link). Each one
// once, the newest first, with the session it came from.
// A session's answers are read only when it changed since the last read (its stateAt/updatedAt): what was found is
// kept per session in data/project-artifacts.json, so opening the project reads nothing again.
import { need, route } from "../core/http.ts";
import { JsonFile } from "../core/state.ts";
import { answersOf, sessionList } from "../sessions/index.ts";
import type { SessionRecord } from "../sessions/types.ts";
import { splitAnswer, UNTITLED } from "../../web/src/lib/answer.ts";

export type Found = { id: string; url: string; title: string; kind: string; updated: string; /** order within its session: the later, the newer */ n: number };
export type ProjectArtifact = Omit<Found, "n"> & { session: string; sessionTitle: string; at: number };

type Kept = { stamp: number; found: Found[] };
const kept = new JsonFile<{ bySession: Record<string, Kept> }>("project-artifacts.json", { bySession: {} });

/** The artifacts in a session's answers, each once: its first link stands, a later ::artifact may give it its title,
 *  kind and time; `n` is where it last came up. Pure. */
export function artifactsIn(answers: string[]): Found[] {
  const by = new Map<string, Found>();
  let n = 0;
  for (const text of answers)
    for (const b of splitAnswer(text)) {
      if (b.k !== "artifact") continue;
      n++;
      const had = by.get(b.a.id);
      if (!had) by.set(b.a.id, { id: b.a.id, url: b.a.url, title: b.a.title, kind: b.a.kind, updated: b.a.updated, n });
      else {
        if (had.title === UNTITLED && b.a.title !== UNTITLED) had.title = b.a.title;
        had.kind ||= b.a.kind;
        if (b.a.updated && b.a.updated > had.updated) had.updated = b.a.updated;
        had.n = n;
      }
    }
  return [...by.values()];
}

const stampOf = (s: SessionRecord) => Math.max(s.stateAt ?? 0, s.updatedAt ?? 0);

/** The project's sessions that count: not archived, in the project, or below one of them (an Unter-Session). */
export function sessionsOf(all: SessionRecord[], area: string, project: string): SessionRecord[] {
  const live = all.filter((s) => !s.archived && (s.area ?? "") === area);
  const inProject = new Set(live.filter((s) => s.project === project || s.coordinator === project).map((s) => s.id));
  const byId = new Map(live.map((s) => [s.id, s]));
  const below = (s: SessionRecord) => {
    for (let p = s.parent, i = 0; p && i < 20; p = byId.get(p)?.parent, i++) if (inProject.has(p)) return true;
    return false;
  };
  return live.filter((s) => inProject.has(s.id) || below(s));
}

const reading = new Map<string, Promise<void>>();
let readCount = 0;
/** How many sessions were read from their harness so far (tests). */
export const _reads = () => readCount;

function refresh(s: SessionRecord, timeout: number): Promise<void> {
  const stamp = stampOf(s);
  if (kept.value.bySession[s.id]?.stamp === stamp) return Promise.resolve();
  const had = reading.get(s.id);
  if (had) return had;
  readCount++;
  const p = Promise.race([answersOf(s.id), new Promise<never>((_, bad) => setTimeout(() => bad(new Error("timeout")), timeout).unref?.())])
    .then((answers) => kept.update((v) => (v.bySession[s.id] = { stamp, found: artifactsIn(answers) })))
    .catch(() => {
      /* not reachable now: what was found before stays, the next open tries again */
    })
    .finally(() => reading.delete(s.id));
  reading.set(s.id, p);
  return p;
}

/** At most `limit` sessions read at the same time. */
async function inTurns(list: SessionRecord[], limit: number, timeout: number) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) await refresh(list[i++], timeout);
  }));
}

export async function projectArtifacts(area: string, project: string, o: { timeout?: number } = {}): Promise<ProjectArtifact[]> {
  const ss = sessionsOf(sessionList(), area, project);
  await inTurns(ss, 4, o.timeout ?? 8000);
  const by = new Map<string, ProjectArtifact>();
  for (const s of ss) {
    const k = kept.value.bySession[s.id];
    if (!k) continue;
    const base = stampOf(s) || s.createdAt;
    for (const f of k.found) {
      const t = f.updated ? Date.parse(f.updated) : base - (k.found.length - f.n);
      const a: ProjectArtifact = { id: f.id, url: f.url, title: f.title, kind: f.kind, updated: f.updated, session: s.id, sessionTitle: s.title, at: t };
      const had = by.get(f.id);
      if (!had) by.set(f.id, a);
      else {
        const newer = a.at > had.at ? a : had;
        const title = newer.title !== UNTITLED ? newer.title : had.title !== UNTITLED ? had.title : a.title;
        by.set(f.id, { ...newer, title, kind: newer.kind || had.kind || a.kind });
      }
    }
  }
  return [...by.values()].sort((a, b) => b.at - a.at);
}

export function artifactRoutes() {
  route("GET", "/api/projects/artifacts", async (req) => ({ artifacts: await projectArtifacts(need(req.query.get("area"), "area"), need(req.query.get("project"), "project")) }));
}
