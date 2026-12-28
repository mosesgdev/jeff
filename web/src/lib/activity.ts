// What the agents did on every Mac (server/activity): recent sessions of a Bereich, one session's messages,
// and the full-text search over all of them.
import { useEffect, useState } from "react";
import { get } from "./api.ts";

export type ActSession = { key: string; machine: string; harness: string; source: string; bereich: string; title: string; first: string; started: number; ended: number; msgs: number; tools: number };
export type ActHit = ActSession & { role: string; at: number; snippet: string; hits: number; /** a "Jeff fragen" chat: opens as a session (server/asks) */ ask?: string };
export type ActDetail = { session: ActSession & { cwd?: string }; messages: { role: string; ts: number; text: string }[]; skipped: number };

const MACHINES: Record<string, string> = { macbook: "MacBook", mini1: "Mini 1", mini2: "Mini 2" };
const HARNESS: Record<string, string> = { claude: "Claude Code", codex: "Codex", hermes: "Jeff" };
/** "Claude Code · MacBook" */
export const actWhere = (s: { harness: string; machine: string }) => `${HARNESS[s.harness] ?? s.harness} · ${MACHINES[s.machine] ?? s.machine}`;

/** Recent sessions of a Bereich ("" = all); with a query, the search hits instead (debounced). */
export function useActivity(area: string, q: string): { list: (ActSession | ActHit)[]; loading: boolean } | null {
  const [v, setV] = useState<{ list: (ActSession | ActHit)[]; loading: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    const query = q.trim();
    setV((p) => (p ? { ...p, loading: true } : p));
    const t = setTimeout(
      () => {
        const url = query ? `/api/search?q=${encodeURIComponent(query)}&area=${encodeURIComponent(area)}&limit=20` : `/api/activity?area=${encodeURIComponent(area)}&days=14&limit=30`;
        get<{ sessions?: ActSession[]; hits?: ActHit[] }>(url).then(
          (d) => live && setV({ list: d.hits ?? d.sessions ?? [], loading: false }),
          () => live && setV((p) => (p ? { ...p, loading: false } : p)),
        );
      },
      query ? 250 : 0,
    );
    return () => ((live = false), clearTimeout(t));
  }, [area, q]);
  return v;
}

export const readActivity = (key: string) => get<ActDetail>(`/api/activity/session?key=${encodeURIComponent(key)}`);
