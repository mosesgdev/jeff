// A dev or preview server a session left running (a Hermes background worker that listens on a port, server/
// sessions/workers.ts classify). Alex, 21 Dec: it never makes the session "läuft" (no spinner, no "Denkt nach",
// no composer stop); it shows quietly as "Server läuft · <port>" with its own stop button, in the session's
// header and side panel, and as a small port tag on its list row.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import type { Session } from "../../lib/sessions.ts";
import type { CtxItem } from "../ContextMenu.tsx";
import { info } from "../eingang/store.ts";
import { cx } from "../ui.tsx";

export type SessionWorker = NonNullable<Session["workers"]>[number];

/** The servers a session left running. */
export const serversOf = (s?: Session | null): SessionWorker[] => (s?.workers ?? []).filter((w) => w.server);
/** The batch workers: the only ones that count as the session working. */
export const busyWorkersOf = (s?: Session | null): SessionWorker[] => (s?.workers ?? []).filter((w) => !w.server);
/** What it serves: its port, else the worker's label. */
export const serverWhat = (w: SessionWorker) => (w.port ? String(w.port) : w.label);

export function stopWorker(sid: string, proc: string) {
  return post(`/api/sessions/${encodeURIComponent(sid)}/workers/${encodeURIComponent(proc)}/stop`);
}

/** One running server. Wide: a pill "● Server läuft · 4480" with its stop inside. Short (the narrow head beside a
 *  pane): one pill button "● 4480" (the port drops away first when the head gets tighter), its stop in a menu, so
 *  there are never two tiny targets side by side. */
export function ServerBadge({ sid, w, short, menu }: { sid: string; w: SessionWorker; short?: boolean; menu?: (el: HTMLElement, items: CtxItem[]) => void }) {
  const [stopping, setStopping] = useState(false);
  const what = serverWhat(w);
  const stop = () => {
    setStopping(true);
    stopWorker(sid, w.id).then(
      () => info(`Server ${what} gestoppt.`),
      (err: Error) => (setStopping(false), info(err.message)),
    );
  };
  if (short && menu)
    return (
      <button
        type="button"
        className={cx("rd-srv", "short", stopping && "stopping")}
        aria-label={`Server läuft · ${what}`}
        aria-haspopup="menu"
        data-tip={`Server läuft · ${w.port ? `${w.port} · ${w.label}` : what}`}
        disabled={stopping}
        onClick={(e) => menu(e.currentTarget, [{ icon: "stop", label: `Server ${what} stoppen`, run: stop }])}
      >
        <i className="rd-srv-dot" aria-hidden />
        <span className="rd-srv-t">{what}</span>
      </button>
    );
  return (
    <span className={cx("rd-srv", stopping && "stopping")} data-tip={w.port ? w.label : undefined}>
      <i className="rd-srv-dot" aria-hidden />
      <span className="rd-srv-t">{`Server läuft · ${what}`}</span>
      <button
        type="button"
        className="rd-srv-x"
        aria-label={`Server ${what} stoppen`}
        data-tip="Server stoppen"
        disabled={stopping}
        onClick={(e) => (e.stopPropagation(), stop())}
      >
        <i className="rd-srv-sq" aria-hidden />
      </button>
    </span>
  );
}

/** The list row's quiet tag: the port(s) a session's servers listen on. */
export function ServerTag({ s }: { s: Session }) {
  const sv = serversOf(s);
  if (!sv.length) return null;
  const what = sv.map(serverWhat).join(", ");
  return (
    <span className="rd-srv-tag" aria-label={`Server läuft: ${what}`} title={`Server läuft · ${what}`}>
      <i className="rd-srv-dot" aria-hidden />
      {sv.every((w) => w.port) ? what : "Server"}
    </span>
  );
}
