/** A project with its coordinator (Alex, 22 Dec; server/projects/coordinator.ts): in the middle its one conversation,
 *  on the right "Sessions" (every session of the project) and "Kontext" (the project's cards). And the project's
 *  settings ("Einstellungen"), its own view under `bereich:<area>/<project>/einstellungen`. */
import { dragProps, sessionRef } from "../../lib/drag.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { askCoordinator, removeWaiting, saveProjectSettings, useCoordinator, useProjectPage, type Project, type ProjectArtifact, type Waiting } from "../../lib/projects.ts";
import { ArtifactList, useProjectArtifacts } from "./Artifacts.tsx";
import { kindOf, type HomeKind } from "../../lib/homeStatus.ts";
import { cleanPreview } from "../../lib/preview.ts";
import type { Session } from "../../lib/sessions.ts";
import { info } from "../eingang/store.ts";
import type { AreaLook } from "../areas.ts";
import { Bar } from "../Bar.tsx";
import { ListButton } from "../Split.tsx";
import { ProjectBack, type From } from "./ProjectBack.tsx";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import { Button, CallMark, Composer, Icon, IconButton, JeffAvatar, cx } from "../ui.tsx";
import { activeOf, isT3, since } from "./Bereich.tsx";
import { Glyph } from "./SessionTree.tsx";
import { SessionView } from "./Session.tsx";
import type { Jump } from "./chat/Rich.tsx";

const fail = (e: unknown) => info(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);

/** The project's head line, as on its own view (Bereich.tsx): back to the Bereich, the name, "…", a quiet word. */
export function ProjectHead({ area, project, sub, menu, note, onBack, onOpenSide, from, toProject }: { /** settings: back is the project itself */ toProject?: boolean; /** the session Alex came from: the way back is that session */ from?: From | null; area: AreaLook; project: Project; sub: string; menu: CtxItem[]; /** the chat's "Link im Browser" */ note?: ReactNode; onBack: () => void; /** the column is closed: a button with text opens it */ onOpenSide?: () => void }) {
  const ctx = useContextMenu();
  const items = from ? [{ label: `Alle Projekte in ${area.name}`, icon: "left" as const, run: onBack }, ...menu] : menu;
  return (
    <Bar className="rd-phead rd-coord-h" note={note} acts={onOpenSide ? [{ icon: "side", label: "Sessions und Kontext", run: onOpenSide }] : []}>
      <ListButton />
      <ProjectBack area={area} from={from} onBack={onBack} project={toProject ? project.name : undefined} />
      <Icon name="folder" size={16} />
      <h1 className="rd-h1 rd-bar-text">{project.name}</h1>
      <IconButton icon="dots" size={14} label={`Mehr zu ${project.name}`} aria-haspopup="menu" aria-expanded={ctx.isOpen} onClick={(e) => ctx.showAt(e.currentTarget, items)} />
      <span className="rd-phead-sub rd-bar-sub">{sub}</span>
      {ctx.node}
    </Bar>
  );
}

/** The menu beside a coordinated project's name. */
export const coordMenu = (o: { onSettings: () => void; onDirect: () => void }): CtxItem[] => [
  { label: "Session direkt starten", icon: "plus", run: o.onDirect },
  { label: "Einstellungen", icon: "gear", run: o.onSettings },
];

/** The middle of a coordinated project: its conversation in the session's chat view, or, before Alex's first
 *  message, an empty page with the composer (the conversation is made by that first message, not by switching on). */
/** The coordinator's conversation: the one the server names, else the one marked on the sessions. */
const coordinatorOf = (sessions: Session[], area: string, project: string, session?: string | null) =>
  sessions.find((s) => s.id === session) ?? sessions.find((s) => s.coordinator === project && (s.area ?? "") === area && !s.archived);

