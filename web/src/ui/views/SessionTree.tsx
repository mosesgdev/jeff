// The side list beside an open session (DESIGN.md "Hierarchie", Alex 19 Dec): ONE tree, the same on every way in
// (a Bereich, Jeff's page, the Eingang, a notice) and after every switch. Bereich → Projekt → Session → Unter-Session,
// each with its own mark:
//   - Bereich: its swatch or logo and name, a thin line in its colour along the whole block; config order, fixed.
//   - Projekt: a folder in the project's own colour (lib/projectColor.ts) and its name; only when the Bereich has
//     sessions in a project (else the sessions sit right under the Bereich).
//   - Session: one line, title; status as icon AND word at the end (Frage, Freigabe, Braucht dich, läuft, neu).
//   - Unter-Session: indented under its parent with a tree line, a runner badge (T3 / Hermes), 13px.
// Opening a session changes only the highlight, never the structure: nothing unfolds or moves in because it is open.
// A session that is not in sight (folded, erledigt) marks the nearest row that is (its parent, else the Bereich).
// Order freezes while the split view is open (lib/stableOrder.ts); a new session comes in at the top of its group.
import { Fragment, useEffect, useRef, useState } from "react";
import { useHeldOrder } from "../../lib/stableOrder.ts";
import { kindOf, ownKind, rank, wordOf, type HomeKind } from "../../lib/homeStatus.ts";
import { activeOf, btwTitle } from "../../lib/sessionOrder.ts";
import { projectColor } from "../../lib/projectColor.ts";
import { useProjects } from "../../lib/projects.ts";
import type { Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import { Clip } from "../Clip.tsx";
import { Icon, Spinner, Swatch, cx } from "../ui.tsx";

const FOLD_KEY = "jeff.tree.fold";
const loadFold = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}");
  } catch {
    return {};
  }
};

/** Status: icon and word, so it reads without colour (DESIGN.md "Hierarchie"). Opened answers show nothing. */
export function StatusMark({ kind }: { kind: HomeKind }) {
  if (kind.k === "off" || kind.k === "rest" || kind.k === "seen") return <span className="st-s" aria-hidden />;
  const word = kind.k === "neu" ? "neu" : kind.k === "run" ? "läuft" : wordOf(kind);
  return (
    <span key={kind.k} className={"st-s " + kind.k + (kind.k === "need" ? " " + kind.need : "")}>
      {kind.k === "run" ? <Spinner size={11} /> : <i aria-hidden />}
      <span>{word}</span>
    </span>
  );
}

const runner = (s: Session) => (s.harness.startsWith("t3") ? "T3" : "Hermes");

type Props = { all: Session[]; areas: AreaLook[]; open?: string | null; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void; tip: (title: string, ms: number) => string };

