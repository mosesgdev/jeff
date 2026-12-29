// A project's Claude artifacts (Alex, 23 Dec: "Wo ist meine Sidebar mit Projektkontext, Artefakten und Sessions?"):
// every artifact the agents of the project's sessions published in their answers (the coordinator, its Unter-Sessions
// and every other session of the project that is not archived), found with the chat's own recognition
// (web/src/lib/answer.ts splitAnswer: ::artifact lines and lines that are only a claude.ai artifact link). Each one
// once, the newest first, with the session it came from.
// A session's answers are read only when it changed since the last read (its stateAt/updatedAt): what was found is
// kept per session in data/project-artifacts.json, so opening the project reads nothing again.
// Hermes sessions: every answer in its state.db, also those from before a compaction (server/hermes/stored.ts); its
// gateway gives only what the model still sees. Entries read that way are marked "stored"; an older entry is read once more.
// T3 sessions: the agent on the MacBook searches every answer in full and gives only what it found (GET
// /sessions/artifacts). An agent older than that does not know the way: then, silently, its last turns are read as
// before, the entry is marked "turns", and it is tried the full way again (at most every 5 minutes) until the agent
// knows it: then it is read once more, even unchanged, and after that only when it changed.
import { need, route } from "../core/http.ts";
import { JsonFile } from "../core/state.ts";
import { storedAnswers } from "../hermes/stored.ts";
import { answersComplete, answersOf, harnessArtifacts, sessionList } from "../sessions/index.ts";
import type { SessionRecord } from "../sessions/types.ts";
import { UNTITLED } from "../../web/src/lib/answer.ts";
import { artifactsIn, type Found } from "../../web/src/lib/answerArtifacts.ts";

export { artifactsIn, type Found };
export type ProjectArtifact = Omit<Found, "n"> & { session: string; sessionTitle: string; at: number };

/** `via`: "stored" when every answer in Hermes' state.db was searched, "full" when every answer the harness gives was
 *  (the T3 agent's own search; Hermes' gateway, which leaves out what it compacted), "turns" when only
 *  what an older T3 agent gives (its last 20 turns, each cut at 1,500 characters). Entries from before had none. */
type Kept = { stamp: number; found: Found[]; via?: "stored" | "full" | "turns" };
const kept = new JsonFile<{ bySession: Record<string, Kept> }>("project-artifacts.json", { bySession: {} });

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
/** Tests: as if the 5 minutes since the last try of the full way had passed. */
export const _forgetTries = () => triedFull.clear();
/** How many sessions were read from their harness so far (tests). */
export const _reads = () => readCount;

const UPGRADE_EVERY = 5 * 60_000;
/** When a "turns" entry last tried the full way (in memory: after a server restart it tries again at once). */
const triedFull = new Map<string, number>();

async function readSession(s: SessionRecord, stale: boolean): Promise<Kept | null> {
  const stamp = stampOf(s);
  if (answersComplete(s.id)) {
    const said = storedAnswers(s.native, s.profile);
    if (said) return { stamp, found: artifactsIn(said), via: "stored" };
    triedFull.set(s.id, Date.now());
  }
  const found = await harnessArtifacts(s.id);
  if (found) return { stamp, found, via: "full" };
  if (found === null && !answersComplete(s.id)) triedFull.set(s.id, Date.now());
  if (!stale) return null;
  return { stamp, found: artifactsIn(await answersOf(s.id)), via: answersComplete(s.id) ? "full" : "turns" };
}

function refresh(s: SessionRecord, timeout: number): Promise<void> {
  const k = kept.value.bySession[s.id];
  const stale = k?.stamp !== stampOf(s);
  const upgrade = !stale && k!.via !== (answersComplete(s.id) ? "stored" : "full") && Date.now() - (triedFull.get(s.id) ?? 0) >= UPGRADE_EVERY;
  if (!stale && !upgrade) return Promise.resolve();
  const had = reading.get(s.id);
  if (had) return had;
  readCount++;
  const p = Promise.race([readSession(s, stale), new Promise<never>((_, bad) => setTimeout(() => bad(new Error("timeout")), timeout).unref?.())])
    .then((got) => {
      if (got) kept.update((v) => (v.bySession[s.id] = got));
    })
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
  return collect(sessionsOf(sessionList(), area, project), o.timeout);
}

/** One session's own artifacts (Alex, 29 Dec: the tab beside a session): not its Unter-Sessions', and the same for a
 *  session without a project or Bereich. */
export async function sessionArtifacts(id: string, o: { timeout?: number } = {}): Promise<ProjectArtifact[]> {
  return collect(sessionList().filter((s) => s.id === id), o.timeout);
}

async function collect(ss: SessionRecord[], timeout = 8000): Promise<ProjectArtifact[]> {
  await inTurns(ss, 4, timeout);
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
  route("GET", "/api/projects/artifacts/session", async (req) => ({ artifacts: await sessionArtifacts(need(req.query.get("id"), "id")) }));
}