export function CoordinatorView({ area, areas, project, sessions, agent, onBack, onSettings, onDirect, onSession, onJump, onOpenSide, from }: { from?: From | null; area: AreaLook; areas: AreaLook[]; project: Project; sessions: Session[]; agent: string; onBack: () => void; onSettings: () => void; onDirect: () => void; onSession: (id: string) => void; onJump?: (j: Jump) => void; /** its column is closed (Alex, 23 Dec): "Sessions und Kontext" in the head opens it */ onOpenSide?: () => void }) {
  const st = useCoordinator(area.id, project.id);
  const known = coordinatorOf(sessions, area.id, project.id, st?.session);
  const [sent, setSent] = useState<string | null>(null);
  const [text, setText] = useState("");
  useEffect(() => void (known && setSent(null)), [known]);
  const head = (note?: ReactNode) => <ProjectHead area={area} project={project} sub="Koordinator an" menu={coordMenu({ onSettings, onDirect })} note={note} onBack={onBack} onOpenSide={onOpenSide} from={from} />;
  const placeholder = `Aufgabe oder Frage an ${agent}`;
  if (known)
    return (
      <div className="rd-coord">
        <SessionView key={known.id} id={known.id} known={known} all={sessions} areas={areas} agent={agent} onArea={() => onBack()} onOrigin={() => {}} onSession={onSession} onJump={onJump} coord={{ head, placeholder }} />
      </div>
    );
  const send = (v: string) => {
    const t = v.trim();
    if (!t) return;
    setSent(t);
    setText("");
    void askCoordinator(area.id, project.id, t).catch((e) => (setSent(null), setText(t), fail(e)));
  };
  return (
    <div className="rd-pad rd-coord-empty">
      {head()}
      <div className="rd-bscroll rd-coord-b">
        {sent ? (
          <div className="rd-coord-first">
            <div className="rd-up">{sent}</div>
            <p className="rd-coord-wait">
              <JeffAvatar k="coord-first" size={22} mode="work" />
              {agent} liest mit
            </p>
          </div>
        ) : (
          <div className="rd-coord-hello">
            <p className="rd-coord-t">Schreib {agent}, was in {project.name} ansteht.</p>
            <p className="rd-coord-s">Fragen beantwortet er hier. Aufgaben verteilt er auf Sessions, höchstens {project.parallel ?? 3} gleichzeitig; sie stehen rechts, und er meldet sich hier, wenn eine fertig ist oder dich braucht.</p>
          </div>
        )}
      </div>
      <Composer placeholder={placeholder} value={text} onChange={setText} lift multiline stack onSend={send} disabled={!!sent} className="rd-scomp rd-coord-comp" autoFocus />
    </div>
  );
}

type Tab = "sessions" | "artefakte" | "kontext";
const FERTIG = 6;

/** The column beside the coordinator: "Sessions" (Braucht dich, Läuft, Wartet, Fertig: every session of the project,
 *  the coordinator itself not) and "Kontext" (the project's cards, Projektkontext first). */