export function SessionTree({ all, areas, open, onOpen, onMenu, tip }: Props) {
  const [fold, setFold] = useState<Record<string, boolean>>(loadFold);
  const toggle = (k: string, def: boolean) => {
    const next = { ...fold, [k]: !(fold[k] ?? def) };
    setFold(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    } catch {
      /* private window */
    }
  };
  // Mounted for as long as the split view is open, across Bereiche: the whole time is one hold.
  const arrange = useHeldOrder(true);
  const byId = new Map(all.map((s) => [s.id, s]));
  const nested = (s: Session) => !!s.parent && !s.branch && !!byId.get(s.parent) && !byId.get(s.parent)!.archived;
  const kidsBy = new Map<string, Session[]>();
  for (const k of all) if (k.parent && !k.branch && !k.archived) kidsBy.set(k.parent, [...(kidsBy.get(k.parent) ?? []), k]);
  const kidsOf = (id: string) => (kidsBy.get(id) ?? []).sort((a, b) => a.createdAt - b.createdAt);
  const top = all.filter((s) => !s.archived && !nested(s));
  const blocks = [...areas.filter((a) => a.id), { id: "", name: "Ohne Bereich", color: "#8a8f98", ground: "", groundDark: "" } as AreaLook];
  // Where the open session sits: itself, its parent, its Bereich (for the mark when it is not in sight).
  const openS = open ? byId.get(open) : undefined;
  const openTop = openS && nested(openS) ? byId.get(openS.parent!) : openS;
  // A session opened from elsewhere (the Eingang, a notice, another Bereich) whose row is out of sight scrolls into
  // view; a row already in sight never moves the list (a click in it keeps the scroll, "Sessionliste: Ordnung").
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = nav.current?.closest(".nl-scroll");
    const el = nav.current?.querySelector<HTMLElement>(".st-row.on, .st-row.has-open, .st-a.here > .st-ah");
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) el.scrollIntoView({ block: "center" });
  }, [open]);
  return (
    <nav ref={nav} className="st" aria-label="Sessions" data-side>
      {blocks.map((a) => (
        <AreaBlock key={a.id || "-"} area={a} sessions={top.filter((s) => (s.area ?? "") === a.id || (!a.id && !!s.area && !areas.some((x) => x.id === s.area)))} kidsOf={kidsOf} open={open ?? null} openTop={openTop?.id ?? null} openArea={openTop ? (openTop.area ?? "") : null} arrange={arrange} fold={fold} toggle={toggle} onOpen={onOpen} onMenu={onMenu} tip={tip} />
      ))}
    </nav>
  );
}

type Arrange = ReturnType<typeof useHeldOrder>;

