// The narrow session list beside an open session (Split.tsx, .rd-split-l), Alex 15 Dec: the same order and status
// logic as Jeff's main view (lib/homeStatus.ts), but dense. Groups (Bereiche on Jeff's page, projects in a
// Bereich) with a small head; every row one line (CSS ellipsis, full title in the tooltip), 32px; at the end only
// a mark: amber dot = braucht dich, blue ring = läuft, small green dot = neu, nothing for an opened one, no words. Children: only waiting or running
// ones show (indented, 13px); finished ones fold into "+N" at their parent. The open session shows with all its
// children. What is done (Erledigt, archived, old) is one line "N erledigt" at the end; opening alone never moves a session there.
// Erledigt moves it there at once, also the open one (Alex, 20 Dec); only one opened while already erledigt keeps its row. DESIGN.md "Sessionliste
// schmal". The order freezes while the list is open (lib/stableOrder.ts, "Sessionliste: Ordnung"): opening a
// session, its "neu" going away and live updates change marks in place, never places; a new session comes in at
// the top of its group. It sorts again the next time the split view opens.
import { Fragment, useState } from "react";
import { useHeldOrder, useOpenedOff } from "../../lib/stableOrder.ts";
import { kindOf, ownKind, rank, wordOf, type HomeKind } from "../../lib/homeStatus.ts";
import { activeOf, btwTitle } from "../../lib/sessionOrder.ts";
import type { Session } from "../../lib/sessions.ts";
import { CallMark, Spinner } from "../ui.tsx";
import { ServerTag } from "./ServerBadge.tsx";
import { Clip } from "../Clip.tsx";

/** `color`: a Bereich group's colour (Jeff's page), a dot before its name; project groups have none. */
export type NarrowGroup = { key: string; name: string | null; color?: string; sessions: Session[] };

function Mark({ kind }: { kind: HomeKind }) {
  if (kind.k === "off" || kind.k === "rest" || kind.k === "seen") return <span className="nl-mark" aria-hidden />;
  const word = kind.k === "neu" ? "neu" : wordOf(kind);
  return (
    // keyed by the kind: a status change in place swaps the mark with a short fade (views.css .nl-mark > *)
    <span key={kind.k} className={"nl-mark " + kind.k} role="img" aria-label={word}>
      {kind.k === "run" ? <Spinner size={12} /> : <i />}
    </span>
  );
}

/** `tip`: the row's tooltip (title and when it was last active). */
export function NarrowList({ groups, all, open, onOpen, onMenu, tip }: { groups: NarrowGroup[]; all: Session[]; open?: string | null; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void; tip: (title: string, ms: number) => string }) {
  const [unfold, setUnfold] = useState<Record<string, boolean>>({});
  const [showDone, setShowDone] = useState(false);
  // Mounted for as long as the split view is open (Bereich keeps it across sessions): the whole time is one hold.
  const arrange = useHeldOrder(true);
  const now = Date.now();
  const kidsOf = (id: string) => all.filter((k) => k.parent === id && !k.branch && !k.archived).sort((a, b) => a.createdAt - b.createdAt);
  // The open session's parent (it shows under it, unfolded).
  const openS = all.find((s) => s.id === open);
  const openParent = openS?.parent ?? null;
  const openTop = openParent ? all.find((s) => s.id === openParent) : openS;
  // Erledigt takes the row away at once; only a session that was already erledigt when it opened keeps it.
  const keepTop = useOpenedOff(open, openTop ? kindOf(openTop, kidsOf(openTop.id), now).k === "off" : undefined);
  const keepKid = useOpenedOff(open, openParent && openS ? ownKind(openS, now).k === "off" : undefined);
  let done: Session[] = [];
  const shown = groups
    .map((g) => {
      const rows = g.sessions
        .map((s) => ({ s, kind: kindOf(s, kidsOf(s.id), now) }))
        .filter((r) => {
          const keep = r.kind.k !== "off" || (keepTop && r.s.id === openTop?.id);
          if (!keep) done.push(r.s);
          return keep;
        })
        .sort((a, b) => rank(a.kind) - rank(b.kind) || activeOf(b.s) - activeOf(a.s));
      return { ...g, rows: arrange(`r:${g.key}`, rows, (r) => r.s.id), waits: rows.some((r) => r.kind.k === "need"), last: Math.max(0, ...rows.map((r) => activeOf(r.s))) };
    })
    .filter((g) => g.rows.length)
    // as on the main view: groups with something waiting first, then by last activity
    .sort((a, b) => Number(b.waits) - Number(a.waits) || b.last - a.last);
  const shownHeld = arrange("groups", shown, (g) => g.key);
  done = arrange("done", done.sort((a, b) => activeOf(b) - activeOf(a)), (s) => s.id);
  const row = (s: Session, kind: HomeKind, kid = false, extra?: React.ReactNode) => {
    const t = btwTitle(s);
    return (
      <div key={s.id} data-id={s.id} className={"nl-row" + (kid ? " kid" : "") + (kind.k === "need" ? " w" : "") + (s.id === open ? " on" : "")}>
        <button type="button" className="nl-main" aria-current={s.id === open || undefined} onClick={() => onOpen(s.id)} onContextMenu={(e) => onMenu(e, s)} title={tip(t.title, activeOf(s))}>
          {t.btw && <span className="rd-btw-tag">btw</span>}
          <CallMark s={s} size={12} />
          <Clip className="nl-t" text={t.title} />
          <ServerTag s={s} />
        </button>
        {extra}
        <Mark kind={kind} />
      </div>
    );
  };
  const tree = (s: Session, kind: HomeKind) => {
    const kids = kidsOf(s.id);
    const always = (k: Session) => ["need", "run"].includes(ownKind(k, now).k) || (k.id === open && (keepKid || ownKind(k, now).k !== "off"));
    const isOpen = unfold[s.id] || s.id === open;
    const visible = isOpen ? kids : kids.filter(always);
    const folded = kids.length - kids.filter(always).length;
    const more =
      folded > 0 ? (
        <button type="button" className="nl-fold" aria-expanded={isOpen} title={isOpen ? "Fertige Unter-Sessions zuklappen" : `${folded} fertige Unter-Session${folded === 1 ? "" : "s"} zeigen`} onClick={() => setUnfold((u) => ({ ...u, [s.id]: !isOpen }))}>
          {isOpen ? "−" : `+${folded}`}
        </button>
      ) : null;
    return (
      <Fragment key={s.id}>
        {row(s, kind, false, more)}
        {visible.map((k) => row(k, ownKind(k, now), true))}
      </Fragment>
    );
  };
  return (
    <div className="nl">
      {shownHeld.map((g) => (
        <section key={g.key} className="nl-g" aria-label={g.name ?? undefined}>
          {g.name && (
            <h3 className="nl-h">
              {g.color && <i className="nl-dot" style={{ background: g.color }} aria-hidden />}
              <span className="rd-tr">{g.name}</span>
            </h3>
          )}
          {g.rows.map((r) => tree(r.s, r.kind))}
        </section>
      ))}
      {!shownHeld.length && <p className="nl-empty">Hier wartet gerade nichts.</p>}
      {done.length > 0 && (
        <>
          <button type="button" className="nl-done" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {done.length} erledigt
          </button>
          {showDone && done.map((s) => row(s, ownKind(s, now)))}
        </>
      )}
    </div>
  );
}