export function CoordSide({ area, project, sessions, kontext, onSession, menuOf, onArtifact, parked }: { /** folded away beside the browser: hidden, its tab and scroll stay */ parked?: boolean; area: string; project: Project; sessions: Session[]; kontext: ReactNode; onSession: (id: string) => void; menuOf?: (s: Session) => CtxItem[]; /** `beside`: the coordinator's conversation, once there is one */ onArtifact?: (a: ProjectArtifact, beside?: string) => void }) {
  const [tab, setTab] = useState<Tab>("sessions");
  const arts = useProjectArtifacts(area, project.id, sessions);
  const st = useCoordinator(area, project.id);
  const ctx = useContextMenu();
  const [allDone, setAllDone] = useState(false);
  const mine = sessions.filter((s) => (s.area ?? "") === area && s.project === project.id && !s.archived && !s.side && s.id !== st?.session && s.coordinator !== project.id);
  const kidsOf = (id: string) => sessions.filter((k) => k.parent === id && !k.archived && !k.side);
  const rows = mine.map((s) => ({ s, kind: kindOf(s, kidsOf(s.id)) })).sort((a, b) => activeOf(b.s) - activeOf(a.s));
  const need = rows.filter((r) => r.kind.k === "need");
  const run = rows.filter((r) => r.kind.k === "run");
  const done = rows.filter((r) => r.kind.k !== "need" && r.kind.k !== "run");
  const waiting = st?.waiting ?? [];
  const row = ({ s, kind }: { s: Session; kind: HomeKind }) => {
    const line = s.note || cleanPreview(s.preview);
    return (
      <button key={s.id} type="button" className="rd-cs-row" {...dragProps(sessionRef(s, s.title))} onClick={() => onSession(s.id)} onContextMenu={menuOf ? (e) => ctx.show(e, menuOf(s)) : undefined}>
        <span className="rd-cs-mark">
          <Glyph kind={kind} />
        </span>
        <span className="rd-cs-txt">
          <span className={cx("rd-cs-t", kind.k === "neu" && "strong")}>
            {isT3(s) && <span className="st-run t3">T3</span>}
            <CallMark s={s} size={12} />
            <span className="rd-tr">{s.title}</span>
          </span>
          {line && <span className="rd-cs-l">{line}</span>}
        </span>
        <span className="rd-cs-time">{since(activeOf(s))}</span>
      </button>
    );
  };
  const wrow = (w: Waiting, i: number) => (
    <div key={w.id} className="rd-cs-row wait">
      <span className="rd-cs-mark">
        <Icon name="clock" size={13} />
      </span>
      <span className="rd-cs-txt">
        <span className="rd-cs-t">
          {w.runner === "t3" && <span className="st-run t3">T3</span>}
          <span className="rd-tr">{w.title}</span>
        </span>
        <span className="rd-cs-l">{i === 0 ? "Startet als Nächste, sobald eine Session fertig ist" : `Platz ${i + 1} in der Schlange`}</span>
      </span>
      <IconButton icon="x" size={13} className="rd-cs-x" label={`„${w.title}“ aus der Schlange nehmen`} onClick={() => void removeWaiting(w.id).catch(fail)} />
    </div>
  );
  const sec = (label: string, n: number, body: ReactNode) =>
    n > 0 && (
      <section className="rd-cs-sec" aria-label={label}>
        <h3 className="rd-cs-h">
          {label} <span className="rd-cs-n">· {n}</span>
        </h3>
        {body}
      </section>
    );
  const empty = !need.length && !run.length && !waiting.length && !done.length;
  return (
    <aside className="rd-side coord" hidden={parked} aria-label={`${project.name}: Sessions und Kontext`}>
      <div className="rd-cs-tabs" role="tablist">
        {(
          [
            ["sessions", "Sessions"],
            ["artefakte", arts?.length ? `Artefakte · ${arts.length}` : "Artefakte"],
            ["kontext", "Kontext"],
          ] as [Tab, string][]
        ).map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} className={cx("rd-cs-tab", tab === v && "on")} onClick={() => setTab(v)}>
            {l}
          </button>
        ))}
      </div>
      {tab === "kontext" ? (
        <div className="rd-cs-ctx">{kontext}</div>
      ) : tab === "artefakte" ? (
        <div className="rd-cs-list" role="tabpanel">
          <ArtifactList list={arts} onOpen={(a) => (onArtifact ? onArtifact(a, coordinatorOf(sessions, area, project.id, st?.session)?.id) : window.open(a.url, "_blank", "noreferrer"))} />
        </div>
      ) : (
        <div className="rd-cs-list" role="tabpanel">
          {empty && <p className="rd-cs-empty">Keine Sessions. Was du dem Koordinator aufträgst, erscheint hier.</p>}
          {sec("Braucht dich", need.length, need.map(row))}
          {sec("Läuft", run.length, run.map(row))}
          {sec("Wartet", waiting.length, <>{waiting.map(wrow)}<p className="rd-cs-foot">Höchstens {st?.parallel ?? project.parallel ?? 3} gleichzeitig</p></>)}
          {sec(
            "Fertig",
            done.length,
            <>
              {(allDone ? done : done.slice(0, FERTIG)).map(row)}
              {done.length > FERTIG && (
                <button type="button" className="rd-cs-more" onClick={() => setAllDone(!allDone)} aria-expanded={allDone}>
                  {allDone ? "Weniger" : `Alle ${done.length} anzeigen`}
                </button>
              )}
            </>,
          )}
        </div>
      )}
      {ctx.node}
    </aside>
  );
}

/** "Einstellungen" of a project: the coordinator on or off, how many of its sessions at once, what a session gets at
 *  its start, the project page. Saved in the front matter of its context.md (server/projects/index.ts setSettings). */