function AreaBlock({ area, sessions, kidsOf, open, openTop, openArea, arrange, fold, toggle, onOpen, onMenu, tip }: { area: AreaLook; sessions: Session[]; kidsOf: (id: string) => Session[]; open: string | null; openTop: string | null; openArea: string | null; arrange: Arrange; fold: Record<string, boolean>; toggle: (k: string, def: boolean) => void; onOpen: (id: string) => void; onMenu: Props["onMenu"]; tip: Props["tip"] }) {
  const pj = useProjects(area.id);
  const now = Date.now();
  const key = area.id || "-";
  const rows = sessions.map((s) => ({ s, kind: kindOf(s, kidsOf(s.id), now) }));
  const live = rows.filter((r) => r.kind.k !== "off").sort((a, b) => rank(a.kind) - rank(b.kind) || activeOf(b.s) - activeOf(a.s));
  const done = arrange(`done:${key}`, rows.filter((r) => r.kind.k === "off").sort((a, b) => activeOf(b.s) - activeOf(a.s)), (r) => r.s.id);
  if (!area.id && !rows.length) return null;
  const name = (id: string) => pj?.projects.find((p) => p.id === id)?.name ?? id.replace(/[-_]+/g, " ");
  // Groups: one per project with live sessions (newest activity first), then the sessions without a project.
  const byP = new Map<string, typeof live>();
  for (const r of live) byP.set(r.s.project ?? "", [...(byP.get(r.s.project ?? "") ?? []), r]);
  const groups = arrange(
    `p:${key}`,
    [...byP.entries()].map(([id, rs]) => ({ id, rs })).sort((a, b) => Number(!a.id) - Number(!b.id) || Math.max(...b.rs.map((r) => activeOf(r.s))) - Math.max(...a.rs.map((r) => activeOf(r.s)))),
    (g) => g.id || "-",
  );
  const withHeads = groups.some((g) => g.id);
  const shut = fold[`a:${key}`] ?? false;
  const showDone = fold[`d:${key}`] ?? false;
  const waits = live.filter((r) => r.kind.k === "need").length;
  const shown = new Set<string>();
  const row = (s: Session, kind: HomeKind, kid?: { last: boolean }, extra?: React.ReactNode) => {
    const t = btwTitle(s);
    shown.add(s.id);
    return (
      <div key={s.id} data-id={s.id} data-side-row="" data-kid={kid ? "" : undefined} className={cx("st-row", kid && "kid", kid?.last && "last", kind.k === "need" && "w", s.id === open && "on", s.id === openTop && s.id !== open && "has-open")}>
        <button type="button" className="st-main" aria-current={s.id === open || undefined} onClick={() => onOpen(s.id)} onContextMenu={(e) => onMenu(e, s)} title={tip(t.title, activeOf(s))}>
          {kid && <span className="st-line" aria-hidden />}
          {kid && <span className={"st-run " + runner(s).toLowerCase()}>{runner(s)}</span>}
          {t.btw && <span className="rd-btw-tag">btw</span>}
          <Clip className="st-t" text={t.title} />
        </button>
        {extra}
        <StatusMark kind={kind} />
      </div>
    );
  };
  const tree = (s: Session, kind: HomeKind) => {
    const kids = kidsOf(s.id).filter((k) => !k.side || ["need", "run"].includes(ownKind(k, now).k));
    // Waiting and running children always show; finished ones fold into "+N" (only Alex unfolds them).
    const always = (k: Session) => ["need", "run"].includes(ownKind(k, now).k);
    const unfolded = fold[`k:${s.id}`] ?? false;
    const visible = arrange(`k:${s.id}`, unfolded ? kids : kids.filter(always), (k) => k.id);
    const folded = kids.length - kids.filter(always).length;
    const more =
      folded > 0 ? (
        <button type="button" className="st-fold" aria-expanded={unfolded} title={unfolded ? "Fertige Unter-Sessions zuklappen" : `${folded} fertige Unter-Session${folded === 1 ? "" : "s"} zeigen`} onClick={() => toggle(`k:${s.id}`, false)}>
          {unfolded ? "−" : `+${folded}`}
        </button>
      ) : null;
    return (
      <Fragment key={s.id}>
        {row(s, kind, undefined, more)}
        {visible.map((k, i) => row(k, ownKind(k, now), { last: i === visible.length - 1 }))}
      </Fragment>
    );
  };
  const body = !shut && (
        <div className="st-ab">
          {groups.map((g) => (
            <div key={g.id || "-"} className="st-p" style={g.id ? ({ "--p": projectColor(g.id) } as React.CSSProperties) : undefined}>
              {withHeads && (
                <div className="st-ph" data-side-head={`p:${key}/${g.id || "-"}`}>
                  {g.id ? <Icon name="folder" size={14} /> : <span className="st-pi" aria-hidden />}
                  <span className="st-pn">{g.id ? name(g.id) : "Ohne Projekt"}</span>
                </div>
              )}
              {arrange(`r:${key}/${g.id || "-"}`, g.rs, (r) => r.s.id).map((r) => tree(r.s, r.kind))}
            </div>
          ))}
          {!live.length && <p className="st-e">Gerade nichts offen.</p>}
          {done.length > 0 && (
            <>
              <button type="button" className="st-done" data-side-head={`d:${key}`} aria-expanded={showDone} onClick={() => toggle(`d:${key}`, false)}>
                {done.length} erledigt
              </button>
              {showDone && done.map((r) => row(r.s, ownKind(r.s, now)))}
            </>
          )}
        </div>
  );
  // The open session is here but not in sight (folded, erledigt): the Bereich's head carries the mark.
  const here = openArea === area.id && !(open && shown.has(open)) && !(openTop && shown.has(openTop));
  return (
    <section className={cx("st-a", here && "here")} style={{ "--a": area.color } as React.CSSProperties} aria-label={area.name}>
      <button type="button" className="st-ah" data-side-head={`a:${key}`} aria-expanded={!shut} onClick={() => toggle(`a:${key}`, false)}>
        {area.id ? <Swatch color={area.color} logo={area.logo} size={16} /> : <span className="st-sw" aria-hidden />}
        <span className="st-an">{area.name}</span>
        {waits > 0 && <span className="st-ac w">{waits}</span>}
        <span className="st-chev" aria-hidden>
          <Icon name={shut ? "right" : "down"} size={11} />
        </span>
      </button>
      {body}
    </section>
  );
}
