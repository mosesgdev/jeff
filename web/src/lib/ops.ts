// What the agents filed into /ops (server/ops): new facts per day for the Eingang's digest, and the
// proposals that wait for Alex. Reloaded when the repo changes (ops.changed).
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type LearnedFact = { path: string; bereich: string; area: string | null; title: string; description: string; type: string; writer: string; source: string; commit: string; at: number; update: boolean };
export type LearnedDay = { day: string; at: number; facts: LearnedFact[] };
export type OpsProposal = { path: string; bereich: string; area: string | null; title: string; description: string; writer: string; source: string; text: string; at: number };
export type Learned = { days: LearnedDay[]; proposals: OpsProposal[] };

const EMPTY: Learned = { days: [], proposals: [] };

export function useLearned(): Learned {
  const [v, setV] = useState<Learned>(EMPTY);
  useEffect(() => {
    let alive = true;
    const load = () => get<Learned>("/api/ops/learned").then((d) => alive && setV(d), () => {});
    load();
    const offs = [onLive("ops.changed", load), onLive("live.open", load)];
    return () => {
      alive = false;
      offs.forEach((f) => f());
    };
  }, []);
  return v;
}

/** Takes one fact back (a new commit; nothing is lost). */
export const revertFact = (f: { path: string; commit: string }) => post("/api/ops/revert", { path: f.path, commit: f.commit });
export const decideProposal = (path: string, accept: boolean) => post("/api/ops/proposal", { path, accept });
