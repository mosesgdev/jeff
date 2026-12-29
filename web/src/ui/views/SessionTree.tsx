// The side list beside an open session (DESIGN.md "Hierarchie", Alex 19 Dec, after Monocode v2): an accordion.
// In a Bereich (`scope`) it is that Bereich only: its projects are the lines, the project of the open session is open
// as a quiet bordered card (Alex: in the immoautomation channel the other channels have no business there; the rail
// switches Bereiche). On Jeff's own page (no scope) every Bereich is a line and the open one is the card.
//   - Every Bereich is one line in config order (app icon = its logo or swatch, name, what waits there). The line
//     never moves; only the Bereich of the open session is open, as a quiet bordered card.
//   - In that card every project is one line (a coloured app icon with its initial, lib/projectColor.ts); only the
//     project of the open session is open: its sessions indented, smaller and quieter, a status glyph in front.
//   - Unter-Sessions: further in, a tree line and a runner badge (T3 / Hermes).
//   - Status: a glyph (blue dot = braucht dich, ring = läuft, grey dot = neu); an open decision also says its word
//     (Frage, Freigabe, Braucht dich, Blockiert). A folded line carries the count of what waits inside it.
//   - Actions (+, ⋯) only on hover. A click on a project's name goes to its coordinator, without one to its page (Alex,
//     29 Dec); its own arrow at the end folds and unfolds it for a look (peek) until another session opens. "Ohne
//     Projekt" and a Bereich only fold. A project with its coordinator on has its line even with no session open; the
//     coordinator's conversation is that line, not a row under it (lib/bereichModel.ts has the same rule).
// "Braucht dich" (Alex, 26 Dec): over the tree every session that waits, across the Bereich's projects (on Jeff's page
// across all Bereiche), one line each; lib/homeStatus.ts needRows. A shortcut: the tree under it stays as it is, and
// lines that come or go there never move the tree under the pointer (steady.ts).
// Order freezes while the split view is open (lib/stableOrder.ts); a new session comes in at the top of its group.
// Erledigt (Alex, 20 Dec): a session marked erledigt leaves its line at once and "N erledigt" counts it, also the
// open one (it stays open beside the list). Only a session that was already erledigt when it opened (from
// "N erledigt") keeps its line, so Alex sees where he is; Wieder öffnen brings a line back at once.
import { Fragment, useEffect, useRef, useState } from "react";
import { useHeldOrder, useOpenedOff } from "../../lib/stableOrder.ts";
import { kindOf, needRows, nestedIn, ownKind, rank, wordOf, type HomeKind, type NeedRow } from "../../lib/homeStatus.ts";
import { useFading, useSteady } from "../../lib/steady.ts";
import { activeOf, btwTitle } from "../../lib/sessionOrder.ts";
import { projectColor } from "../../lib/projectColor.ts";
import { dragProps, sessionRef } from "../../lib/drag.ts";
import { coordinated, isActiveCoordinator, useProjects, useProjectsOf, type Project } from "../../lib/projects.ts";
import type { Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import { ServerTag } from "./ServerBadge.tsx";
import { Clip } from "../Clip.tsx";
import { CallMark, Icon, Spinner, Swatch, cx } from "../ui.tsx";

/** The status glyph in front of a session; an open decision also gets its word at the end. */
export function Glyph({ kind }: { kind: HomeKind }) {
  const label = kind.k === "neu" ? "neu" : kind.k === "run" ? "läuft" : kind.k === "need" ? wordOf(kind) : "";
  return (
    <span className={"st-g " + kind.k + (kind.k === "need" ? " " + kind.need : "")} role={label ? "img" : undefined} aria-label={label || undefined}>
      {kind.k === "run" ? <Spinner key="run" size={10} /> : <i key={kind.k} aria-hidden />}
    </span>
  );
}

/** What waits or runs under a folded line: "2" in blue when something needs Alex, else a ring when one runs. */
function Sum({ need, run }: { need: number; run: number }) {
  if (need) return <span className="st-sum w" aria-label={`${need} brauchen dich`}>{need}</span>;
  if (run) return <span className="st-sum run" aria-label={`${run} laufen`}><Spinner size={10} /></span>;
  return null;
}

/** "Braucht dich" at the top: what waits, wherever it sits. It fades out as a whole once nothing waits. */
function Need({ rows, areas, scope, onOpen, onMenu, tip }: { rows: { item: NeedRow; out: boolean }[]; areas: AreaLook[] } & Pick<Props, "scope" | "onOpen" | "onMenu" | "tip">) {
  if (!rows.length) return null;
  return (
    <section className={cx("sn", rows.every((r) => r.out) && "out")} aria-label="Braucht dich">
      <h3 className="sn-h">Braucht dich</h3>
      {rows.map(({ item: { s, kind, top }, out }) => {
        const t = btwTitle(s);
        return (
          <button key={s.id} type="button" className={cx("sn-row", out && "out")} data-need={s.id} inert={out} {...dragProps(sessionRef(s, t.title))} onClick={() => onOpen(s.id)} onContextMenu={(e) => onMenu(e, s)} title={tip(t.title, activeOf(s))}>
            <Glyph kind={kind} />
            <CallMark s={s} size={12} />
            <Clip className="sn-t" text={t.title} />
            <span className={"st-word" + (kind.k === "need" ? " " + kind.need : "")}>{wordOf(kind)}</span>
            <Where s={top} areas={areas} scope={scope} />
          </button>
        );
      })}
    </section>
  );
}
/** The project a waiting session sits in; without one its Bereich, where that is not said already. */
function Where({ s, areas, scope }: { s: Session; areas: AreaLook[]; scope?: string | null }) {
  const area = areas.find((a) => a.id && a.id === s.area);
  const pj = useProjects(s.project ? (area?.id ?? "") : "");
  const name = s.project ? (pj?.projects.find((p) => p.id === s.project)?.name ?? s.project.replace(/[-_]+/g, " ")) : scope ? "" : (area?.name ?? "");
  return name ? <span className="sn-p">{name}</span> : null;
}

const runner = (s: Session) => (s.harness.startsWith("t3") ? "T3" : "Hermes");

type Props = { all: Session[]; areas: AreaLook[]; scope?: string | null; open?: string | null; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void; onNew: (area: string, project?: string | null) => void; /** a click on a project's name */ onProject?: (area: string, project: string) => void; /** the project whose coordinator is open beside the list */ project?: { area: string; id: string } | null; tip: (title: string, ms: number) => string };

export function SessionTree({ all, areas, scope, open, onOpen, onMenu, onNew, onProject, project, tip }: Props) {
  // Mounted for as long as the split view is open, across Bereiche: the whole time is one hold.
  const arrange = useHeldOrder(true);
  const now = Date.now();
  const byId = new Map(all.map((s) => [s.id, s]));
  const projectsOf = useProjectsOf(areas.map((a) => a.id));
  const coord = (s: Session | undefined) => !!s && isActiveCoordinator(s, projectsOf(s.area ?? ""));
  // A coordinator is no row here, so its sessions stand on their own; a parent of another Bereich is not in this list.
  const under = nestedIn(all, (p) => !scope || p.area === scope);
  const nested = (s: Session) => under(s) && !coord(byId.get(s.parent!));
  const kidsBy = new Map<string, Session[]>();
  for (const k of all) if (!k.archived && nested(k)) kidsBy.set(k.parent!, [...(kidsBy.get(k.parent!) ?? []), k]);
  const kidsOf = (id: string) => (kidsBy.get(id) ?? []).sort((a, b) => a.createdAt - b.createdAt);
  const top = all.filter((s) => !s.archived && !nested(s) && !coord(s));
  const known = new Set(areas.map((a) => a.id));
  const areaOf = (s: Session) => (s.area && known.has(s.area) ? s.area : "");
  const openS = open ? byId.get(open) : undefined;
  const openTop = openS && nested(openS) ? byId.get(openS.parent!) : openS;
  const activeArea = openTop ? areaOf(openTop) : (project?.area ?? null);
  const keepOpenTop = useOpenedOff(open, openTop ? kindOf(openTop, kidsOf(openTop.id), now).k === "off" : undefined);
  const activeProject = openTop ? (openTop.project ?? "") : (project?.id ?? null);
  // A look into a folded Bereich or project, until another session opens.
  const [peek, setPeek] = useState<{ area: string; project?: string } | null>(null);
  useEffect(() => setPeek(null), [open, project?.id]);
  const blocks = scope ? areas.filter((a) => a.id === scope) : [...areas.filter((a) => a.id), { id: "", name: "Ohne Bereich", color: "#8a8f98", ground: "", groundDark: "" } as AreaLook];
  // A session opened from elsewhere whose row is out of sight scrolls into view; a row in sight never moves the list.
  const nav = useRef<HTMLElement>(null);
  // Motion only for changes after the first paint (no entrance on load): status swaps, a project opening.
  const [ready, setReady] = useState(false);
  useEffect(() => void requestAnimationFrame(() => setReady(true)), []);
  useEffect(() => {
    const box = nav.current?.closest(".nl-scroll");
    const el = nav.current?.querySelector<HTMLElement>(".st-row.on, .st-row.has-open, .st-ph.on, .st-card");
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) el.scrollIntoView({ block: "nearest" });
  }, [open, project?.id]);
  const live = (ss: Session[]) => ss.map((s) => ({ s, kind: kindOf(s, kidsOf(s.id), now) }));
  const sum = (rs: { kind: HomeKind }[]) => ({ need: rs.filter((r) => r.kind.k === "need").length, run: rs.filter((r) => r.kind.k === "run").length });

  const row = (s: Session, kind: HomeKind, kid?: { last: boolean }, extra?: React.ReactNode) => {
    const t = btwTitle(s);
    return (
      <div key={s.id} data-id={s.id} data-side-row="" data-kid={kid ? "" : undefined} className={cx("st-row", kid && "kid", kid?.last && "last", kind.k === "need" && "w", s.id === open && "on", s.id === openTop?.id && s.id !== open && "has-open")}>
        <button type="button" className="st-main" aria-current={s.id === open || undefined} {...dragProps(sessionRef(s, t.title))} onClick={() => onOpen(s.id)} onContextMenu={(e) => onMenu(e, s)} title={tip(t.title, activeOf(s))}>
          {kid && <span className="st-line" aria-hidden />}
          <Glyph kind={kind} />
          {kid && <span className={"st-run " + runner(s).toLowerCase()}>{runner(s)}</span>}
          {t.btw && <span className="rd-btw-tag">btw</span>}
          <CallMark s={s} size={12} />
          <Clip className="st-t" text={t.title} />
          {kind.k === "need" && <span className={"st-word " + kind.need}>{wordOf(kind)}</span>}
          <ServerTag s={s} />
        </button>
        {extra}
        <button type="button" className="st-act" aria-label={`Mehr zu ${t.title}`} onClick={(e) => onMenu(e, s)}>
          <Icon name="dots" size={13} />
        </button>
      </div>
    );
  };
  /** A coordinator's own state on its project's line, while it says something. */
  const coordKind = (area: string, p: Project) => {
    const s = all.find((x) => !x.archived && x.coordinator === p.id && (x.area ?? "") === area);
    const k = s && ownKind(s, now);
    return k && ["need", "run", "neu"].includes(k.k) ? k : null;
  };
  const [unfold, setUnfold] = useState<Record<string, boolean>>({});
  const tree = (s: Session, kind: HomeKind) => {
    const kids = kidsOf(s.id).filter((k) => !k.side || ["need", "run"].includes(ownKind(k, now).k));
    // Waiting and running children always show; finished ones fold into "+N" (only Alex unfolds them).
    const always = (k: Session) => ["need", "run"].includes(ownKind(k, now).k);
    const unfolded = !!unfold[s.id];
    const visible = arrange(`k:${s.id}`, unfolded ? kids : kids.filter(always), (k) => k.id);
    const folded = kids.length - kids.filter(always).length;
    const more =
      folded > 0 ? (
        <button type="button" className="st-fold" aria-expanded={unfolded} title={unfolded ? "Fertige Unter-Sessions zuklappen" : `${folded} fertige Unter-Session${folded === 1 ? "" : "s"} zeigen`} onClick={() => setUnfold((u) => ({ ...u, [s.id]: !unfolded }))}>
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

  const need = useFading(arrange("need", needRows(all, scope, now), (r) => r.s.id), (r) => r.s.id);
  const body = useRef<HTMLDivElement>(null);
  useSteady(body, ".nl-scroll", need.map((r) => r.item.s.id).join("\n"));

  return (
    <nav ref={nav} className="st" aria-label="Sessions" data-side data-ready={ready ? "" : undefined}>
      <Need rows={need} areas={areas} scope={scope} onOpen={onOpen} onMenu={onMenu} tip={tip} />
      <div ref={body} className="st-tree">
      {blocks.map((a) => {
        const key = a.id || "-";
        const mine = live(top.filter((s) => areaOf(s) === a.id));
        if (!a.id && !mine.length) return null;
        // Erledigt leaves the line at once; only a session opened while already erledigt keeps it (see top).
        const act = mine.filter((r) => r.kind.k !== "off" || (keepOpenTop && r.s.id === openTop?.id)).sort((x, y) => rank(x.kind) - rank(y.kind) || activeOf(y.s) - activeOf(x.s));
        if (scope)
          return (
            <section key={key} className="st-a st-scoped" aria-label={a.name} data-scope={key}>
              <AreaBody scoped area={a} rows={act} done={mine.filter((r) => !act.includes(r)).sort((x, y) => activeOf(y.s) - activeOf(x.s))} activeProject={peek?.project ?? (activeArea === a.id ? activeProject : null)} onPeek={(p) => setPeek({ area: a.id, project: p })} arrange={arrange} tree={tree} sum={sum} onNew={onNew} onProject={onProject} here={project && project.area === a.id ? project.id : null} coords={coordinated(projectsOf(a.id))} stateOf={coordKind} />
            </section>
          );
        const isOpen = peek ? peek.area === a.id : activeArea === a.id;
        const head = (
          <div className="st-ah" data-side-head={`a:${key}`}>
            <button type="button" className="st-hb" aria-expanded={isOpen} onClick={() => setPeek(isOpen ? { area: "\u0000" } : { area: a.id })}>
              <span className="st-ai">{a.id ? <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={18} /> : <span className="st-sw" style={{ background: a.color }} aria-hidden />}</span>
              <span className="st-an">{a.name}</span>
              {!isOpen && <Sum {...sum(act)} />}
            </button>
            {a.id && (
              <button type="button" className="st-act" aria-label={`Neue Session in ${a.name}`} onClick={() => onNew(a.id)}>
                <Icon name="plus" size={13} />
              </button>
            )}
          </div>
        );
        if (!isOpen) return <section key={key} className="st-a" aria-label={a.name}>{head}</section>;
        return (
          <section key={key} className="st-a st-card" aria-label={a.name} data-active="">
            {head}
            <AreaBody area={a} rows={act} done={mine.filter((r) => !act.includes(r)).sort((x, y) => activeOf(y.s) - activeOf(x.s))} activeProject={peek?.project ?? (activeArea === a.id ? activeProject : null)} onPeek={(p) => setPeek({ area: a.id, project: p })} arrange={arrange} tree={tree} sum={sum} onNew={onNew} onProject={onProject} here={project && project.area === a.id ? project.id : null} coords={coordinated(projectsOf(a.id))} stateOf={coordKind} />
          </section>
        );
      })}
      </div>
    </nav>
  );
}

/** "N erledigt" opens this many right there, the newest first (Alex, 29 Dec), and more on a click. */
const DONE = 10;
/** The look that shows no project: every line folded. */
const FOLDED = "\u0000";

type Arrange = ReturnType<typeof useHeldOrder>;
type Row = { s: Session; kind: HomeKind };

function AreaBody({ scoped, area, rows, done, activeProject, onPeek, arrange, tree, sum, onNew, onProject, here, coords, stateOf }: { onProject?: Props["onProject"]; here: string | null; coords: Project[]; stateOf: (area: string, p: Project) => HomeKind | null; scoped?: boolean; area: AreaLook; rows: Row[]; done: Row[]; activeProject: string | null; onPeek: (p: string) => void; arrange: Arrange; tree: (s: Session, k: HomeKind) => React.ReactNode; sum: (rs: Row[]) => { need: number; run: number }; onNew: Props["onNew"] }) {
  const pj = useProjects(area.id);
  const [doneN, setDoneN] = useState(0);
  const key = area.id || "-";
  const name = (id: string) => pj?.projects.find((p) => p.id === id)?.name ?? id.replace(/[-_]+/g, " ");
  const byP = new Map<string, Row[]>();
  for (const r of rows) byP.set(r.s.project ?? "", [...(byP.get(r.s.project ?? "") ?? []), r]);
  for (const p of coords) if (!byP.has(p.id)) byP.set(p.id, []);
  const last = (g: { rs: Row[] }) => g.rs.reduce((t, r) => Math.max(t, activeOf(r.s)), 0);
  const groups = arrange(
    `p:${key}`,
    [...byP.entries()].map(([id, rs]) => ({ id, rs })).sort((a, b) => Number(!a.id) - Number(!b.id) || last(b) - last(a)),
    (g) => g.id || "-",
  );
  // Without any project the sessions sit right under the Bereich.
  const flat = !groups.some((g) => g.id);
  const openP = activeProject ?? (groups[0]?.id ?? "");
  return (
    <div className="st-ab">
      {groups.map((g) => {
        const on = flat || g.id === openP;
        const co = coords.find((p) => p.id === g.id);
        const st = co ? stateOf(area.id, co) : null;
        const go = g.id && onProject ? () => onProject(area.id, g.id) : null;
        const fold = () => onPeek(on ? FOLDED : g.id);
        const rs = arrange(`r:${key}/${g.id || "-"}`, g.rs, (r) => r.s.id);
        return (
          <div key={g.id || "-"} className={cx("st-p", on && "open", scoped && on && !flat && "st-card")} data-active={scoped && on && !flat ? "" : undefined} style={g.id ? ({ "--p": projectColor(g.id) } as React.CSSProperties) : undefined}>
            {!flat && (
              <div className={cx("st-ph", here === g.id && g.id && "on")} data-side-head={`p:${key}/${g.id || "-"}`}>
                <button type="button" className="st-hb" aria-expanded={go ? undefined : on} aria-current={(!!g.id && here === g.id) || undefined} onClick={go ?? fold} title={go ? `${co ? "Koordinator" : "Projekt"} ${name(g.id)} öffnen` : undefined}>
                  <span className={cx("st-pi", !g.id && "none")} aria-hidden>{g.id ? name(g.id).trim().charAt(0).toUpperCase() : "–"}</span>
                  <span className="st-pn">{g.id ? name(g.id) : "Ohne Projekt"}</span>
                  {st && <Glyph kind={st} />}
                  {!on && <Sum {...sum(g.rs)} />}
                </button>
                {area.id && (
                  <button type="button" className="st-act" aria-label={`Neue Session in ${g.id ? name(g.id) : area.name}`} onClick={() => onNew(area.id, g.id || null)}>
                    <Icon name="plus" size={13} />
                  </button>
                )}
                {rs.length > 0 && (
                  <button type="button" className="st-tog" aria-expanded={on} aria-label={`${g.id ? name(g.id) : "Ohne Projekt"} ${on ? "zuklappen" : "aufklappen"}`} onClick={fold}>
                    <Icon name="right" size={12} />
                  </button>
                )}
              </div>
            )}
            {on && rs.length > 0 && <div className="st-ss">{rs.map((r) => tree(r.s, r.kind))}</div>}
          </div>
        );
      })}
      {!rows.length && !groups.length && <p className="st-e">Gerade nichts offen.</p>}
      {done.length > 0 && (
        <button type="button" className="st-done" aria-expanded={doneN > 0} onClick={() => setDoneN(doneN ? 0 : DONE)}>
          {done.length} erledigt
        </button>
      )}
      {doneN > 0 && <div className="st-ss st-dones">{done.slice(0, doneN).map((r) => tree(r.s, r.kind))}</div>}
      {doneN > 0 && done.length > doneN && (
        <button type="button" className="st-done" onClick={() => setDoneN(doneN + 5 * DONE)}>
          Weitere {Math.min(done.length - doneN, 5 * DONE)} zeigen
        </button>
      )}
    </div>
  );
}