export function ProjectSettings({ area, project, menu, onBack, onOpenPage }: { area: AreaLook; project: Project; menu: CtxItem[]; onBack: () => void; onOpenPage: (path: string) => void }) {
  const st = useCoordinator(area.id, project.id);
  const page = useProjectPage(area.id, project.id);
  const ctx = useContextMenu();
  // What Alex just chose shows at once (Alex, 23 Dec: "Das Umstellen funktioniert nicht"): the switch and the number
  // change on the click, the save runs behind. It fails: back to what is saved, and the reason stays under the row.
  // Two quick clicks: the newer one stands until its own answer.
  const [want, setWant] = useState<{ coordinator?: boolean; parallel?: number }>({});
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  const on = want.coordinator ?? !!project.coordinator;
  const parallel = want.parallel ?? project.parallel ?? 3;
  // Switching off while tasks wait: they are listed and Alex decides (start them now or drop them), never lost quietly.
  const [ask, setAsk] = useState(false);
  const waiting = st?.waiting ?? [];
  const save = (o: Parameters<typeof saveProjectSettings>[2]) => {
    const n = ++seq.current;
    setWant((w) => ({ ...w, ...(o.coordinator !== undefined && { coordinator: o.coordinator }), ...(o.parallel !== undefined && { parallel: o.parallel }) }));
    setErr(null);
    setAsk(false);
    return saveProjectSettings(area.id, project.id, o)
      .then(() => seq.current === n && setWant({}))
      .catch((e: unknown) => {
        setErr(`Nicht gespeichert: ${e instanceof Error ? e.message : String(e)}`);
        if (seq.current === n) setWant({});
      });
  };
  const toggle = () => {
    if (on && waiting.length) return setAsk(true);
    void save({ coordinator: !on });
  };
  const n = (k: number) => `höchstens ${k}`;
  return (
    <div className="rd-pad rd-pset-pad">
      <ProjectHead area={area} project={project} sub="Einstellungen" menu={menu} onBack={onBack} toProject />
      <div className="rd-bscroll">
        <div className="rd-pset">
          <div className="rd-pset-row">
            <div className="rd-pset-l">
              <span className="rd-pset-t" id="pset-coord">
                Koordinator
              </span>
              <span className="rd-pset-d">Ein festes Gespräch nimmt Aufgaben an und verteilt sie auf Sessions. Aus: Du startest Sessions selbst, alles andere bleibt gleich.</span>
            </div>
            <button type="button" role="switch" aria-checked={on} aria-labelledby="pset-coord" className="rd-pset-sw" onClick={toggle} disabled={ask}>
              <span className={cx("rd-sw", on && "on")} />
            </button>
          </div>
          {err && (
            <p className="rd-pset-err" role="alert">
              {err}
            </p>
          )}
          {ask && (
            <div className="rd-pset-ask" role="group" aria-label="Wartende Aufgaben">
              <p className="rd-pset-at">
                {waiting.length === 1 ? "Eine Aufgabe wartet noch" : `${waiting.length} Aufgaben warten noch`}. Was soll mit {waiting.length === 1 ? "ihr" : "ihnen"} passieren?
              </p>
              <ul className="rd-pset-wl">
                {waiting.map((w) => (
                  <li key={w.id} className="rd-tr">
                    {w.title}
                  </li>
                ))}
              </ul>
              <div className="rd-pset-acts">
                <Button size="sm" variant="primary" onClick={() => void save({ coordinator: false, waiting: "start" })}>
                  Jetzt starten und ausschalten
                </Button>
                <Button size="sm" onClick={() => void save({ coordinator: false, waiting: "drop" })}>
                  Verwerfen und ausschalten
                </Button>
                <Button size="sm" variant="quiet" onClick={() => setAsk(false)}>
                  Abbrechen
                </Button>
              </div>
            </div>
          )}
          {on && (
            <div className="rd-pset-row">
              <div className="rd-pset-l">
                <span className="rd-pset-t">Sessions gleichzeitig</span>
                <span className="rd-pset-d">Weitere Aufgaben warten, bis eine Session fertig ist.</span>
              </div>
              <button
                type="button"
                className="rd-pset-pick"
                aria-haspopup="menu"
                aria-label={`Sessions gleichzeitig: ${n(parallel)}`}
                onClick={(e) => ctx.showAt(e.currentTarget, [1, 2, 3, 4, 5].map((k) => ({ label: n(k), icon: k === parallel ? "check" : undefined, run: () => void save({ parallel: k }) })), true)}
              >
                <span className="rd-num">{n(parallel)}</span>
                <Icon name="down" size={12} />
              </button>
            </div>
          )}
          <div className="rd-pset-row">
            <div className="rd-pset-l">
              <span className="rd-pset-t">Kontext beim Start</span>
              <span className="rd-pset-d">Ziel, Stand und Regeln, einmal pro Session. Alles Weitere liest Jeff bei Bedarf.</span>
            </div>
            <span className="rd-pset-v rd-num">höchstens 1.500 Tokens</span>
          </div>
          <div className="rd-pset-row">
            <div className="rd-pset-l">
              <span className="rd-pset-t">Projektseite</span>
              <span className="rd-pset-d">Jeff hält sie aktuell. Du kannst sie jederzeit ändern.</span>
            </div>
            <Button size="sm" onClick={() => page && onOpenPage(page.path)} disabled={!page}>
              Öffnen
            </Button>
          </div>
        </div>
      </div>
      {ctx.node}
    </div>
  );
}
