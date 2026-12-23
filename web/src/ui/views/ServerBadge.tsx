// A dev or preview server a session left running (a Hermes background worker that listens on a port, server/
// sessions/workers.ts classify). Alex, 21 Dec: it never makes the session "läuft" (no spinner, no "Denkt nach",
// no composer stop); it shows quietly as "Server läuft · <port>" with its own stop button, in the session's
// header and side panel, and as a small port tag on its list row.
// A watcher (Wächter, Alex 22 Dec: it only waits for something, e.g. until T3 is idle) shows the same way as
// "Wächter läuft im Hintergrund"; its stop asks first ("Wächter stoppen?"), since it may be waiting for a reason.
// Batch workers that hold a session after its turn show one quiet line under the answer (BackgroundLine).
import { useEffect, useRef, useState } from "react";
import { batchWorkersOf, waitersOf } from "../../lib/homeStatus.ts";
import { post } from "../../lib/api.ts";
import type { Session } from "../../lib/sessions.ts";
import type { CtxItem } from "../ContextMenu.tsx";
import { info } from "../eingang/store.ts";
import { cx } from "../ui.tsx";

export type SessionWorker = NonNullable<Session["workers"]>[number];

/** The servers a session left running. */
export const serversOf = (s?: Session | null): SessionWorker[] => (s?.workers ?? []).filter((w) => w.server);
/** The batch workers: the only ones that count as the session working (not servers, not watchers). */
export const busyWorkersOf = batchWorkersOf;
export { waitersOf };
/** What it serves: its port, else the worker's label. */
export const serverWhat = (w: SessionWorker) => (w.port ? String(w.port) : w.label);

export function stopWorker(sid: string, proc: string) {
  return post(`/api/sessions/${encodeURIComponent(sid)}/workers/${encodeURIComponent(proc)}/stop`);
}

/** Stops a server / a watcher and says so; false when it failed. */
export const stopServer = (sid: string, w: SessionWorker) => stopSaid(sid, w, `Server ${serverWhat(w)} gestoppt.`);
export const stopWaiter = (sid: string, w: SessionWorker) => stopSaid(sid, w, "Wächter gestoppt.");
const stopSaid = (sid: string, w: SessionWorker, done: string) =>
  stopWorker(sid, w.id).then(
    () => (info(done), true),
    (err: Error) => (info(err.message), false),
  );

/** One running server. Wide: a pill "● Server läuft · 4480" with its stop inside. Short (the narrow head beside a
 *  pane): one pill button "● 4480" (the port drops away first when the head gets tighter), its stop in a menu, so
 *  there are never two tiny targets side by side. */
export function ServerBadge({ sid, w, short, menu }: { sid: string; w: SessionWorker; short?: boolean; menu?: (el: HTMLElement, items: CtxItem[]) => void }) {
  const [stopping, setStopping] = useState(false);
  const what = serverWhat(w);
  const stop = () => {
    setStopping(true);
    void stopServer(sid, w).then((ok) => ok || setStopping(false));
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

/** A watcher the session left waiting. Wide: "● Wächter läuft im Hintergrund ■"; the stop first asks
 *  ("Wächter stoppen?" with a "Stoppen" button; Escape, a click elsewhere or 5 s take the question back). Short:
 *  one pill "● Wächter", its menu holds "Wächter stoppen" (opening the menu and choosing is the asking). */
export function WaitBadge({ sid, w, short, menu }: { sid: string; w: SessionWorker; short?: boolean; menu?: (el: HTMLElement, items: CtxItem[]) => void }) {
  const [stopping, setStopping] = useState(false);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!asking) return;
    yes.current?.focus();
    const t = window.setTimeout(() => setAsking(false), 5000);
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setAsking(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setAsking(false));
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => (window.clearTimeout(t), document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", esc, true));
  }, [asking]);
  const stop = () => {
    setAsking(false);
    setStopping(true);
    void stopWaiter(sid, w).then((ok) => ok || setStopping(false));
  };
  if (short && menu)
    return (
      <button
        type="button"
        className={cx("rd-srv", "rd-wait", "short", stopping && "stopping")}
        aria-label="Wächter läuft im Hintergrund"
        aria-haspopup="menu"
        data-tip={`Wächter läuft im Hintergrund · ${w.label}`}
        disabled={stopping}
        onClick={(e) => menu(e.currentTarget, [{ icon: "stop", label: "Wächter stoppen", run: stop }])}
      >
        <i className="rd-srv-dot" aria-hidden />
        <span className="rd-srv-t">Wächter</span>
      </button>
    );
  return (
    <span ref={box} className={cx("rd-srv", "rd-wait", asking && "asking", stopping && "stopping")} data-tip={asking ? undefined : w.label} role={asking ? "group" : undefined} aria-label={asking ? "Wächter stoppen?" : undefined}>
      <i className="rd-srv-dot" aria-hidden />
      <span className="rd-srv-t" aria-live="polite">
        {asking ? "Wächter stoppen?" : "Wächter läuft im Hintergrund"}
      </span>
      {asking ? (
        <button ref={yes} type="button" className="rd-srv-yes" onClick={(e) => (e.stopPropagation(), stop())}>
          Stoppen
        </button>
      ) : (
        <button
          type="button"
          className="rd-srv-x"
          aria-label="Wächter stoppen"
          data-tip="Wächter stoppen"
          disabled={stopping}
          onClick={(e) => (e.stopPropagation(), setAsking(true))}
        >
          <i className="rd-srv-sq" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** Batch workers still run after the agent's turn: "Arbeitet im Hintergrund · run_batch.sh 010" (one quiet line,
 *  no shimmer, no "Denkt nach": that is only for a real turn). */
export function BackgroundLine({ workers }: { workers: SessionWorker[] }) {
  if (!workers.length) return null;
  const more = workers.length > 1 ? ` + ${workers.length - 1}` : "";
  return (
    <div className="rd-bgline" role="status">
      <i className="rd-srv-dot" aria-hidden />
      <span>Arbeitet im Hintergrund</span>
      <span className="rd-bgline-w" title={workers.map((w) => w.label).join("\n")}>
        {workers[0].label}
        {more}
      </span>
    </div>
  );
}
