// The side column (DESIGN.md "Side column"): a floating 264px column of quiet cards beside the one main thing.
// Beside Jeff and a Bereich it holds the context Jeff works with: Eingang, Termine, and from the Obsidian vaults
// (/ops is the source of truth) the Bereich's notes and memory; the Jeff page adds the /ops backlog and Jeff's own
// memory, crons and skills. A Bereich is a #channel, not a Hermes profile.
// beside a session it holds that session's team (the agent and its subagents), its files and the earlier
// sessions of the same Bereich. Every card comes from a real source; a card without one is left out.
import { ServerBadge, WaitBadge, type SessionWorker } from "./ServerBadge.tsx";
import { shortDate, deFormat } from "../../lib/dates.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Markdown } from "../../lib/sd.ts";
import { nextRun, readNote, useAreaContext, when, whenParts, type NoteText, type StoredAgent } from "../../lib/context.ts";
import { dayLabel, hm, names, startMs, titleOf, useMeetings, whenOf } from "../../lib/meetings.ts";
import { dragProps, fileRefOf, linkRef, sessionRef } from "../../lib/drag.ts";
import { fileUrl, useDocuments, useFacts, useProjectPage, useProjects, type Fact, type ProjectArtifact, type ProjectPage } from "../../lib/projects.ts";
import { ArtifactCard, useProjectArtifacts } from "./Artifacts.tsx";
import { kindOf } from "../../lib/homeStatus.ts";
import { activeOf } from "../../lib/sessionOrder.ts";
import { Glyph } from "./SessionTree.tsx";
import { since } from "./Bereich.tsx";
import { actWhere, readActivity, useActivity, type ActDetail, type ActHit } from "../../lib/activity.ts";
import type { LiveAgent } from "../../lib/hermes.ts";
import type { T3Item, T3Summary, T3Work } from "../../lib/t3.ts";
import type { Session } from "../../lib/sessions.ts";
import type { Item } from "../eingang/model.ts";
import { info } from "../eingang/store.ts";
import { CallMark, cx, Dot, Icon, JeffAvatar, Logo, Spinner, type IconName, type JeffMode } from "../ui.tsx";
import { AskField, flatItems, useContextMenu, type CtxItem } from "../ContextMenu.tsx";

const hhmm = (ms: number) => deFormat(ms, { hour: "2-digit", minute: "2-digit" });
const dur = (s: number) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1).replace(".", ",")} h`);

/** One card: label and count; folded it shows its first entry, open all of them (at most `max`). */
export function SideCard<T>({ icon, label, list, render, empty, max = 8, open: start = false, action, folded = 1, count, foot }: { icon: IconName; label: string; list: T[]; render: (x: T, i: number) => ReactNode; empty?: string; max?: number; open?: boolean; action?: ReactNode; folded?: number; count?: string | number; foot?: ReactNode }) {
  const [open, setOpen] = useState(start);
  const many = list.length > folded;
  const shown = open ? list.slice(0, max) : list.slice(0, folded);
  return (
    <section className={cx("rd-sc", open && many && "open")}>
      <button type="button" className="rd-sc-h" onClick={() => many && setOpen(!open)} aria-expanded={many ? open : undefined} disabled={!many}>
        <span className="rd-sc-ico">
          <Icon name={icon} size={13} />
        </span>
        <span className="rd-sp">{label}</span>
        {(count ?? list.length) ? <span className="rd-mono">{count ?? list.length}</span> : null}
        <span className="rd-sc-chev" aria-hidden>{many && <Icon name={open ? "down" : "right"} size={11} />}</span>
      </button>
      {action}
      {!list.length && empty && <p className="rd-sc-e">{empty}</p>}
      <div className="rd-col">{shown.map((x, i) => render(x, i))}</div>
      {open && list.length > max && <p className="rd-sc-e">und {list.length - max} weitere</p>}
      {foot}
    </section>
  );
}

/** "Projektkontext" (a project's own view, Alex 22 Dec): Ziel, Stand and Regeln from its context.md, and the way to
 *  the whole page (the note reader beside it). Still the template: one line that they are missing. The same text a
 *  new session in the project gets once (server/projects/page.ts). */
function ProjectContextCard({ name, page, onOpen }: { name: string; page: ProjectPage | null | false; onOpen: (path: string) => void }) {
  if (!page) return null;
  return (
    <section className="rd-sc open rd-pctx" aria-label={`Projektkontext ${name}`}>
      <div className="rd-sc-h static">
        <span className="rd-sc-ico">
          <Icon name="folder" size={13} />
        </span>
        <span className="rd-sp">Projektkontext</span>
      </div>
      <ProjectContextBody page={page} onOpen={onOpen} />
    </section>
  );
}
function ProjectContextBody({ page, onOpen }: { page: ProjectPage; onOpen: (path: string) => void }) {
  const parts: [string, string | null][] = page.intro && !page.goal && !page.state && !page.rules ? [["Projektseite", page.intro]] : [["Ziel", page.goal], ["Stand", page.state], ["Regeln", page.rules]];
  return (
    <>
      {page.empty ? (
        <p className="rd-sc-e">Ziel und Regeln fehlen noch. Jeff bekommt sie, sobald sie auf der Projektseite stehen.</p>
      ) : (
        parts
          .filter(([, t]) => t)
          .map(([label, t]) => (
            <div key={label} className="rd-pctx-g">
              <span className="rd-pctx-l">{label}</span>
              <p className="rd-pctx-t">{t}</p>
            </div>
          ))
      )}
      <button type="button" className="rd-sc-row" onClick={() => onOpen(page.path)} data-tip={page.path}>
        <span className="rd-tr rd-sp">Projektseite öffnen</span>
        <span className="rd-mono rd-sc-t">context.md</span>
      </button>
    </>
  );
}

// ---------------------------------------------------------------- beside Jeff and a Bereich

/** "Mehr" at the foot of Jeff's own context column: Offen in /ops, Jeff merkt sich, Zuletzt getan, Skills, folded
 *  into one line until Alex opens it (Alex, 15 Dec: the main view keeps only Eingang, Termine and Crons in sight). */
function MoreCard({ children, start }: { children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(() => {
    if (start !== undefined) return start;
    try {
      return localStorage.getItem("jeff.side.more") === "1";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem("jeff.side.more", open ? "0" : "1");
    } catch {
      /* private window */
    }
  };
  return (
    <>
      <section className={cx("rd-sc", open && "open")}>
        <button type="button" className="rd-sc-h" onClick={toggle} aria-expanded={open}>
          <span className="rd-sc-ico">
            <Icon name="dots" size={13} />
          </span>
          <span className="rd-sp">Mehr</span>
          <span className="rd-sc-chev" aria-hidden>
            <Icon name={open ? "down" : "right"} size={11} />
          </span>
        </button>
      </section>
      {open && children}
    </>
  );
}

const ago = (ms: number) => {
  const d = Math.floor((Date.now() - ms) / 864e5);
  return d < 1 ? "heute" : d === 1 ? "gestern" : d < 7 ? `vor ${d} T.` : shortDate(ms);
};

/** A vault note, read-only, in place of the cards. Wikilinks show as plain text. */
function NoteReader({ path, onBack }: { path: string; onBack: () => void }) {
  const [n, setN] = useState<NoteText | null | false>(null);
  useEffect(() => {
    let live = true;
    setN(null);
    readNote(path).then((x) => live && setN(x), () => live && setN(false));
    return () => void (live = false);
  }, [path]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onBack();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onBack]);
  return (
    <section className="rd-sc rd-note">
      <button type="button" className="rd-sc-h" onClick={onBack} aria-label="Zurück (Esc)">
        <Icon name="left" size={13} />
        <span className="rd-tr rd-sp">{n ? n.title : path.split("/").pop()?.replace(/\.md$/, "")}</span>
        {n && <span className="rd-sc-t">{ago(n.updated)}</span>}
      </button>
      <p className="rd-sc-e rd-tr" title={path}>
        {path.replace(/\/[^/]+$/, "")}
      </p>
      {n === null && <p className="rd-sc-e">Lädt …</p>}
      {n === false && <p className="rd-sc-e">Notiz nicht lesbar.</p>}
      {n && (
        <div className="rd-note-md">
          <Markdown text={n.text.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")} />
        </div>
      )}
    </section>
  );
}

/** One session from another harness or Mac, read-only: what was asked and what the agent answered. */
function ActivityReader({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<ActDetail | null | false>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    readActivity(id).then((x) => live && setD(x), () => live && setD(false));
    return () => void (live = false);
  }, [id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onBack();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onBack]);
  return (
    <section className="rd-sc rd-note">
      <button type="button" className="rd-sc-h" onClick={onBack} aria-label="Zurück (Esc)">
        <Icon name="left" size={13} />
        <span className="rd-tr rd-sp">{d ? d.session.title : "Session"}</span>
        {d && <span className="rd-sc-t">{ago(d.session.ended)}</span>}
      </button>
      {d && (
        <p className="rd-sc-e rd-tr" title={d.session.cwd || undefined}>
          {actWhere(d.session)} · {d.session.msgs} Nachrichten
        </p>
      )}
      {d === null && <p className="rd-sc-e">Lädt …</p>}
      {d === false && <p className="rd-sc-e">Session nicht lesbar.</p>}
      {d && (
        <div className="rd-note-md rd-act">
          {d.messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "rd-act-u" : undefined}>
              {i === 60 && d.skipped > 0 && <p className="rd-sc-e">{d.skipped} Nachrichten dazwischen ausgelassen</p>}
              <p className="rd-sc-e">
                {m.role === "user" ? "Auftrag" : "Antwort"} · {deFormat(m.ts, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}
              </p>
              <Markdown text={m.text} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** What the agents did here, on every Mac: recent sessions, and a search over everything they wrote. */
function ActivityCard({ area, onOpen }: { area: string; onOpen: (key: string) => void }) {
  const [q, setQ] = useState("");
  const a = useActivity(area, q);
  if (!a) return null;
  return (
    <SideCard
      icon="clock"
      label={q.trim() ? "Gefunden" : "Zuletzt getan"}
      list={a.list}
      folded={3}
      max={20}
      open={!!q.trim()}
      empty={a.loading ? "Sucht …" : q.trim() ? "Nichts gefunden." : "Keine Sessions in den letzten zwei Wochen."}
      action={<div className="rd-sc-findw"><input className="rd-sc-find" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="In allen Sessions suchen" aria-label="In allen Sessions suchen" /></div>}
      render={(x) => (
        <button key={x.key} type="button" className="rd-sc-row rd-sc-act" onClick={() => ("ask" in x && x.ask ? (location.hash = "#" + encodeURIComponent(`session:hermes~${x.ask}`)) : onOpen(x.key))} data-tip={`${actWhere(x)} · ${x.msgs} Nachrichten`}>
          <span className="rd-col rd-sp" style={{ minWidth: 0 }}>
            <span className="rd-tr">{x.title}</span>
            {"snippet" in x && <span className="rd-sc-snip">{(x as ActHit).snippet}</span>}
          </span>
          <span className="rd-mono rd-sc-t">{ago(x.ended)}</span>
        </button>
      )}
    />
  );
}

/** `area` "" = the Jeff page (/ops, Jeff's own memory, crons and skills, every calendar). `need`: Eingang items for this place. */
/** The context column as a sheet over the content from the right, up to 1100px (lib/navMode.ts `sideShown`): the
 *  middle keeps its width. Focus goes in when it opens; Esc gives it back to the navbar's switch, a click beside it
 *  (not in a menu it opened, not on the switch, which toggles) closes it. A note opens in it as in the column. */
export function SideSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = ref.current;
    // Focus goes into the sheet itself (its cards load a moment later); Tab then walks its cards from the top.
    el?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
      document.querySelector<HTMLElement>('.tb [aria-label="Seitenspalte"]')?.focus({ preventScroll: true });
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || el?.contains(t) || t.closest?.('[role="menu"], .tb [aria-label="Seitenspalte"]')) return;
      close.current();
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", down, true);
    };
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="rd-side-sheet" role="dialog" aria-modal="false" aria-label="Seitenspalte">
      {children}
    </div>
  );
}

/** `moreOpen`: start with "Mehr" (Jeff's own column) open or folded; unset = as last time on this device.
 *  `eingangOpen`: start with the Eingang card open or folded; unset = open for one to three items when they are there
 *  at the first render (in the app they come a moment later, so it starts folded). For Elyx. */
export function KontextSide({ area, areaName, project, need, onItem, onEingang, onMeeting, onDoc, moreOpen, eingangOpen, lean, fertig, onSession, menuOf, artifacts = true, sessions, onArtifact }: { /** A project's artifacts as a card (the coordinator's column shows them in a tab of its own). */ artifacts?: boolean; sessions?: Session[]; onArtifact?: (a: ProjectArtifact) => void; area: string; areaName: string; project?: string | null; need: Item[]; onItem: (it: Item) => void; onEingang: () => void; onMeeting?: (id: string) => void; onDoc?: (path: string) => void; moreOpen?: boolean; eingangOpen?: boolean; /** The Bereich page's column: only what belongs to the Bereich, empty cards left out. */ lean?: boolean; /** The Bereich's finished sessions, newest first ("Zuletzt fertig", lib/bereichModel.ts). */ fertig?: Session[]; onSession?: (id: string) => void; menuOf?: (s: Session) => CtxItem[] }) {
  const c = useAreaContext(area, project);
  const ml = useMeetings(area);
  const docs = useDocuments(area, project ?? null);
  const facts = useFacts(lean ? area : "");
  const page = useProjectPage(lean ? area : "", project ?? null);
  const arts = useProjectArtifacts(lean && artifacts && project ? area : "", project ?? null, sessions ?? []);
  const pname = useProjects(lean && project ? area : "")?.projects.find((p) => p.id === project)?.name ?? project ?? "";
  const ctx = useContextMenu();
  const [allM, setAllM] = useState(false);
  const [allD, setAllD] = useState(false);
  const [allF, setAllF] = useState(false);
  const [allG, setAllG] = useState(false);
  // Meetings of the Bereich (or the project): the coming ones first, then the newest; "Alle" opens the rest.
  // This card (and the meeting view) is where meetings live: the Bereich's project list shows only sessions.
  // A series is one row, its next (else newest) meeting; the meeting view lists the rest of the series.
  const sorted = (ml?.list ?? []).filter((m) => !project || m.project === project).filter((m) => !m.empty || m.upcoming).sort((a, b) => (a.upcoming === b.upcoming ? (a.upcoming ? startMs(a.start) - startMs(b.start) : startMs(b.start) - startMs(a.start)) : a.upcoming ? -1 : 1));
  const inSeries = new Map<string, number>();
  for (const m of sorted) if (m.series) inSeries.set(m.series, (inSeries.get(m.series) ?? 0) + 1);
  const mlist = sorted.filter((m, i) => !m.series || sorted.findIndex((o) => o.series === m.series) === i);
  const [note, setNote] = useState<string | null>(null);
  const [act, setAct] = useState<string | null>(null);
  useEffect(() => (setNote(null), setAct(null)), [area, project]);
  if (act)
    return (
      <aside className="rd-side reading" aria-label={`Session in ${areaName}`}>
        <ActivityReader id={act} onBack={() => setAct(null)} />
      </aside>
    );
  if (note)
    return (
      <aside className="rd-side reading" aria-label={`Notiz in ${areaName}`}>
        <NoteReader path={note} onBack={() => setNote(null)} />
      </aside>
    );
  if (lean) {
    const upcoming = mlist.filter((m) => m.upcoming);
    // Gemerkt: in a project its facts (front matter `project:`), in the Bereich the facts without one.
    const mine = (facts ?? []).filter((f) => (project ? f.project?.toLowerCase() === project.toLowerCase() : !f.project));
    const done = fertig ?? [];
    // Nothing to show once everything has loaded: no empty full-height card beside the sheet (space audit, 20 Dec).
    if (c && ml && facts && !project && !need.length && !c.meetings?.length && !upcoming.length && !c.notes?.length && !mine.length && !done.length && !docs?.length) return null;
    const row = (it: Item) => (
      <button key={it.id} type="button" className="rd-sc-row" onClick={() => onItem(it)}>
        <span className="rd-sc-ico">
          <Logo k={it.logo} size={18} grey />
        </span>
        <span className="rd-tr rd-sp">{it.title}</span>
      </button>
    );
    const factRow = (f: Fact) => (
      <button key={f.path} type="button" className="rd-sc-row" onClick={() => setNote(f.path)} data-tip={f.hook ?? undefined}>
        <span className="rd-tr rd-sp">{f.title}</span>
        {f.date ? <span className="rd-mono rd-sc-t">{shortDate(f.date)}</span> : null}
      </button>
    );
    return (
      <aside className="rd-side ctx lean" aria-label={`Kontext ${areaName}`} aria-busy={project && page === null ? true : undefined}>
        {/* While the project's page has not arrived: a calm line where it will stand, never an empty surface
            (Alex, 23 Dec: the tab "Kontext" stood empty for two seconds). */}
        {project && page === null && (
          <p className="rd-side-load" role="status">
            Kontext wird geladen …
          </p>
        )}
        {project && <ProjectContextCard name={pname} page={page} onOpen={setNote} />}
        {project && artifacts && <ArtifactCard list={arts} onOpen={(a) => (onArtifact ? onArtifact(a) : window.open(a.url, "_blank", "noreferrer"))} />}
        {done.length > 0 && (
          <SideCard
            icon="check"
            label="Zuletzt fertig"
            list={allF ? done.slice(0, 60) : done.slice(0, 5)}
            count={done.length}
            folded={allF ? 60 : 5}
            max={60}
            foot={
              done.length > 5 ? (
                <button type="button" className="rd-sc-more" onClick={() => setAllF(!allF)} aria-expanded={allF}>
                  {allF ? "Weniger" : `Alle ${done.length} fertigen`}
                </button>
              ) : null
            }
            render={(s) => (
              <button key={s.id} type="button" className="rd-sc-row" onClick={() => onSession?.(s.id)} onContextMenu={menuOf ? (e) => ctx.show(e, menuOf(s)) : undefined} data-tip={s.title}>
                <span className="rd-sc-ico">
                  <Glyph kind={kindOf(s)} />
                </span>
                <CallMark s={s} size={12} />
                <span className="rd-tr rd-sp">{s.title}</span>
                <span className="rd-mono rd-sc-t">{since(activeOf(s))}</span>
              </button>
            )}
          />
        )}
        {mine.length > 0 && (
          <SideCard
            icon="brain"
            label={project ? "Gemerkt" : "Gemerkt im Bereich"}
            list={allG ? mine.slice(0, 60) : mine.slice(0, 5)}
            count={mine.length}
            folded={allG ? 60 : 5}
            max={60}
            foot={
              mine.length > 5 ? (
                <button type="button" className="rd-sc-more" onClick={() => setAllG(!allG)} aria-expanded={allG}>
                  {allG ? "Weniger" : `Alle ${mine.length} anzeigen`}
                </button>
              ) : null
            }
            render={factRow}
          />
        )}
        {need.length > 0 && <SideCard icon="inbox" label="Eingang" list={need} open max={5} render={row} />}
        {!!c?.meetings?.length && (
          <SideCard
            icon="meet"
            label="Termine"
            list={c.meetings}
            open
            max={5}
            render={(m) => (
              <a key={m.id} className="rd-sc-row" href={m.link ?? undefined} target="_blank" rel="noreferrer" onClick={(e) => !m.link && e.preventDefault()} data-tip={[when(m), m.where].filter(Boolean).join(" · ")}>
                <span className="rd-sc-date" aria-label={when(m)}>
                  <span>{whenParts(m).day}</span>
                  <span>{whenParts(m).time ?? ""}</span>
                </span>
                <span className="rd-tr rd-sp">{m.title}</span>
              </a>
            )}
          />
        )}
        {upcoming.length > 0 && (
          <SideCard
            icon="cal"
            label="Meetings"
            list={upcoming.slice(0, 5)}
            open
            render={(m) => (
              <button key={m.id} type="button" className="rd-sc-row" onClick={() => onMeeting?.(m.id)}>
                <span className="rd-sc-date wide">
                  <span>{dayLabel(m.start)}</span>
                  <span>{hm(m.start)}</span>
                </span>
                <span className="rd-tr rd-sp">{titleOf(m)}</span>
              </button>
            )}
          />
        )}
        {!!docs?.length && (
          <SideCard
            icon="files"
            label="Dokumente"
            list={allD ? docs.slice(0, 40) : docs.slice(0, 3)}
            count={docs.length}
            folded={allD ? 40 : 3}
            max={40}
            foot={
              docs.length > 3 ? (
                <button type="button" className="rd-sc-more" onClick={() => setAllD(!allD)}>
                  {allD ? "Weniger" : "Alle Dokumente"}
                </button>
              ) : null
            }
            render={(d) => (
              <button key={d.path} type="button" className="rd-sc-row" {...dragProps(fileRefOf(d.file ?? d.path, "mini", fileUrl(d.path), d.name))} onClick={() => (onDoc ? onDoc(d.path) : window.open(fileUrl(d.path), "_blank", "noreferrer"))} data-tip={d.path}>
                <span className="rd-sc-ico">
                  <Icon name="doc" size={13} />
                </span>
                <span className="rd-tr rd-sp">{d.name}</span>
                <span className="rd-mono rd-sc-t">{ago(d.updated)}</span>
              </button>
            )}
          />
        )}
        {!!c?.notes?.length && (
          <SideCard
            icon="doc"
            label="Notizen"
            list={c.notes}
            folded={4}
            max={12}
            render={(n) => (
              <button key={n.path} type="button" className="rd-sc-row" onClick={() => setNote(n.path)} data-tip={n.path}>
                <span className="rd-tr rd-sp">{n.title}</span>
                <span className="rd-mono rd-sc-t">{ago(n.updated)}</span>
              </button>
            )}
          />
        )}
        {ctx.node}
      </aside>
    );
  }
  return (
    <aside className="rd-side ctx" aria-label={`Kontext ${areaName}`}>
      <SideCard
        icon="inbox"
        label="Eingang"
        list={need}
        open={eingangOpen ?? (need.length > 0 && need.length <= 3)}
        empty="Im Eingang wartet nichts."
        action={
          need.length > 3 ? (
            <button type="button" className="rd-sc-more" onClick={onEingang}>
              Alle im Eingang
            </button>
          ) : null
        }
        render={(it) => (
          <button key={it.id} type="button" className="rd-sc-row" onClick={() => onItem(it)}>
            <span className="rd-sc-ico">
              <Logo k={it.logo} size={18} grey />
            </span>
            <span className="rd-tr rd-sp">{it.title}</span>
          </button>
        )}
      />
      {c?.meetings && (
        <SideCard
          icon="meet"
          label="Termine"
          list={c.meetings}
          open
          max={5}
          empty={c.meetingsError ?? "Diese Woche keine Termine."}
          foot={
            <button type="button" className="rd-sc-more" onClick={() => (location.hash = "kalender")}>
              Kalender öffnen
            </button>
          }
          render={(m) => (
            <a key={m.id} className="rd-sc-row" href={m.link ?? undefined} target="_blank" rel="noreferrer" onClick={(e) => !m.link && e.preventDefault()} data-tip={[when(m), m.where].filter(Boolean).join(" · ")}>
              {(() => {
                const w = whenParts(m);
                return (
                  <span className="rd-sc-date" aria-label={when(m)}>
                    <span>{w.day}</span>
                    <span>{w.time ?? ""}</span>
                  </span>
                );
              })()}
              <span className="rd-tr rd-sp">{m.title}</span>
              {m.link && <Icon name="ext" size={11} />}
            </a>
          )}
        />
      )}
      {area && ml && (
        <SideCard
          icon="cal"
          label="Meetings"
          list={allM ? mlist.slice(0, 40) : mlist.slice(0, 5)}
          count={sorted.length}
          folded={allM ? 40 : 5}
          max={40}
          empty={ml.error ?? (ml.configured ? "Keine Meetings." : "Für Meetings ist kein Vault eingetragen.")}
          foot={
            mlist.length > 5 ? (
              <button type="button" className="rd-sc-more" onClick={() => setAllM(!allM)}>
                {allM ? "Weniger" : "Alle Meetings"}
              </button>
            ) : null
          }
          render={(m) => (
            <button key={m.id} type="button" className="rd-sc-row" onClick={() => onMeeting?.(m.id)} data-tip={[(inSeries.get(m.series) ?? 0) > 1 && `Serie · ${inSeries.get(m.series)} Termine`, m.people.length && names(m.people, 4)].filter(Boolean).join(" · ") || undefined}>
              <span className="rd-sc-date wide" aria-label={m.upcoming ? whenOf(m) : dayLabel(m.start)}>
                <span>{dayLabel(m.start)}</span>
                <span>{m.upcoming ? hm(m.start) : ""}</span>
              </span>
              <span className="rd-tr rd-sp">{titleOf(m)}</span>
              {m.summary.mineOpen > 0 && <Dot kind="b" />}
            </button>
          )}
        />
      )}
      {area && docs && (
        <SideCard
          icon="files"
          label="Dokumente"
          list={allD ? docs.slice(0, 40) : docs.slice(0, 3)}
          count={docs.length}
          folded={allD ? 40 : 3}
          max={40}
          empty="Keine Dokumente."
          foot={
            docs.length > 3 ? (
              <button type="button" className="rd-sc-more" onClick={() => setAllD(!allD)}>
                {allD ? "Weniger" : "Alle Dokumente"}
              </button>
            ) : null
          }
          render={(d) => (
            onDoc ? (
              <button key={d.path} type="button" className="rd-sc-row" {...dragProps(fileRefOf(d.file ?? d.path, "mini", fileUrl(d.path), d.name))} onClick={() => onDoc(d.path)} data-tip={d.path}>
                <span className="rd-sc-ico">
                  <Icon name="doc" size={13} />
                </span>
                <span className="rd-tr rd-sp">{d.name}</span>
                <span className="rd-mono rd-sc-t">{ago(d.updated)}</span>
              </button>
            ) : (
              <a key={d.path} className="rd-sc-row" {...dragProps(fileRefOf(d.file ?? d.path, "mini", fileUrl(d.path), d.name))} href={fileUrl(d.path)} target="_blank" rel="noreferrer" data-tip={d.path}>
                <span className="rd-sc-ico">
                  <Icon name="doc" size={13} />
                </span>
                <span className="rd-tr rd-sp">{d.name}</span>
                <span className="rd-mono rd-sc-t">{ago(d.updated)}</span>
              </a>
            )
          )}
        />
      )}
      {area ? (
        <>
      {c?.offen && (
        <SideCard
          icon="ticket"
          label="Offen in /ops"
          list={c.offen}
          folded={3}
          empty="Keine offenen Punkte."
          action={
            <button type="button" className="rd-sc-more" onClick={() => setNote(`${c.vault}/offen.md`)}>
              offen.md lesen
            </button>
          }
          render={(t, i) => (
            <p key={i} className="rd-sc-mem" title={t}>
              {t}
            </p>
          )}
        />
      )}
      {c?.notes && (
        <SideCard
          icon="doc"
          label="Notizen"
          list={c.notes}
          folded={3}
          max={12}
          empty="Keine Notizen."
          render={(n) => (
            <button key={n.path} type="button" className="rd-sc-row" onClick={() => setNote(n.path)} data-tip={n.path}>
              <span className="rd-tr rd-sp">{n.title}</span>
              <span className="rd-mono rd-sc-t">{ago(n.updated)}</span>
            </button>
          )}
        />
      )}
      {c?.memory && (
        <SideCard
          icon="brain"
          label={area ? "Memory" : "Jeff merkt sich"}
          list={c.memory}
          max={20}
          empty="Nichts gemerkt."
          render={(m, i) =>
            m.path ? (
              <button key={m.path} type="button" className="rd-sc-row" onClick={() => setNote(m.path!)} data-tip={m.hook ?? undefined}>
                <span className="rd-tr rd-sp">{m.title}</span>
              </button>
            ) : (
              <p key={i} className="rd-sc-mem" title={m.title}>
                {m.title}
              </p>
            )
          }
        />
      )}
      <ActivityCard area={area} onOpen={setAct} />
      {c?.crons && (
        <SideCard
          icon="clock"
          label="Crons"
          list={c.crons.filter((x) => x.on)}
          folded={3}
          count={c.crons.filter((x) => x.on).length}
          empty="Keine Crons aktiv."
          foot={c.crons.some((x) => !x.on) ? <p className="rd-sc-e">{c.crons.filter((x) => !x.on).length} pausiert</p> : null}
          render={(j, i) => (
            <div key={i} className={cx("rd-sc-row", "static", !j.on && "off")}>
              <span className="rd-sc-ico">
                <Dot kind={j.on ? (j.lastOk === false ? "r" : "g") : undefined} />
              </span>
              <span className="rd-tr rd-sp">{j.name}</span>
              <span className="rd-mono rd-sc-t">{j.on ? nextRun(j.next) : "pausiert"}</span>
            </div>
          )}
        />
      )}
      {c?.skills && (
        <SideCard
          icon="wand"
          label="Skills"
          list={c.skills}
          max={60}
          folded={0}
          render={(s) => (
            <span key={s} className="rd-sc-skill rd-mono">
              {s}
            </span>
          )}
        />
      )}
        </>
      ) : (
        <>
      {c?.crons && (
        <SideCard
          icon="clock"
          label="Crons"
          list={c.crons.filter((x) => x.on)}
          folded={3}
          count={c.crons.filter((x) => x.on).length}
          empty="Keine Crons aktiv."
          foot={c.crons.some((x) => !x.on) ? <p className="rd-sc-e">{c.crons.filter((x) => !x.on).length} pausiert</p> : null}
          render={(j, i) => (
            <div key={i} className={cx("rd-sc-row", "static", !j.on && "off")}>
              <span className="rd-sc-ico">
                <Dot kind={j.on ? (j.lastOk === false ? "r" : "g") : undefined} />
              </span>
              <span className="rd-tr rd-sp">{j.name}</span>
              <span className="rd-mono rd-sc-t">{j.on ? nextRun(j.next) : "pausiert"}</span>
            </div>
          )}
        />
      )}
          {/* Jeff's page: only Eingang, Termine and Crons stay open; the rest folds into "Mehr" (one line when closed). */}
          <MoreCard start={moreOpen}>
      {c?.offen && (
        <SideCard
          icon="ticket"
          label="Offen in /ops"
          list={c.offen}
          folded={3}
          empty="Keine offenen Punkte."
          action={
            <button type="button" className="rd-sc-more" onClick={() => setNote(`${c.vault}/offen.md`)}>
              offen.md lesen
            </button>
          }
          render={(t, i) => (
            <p key={i} className="rd-sc-mem" title={t}>
              {t}
            </p>
          )}
        />
      )}
      {c?.notes && (
        <SideCard
          icon="doc"
          label="Notizen"
          list={c.notes}
          folded={3}
          max={12}
          empty="Keine Notizen."
          render={(n) => (
            <button key={n.path} type="button" className="rd-sc-row" onClick={() => setNote(n.path)} data-tip={n.path}>
              <span className="rd-tr rd-sp">{n.title}</span>
              <span className="rd-mono rd-sc-t">{ago(n.updated)}</span>
            </button>
          )}
        />
      )}
      {c?.memory && (
        <SideCard
          icon="brain"
          label={area ? "Memory" : "Jeff merkt sich"}
          list={c.memory}
          max={20}
          empty="Nichts gemerkt."
          render={(m, i) =>
            m.path ? (
              <button key={m.path} type="button" className="rd-sc-row" onClick={() => setNote(m.path!)} data-tip={m.hook ?? undefined}>
                <span className="rd-tr rd-sp">{m.title}</span>
              </button>
            ) : (
              <p key={i} className="rd-sc-mem" title={m.title}>
                {m.title}
              </p>
            )
          }
        />
      )}
      <ActivityCard area={area} onOpen={setAct} />
      {c?.skills && (
        <SideCard
          icon="wand"
          label="Skills"
          list={c.skills}
          max={60}
          folded={0}
          render={(s) => (
            <span key={s} className="rd-sc-skill rd-mono">
              {s}
            </span>
          )}
        />
      )}
          </MoreCard>
        </>
      )}
      {c && area && !c.vault && <p className="rd-sc-e">Kein Ordner in /ops für {areaName} ({c.vaultWant}).</p>}
    </aside>
  );
}

// ---------------------------------------------------------------- beside a session

export type TeamRow = { id: string; goal: string; state: "running" | "done" | "failed"; tool?: string; took?: number; child?: string; depth: number; /** a background worker (tracked process), not a subagent */ proc?: string; since?: number };

/** Live subagents (events) over the stored ones (state.db): one row per subagent, newest last. */
export function teamOf(stored: StoredAgent[], live: LiveAgent[]): TeamRow[] {
  const rows: TeamRow[] = stored.map((a) => ({ id: a.id, goal: a.goal, state: a.ended ? "done" : Date.now() - a.started < 6 * 3600e3 ? "running" : "done", took: a.ended ? (a.ended - a.started) / 1000 : undefined, child: a.id, depth: a.depth }));
  for (const l of live) {
    const r = rows.find((x) => (l.child && x.child === l.child) || x.id === l.id);
    if (r) Object.assign(r, { state: l.status, tool: l.tool, took: l.took ?? r.took, goal: l.goal || r.goal });
    else rows.push({ id: l.id, goal: l.goal || "Subagent", state: l.status, tool: l.tool, took: l.took, child: l.child, depth: 1 });
  }
  return rows;
}

export type SessionFile = { path: string; name: string; how: "geschrieben" | "gelesen" | "angehängt" | "erstellt" };

export function SessionSide({ agent, mode, state, team, servers, files, earlier, peek, onPeek, onSession, onFile, fileSrc, actions = [] }: { agent: string; mode: JeffMode; state: string; team: TeamRow[]; /** servers and watchers the session left running: quiet rows with their own stop (ServerBadge.tsx) */ servers?: { sid: string; list: SessionWorker[] }; files: SessionFile[]; earlier: Session[]; peek: string | null; onPeek: (r: TeamRow | null) => void; onSession: (id: string) => void; onFile?: (path: string) => void; /** where the app reads a file of this session */ fileSrc?: (path: string) => string; actions?: CtxItem[] }) {
  const running = team.filter((t) => t.state === "running").length;
  return (
    <aside className="rd-side" aria-label="Session">
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <Icon name="team" size={13} />
          <span className="rd-sp">Agenten</span>
          {team.length > 0 && <span className="rd-mono">{running ? `${running} laufen` : team.length}</span>}
          <span className="rd-sc-chev" aria-hidden />
        </div>
        <div className="rd-col">
          <button type="button" className={cx("rd-sc-row", "rd-sc-agent", !peek && "on")} onClick={() => onPeek(null)} aria-current={!peek || undefined}>
            <JeffAvatar k="side-main" size={20} mode={mode} />
            <span className="rd-tr rd-sp">{agent}</span>
            <span className="rd-sc-t">{state}</span>
          </button>
          {team.map((t) => (
            <button
              key={t.id}
              type="button"
              className={cx("rd-sc-row", "rd-sc-agent", !!peek && peek === (t.child ?? t.proc) && "on")}
              style={{ "--depth": t.depth } as React.CSSProperties}
              onClick={() => (t.child || t.proc ? onPeek(t) : info("Diesen Subagenten hat Hermes nicht gespeichert."))}
              aria-current={(!!peek && peek === (t.child ?? t.proc)) || undefined}
              data-tip={t.goal.length > 40 ? t.goal : undefined}
            >
              {t.state === "running" ? <Spinner /> : <Dot kind={t.state === "failed" ? "r" : undefined} />}
              <span className="rd-col rd-sp" style={{ minWidth: 0 }}>
                <span className="rd-tr">{t.goal}</span>
                {t.state === "running" && t.tool && <span className="rd-tr rd-sc-t">{t.tool}</span>}
              </span>
              <span className={cx("rd-sc-t", t.state === "running" && "rd-grn")}>{t.state === "running" ? (t.since ? `läuft · ${dur((Date.now() - t.since) / 1000)}` : "läuft") : t.state === "failed" ? "Fehler" : t.took ? dur(t.took) : "fertig"}</span>
            </button>
          ))}
          {servers?.list.map((w) => (
            <div key={w.id} className="rd-sc-row rd-sc-srv" data-tip={w.label}>
              {w.wait ? <WaitBadge sid={servers.sid} w={w} /> : <ServerBadge sid={servers.sid} w={w} />}
            </div>
          ))}
          {!team.length && !servers?.list.length && <p className="rd-sc-e">{agent} arbeitet allein. Startet er Subagenten oder Hintergrund-Worker, stehen sie hier.</p>}
        </div>
      </section>
      {files.length > 0 && (
        <SideCard
          icon="files"
          label="Dateien"
          list={files}
          max={12}
          open={files.length <= 4}
          render={(f) => (
            <button
              key={f.path + f.how}
              type="button"
              className="rd-sc-row"
              {...dragProps(fileRefOf(f.path, "mini", fileSrc?.(f.path), f.name))}
              data-tip={f.path}
              onClick={() => {
                // What Jeff made or stored opens in the viewer beside the chat; a file it only read or wrote
                // elsewhere is not served (media.ts), so its path is copied instead.
                const served = /\/\.hermes\/(profiles\/[^/]+\/)?cache\//.test(f.path) || f.how === "erstellt";
                if (served && onFile) onFile(f.path);
                else void navigator.clipboard.writeText(f.path).then(() => info("Pfad kopiert."), () => info(f.path));
              }}
            >
              <Icon name="doc" size={13} />
              <span className="rd-tr rd-sp">{f.name}</span>
              <span className="rd-sc-t">{f.how}</span>
            </button>
          )}
        />
      )}
      {earlier.length > 0 && (
        <SideCard
          icon="talk"
          label="Frühere Sessions"
          list={earlier}
          max={8}
          render={(s) => (
            <button key={s.id} type="button" className="rd-sc-row" {...dragProps(sessionRef(s, s.title))} onClick={() => onSession(s.id)}>
              {s.state === "running" ? <Spinner /> : <Dot kind={s.state === "waiting" || s.state === "replied" ? "b" : undefined} />}
              <CallMark s={s} size={12} />
              <span className="rd-tr rd-sp">{s.title}</span>
              <span className="rd-mono rd-sc-t">{new Date(s.updatedAt).toDateString() === new Date().toDateString() ? hhmm(s.updatedAt) : shortDate(s.updatedAt)}</span>
            </button>
          )}
        />
      )}
      <SideActions items={actions} />
    </aside>
  );
}

// ---------------------------------------------------------------- beside a T3 Code session ("Arbeit")

const STATE_T3: Record<string, string> = { running: "Läuft", waiting: "Braucht dich", failed: "Fehler", done: "Fertig", idle: "Bereit" };
const FILE_ST: Record<string, string> = { A: "neu", D: "gelöscht", R: "umbenannt", M: "" };

/** The work of a T3 session: where it runs, what it does now, what it changed, its PR. */
export function T3Side({ s, summary, items, status, host, work, workError, earlier, onSession, actions = [] }: { s: Session; summary: T3Summary | null; items: T3Item[]; status: string | null; host: string | null; work: T3Work | null; workError: string | null; earlier: Session[]; onSession: (id: string) => void; actions?: CtxItem[] }) {
  const st = summary?.state ?? "idle";
  const subs = items.filter((x): x is Extract<T3Item, { kind: "subagent" }> => x.kind === "subagent");
  const tools = items.filter((x) => x.kind === "tool").length;
  const pr = work?.pr;
  return (
    <aside className="rd-side" aria-label="Arbeit">
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <Logo k="t3" size={18} />
          <span className="rd-sp">T3 Code · {host ?? "MacBook"}</span>
          {/* the open session turns in its list row and the status pill already: here the ring stands still */}
          {st === "running" ? <Spinner still /> : <Dot kind={st === "waiting" ? "b" : st === "failed" ? "r" : undefined} />}
        </div>
        <p className="rd-sc-e" style={{ color: "var(--ink2)" }}>
          {STATE_T3[st] ?? st}
          {st === "running" && status ? ` · ${status}` : ""}
        </p>
        {summary?.model && <p className="rd-sc-e rd-mono">{summary.model}{tools ? ` · ${tools} Schritte` : ""}</p>}
        {summary?.link && (
          <button type="button" className="rd-sc-more" onClick={() => window.open(summary.link!, "_blank")}>
            In T3 öffnen
          </button>
        )}
      </section>
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <Icon name="branch" size={13} />
          <span className="rd-sp">Worktree</span>
        </div>
        <p className="rd-sc-e rd-mono rd-tr" title={work?.cwd ?? summary?.cwd ?? undefined}>
          {work?.branch ?? summary?.branch ?? "–"}
        </p>
        {(summary?.project || work?.base) && (
          <p className="rd-sc-e">
            {summary?.project?.name ?? ""}
            {work?.base ? ` · von ${work.base.replace(/^origin\//, "")}` : ""}
          </p>
        )}
        {workError && !work && <p className="rd-sc-e">{workError}</p>}
      </section>
      {pr && (
        <section className="rd-sc">
          <a className="rd-sc-row" href={pr.url} target="_blank" rel="noreferrer">
            <Icon name="branch" size={13} />
            <span className="rd-tr rd-sp">
              PR #{pr.number}
              {pr.draft ? " · Entwurf" : pr.state === "MERGED" ? " · gemergt" : pr.state === "CLOSED" ? " · geschlossen" : ""}
            </span>
            {pr.checks && <span className={cx("rd-sc-t", pr.checks === "pass" && "rd-grn", pr.checks === "fail" && "rd-red")}>{pr.checks === "pass" ? "Checks grün" : pr.checks === "fail" ? "Checks rot" : "Checks laufen"}</span>}
            <Icon name="ext" size={11} />
          </a>
        </section>
      )}
      {work && (
        <SideCard
          icon="files"
          label="Änderungen"
          list={work.files}
          max={20}
          open={work.files.length <= 5}
          count={work.files.length ? `+${work.add} −${work.del}` : undefined}
          empty={work.untracked ? `${work.untracked} neue Dateien, noch nicht hinzugefügt.` : "Keine Änderungen."}
          foot={work.files.length && work.untracked ? <p className="rd-sc-e">dazu {work.untracked} neue, nicht hinzugefügt</p> : null}
          render={(f) => (
            <button key={f.path} type="button" className="rd-sc-row" data-tip={f.path} {...dragProps(fileRefOf(work.cwd ? `${work.cwd}/${f.path}` : f.path, "mac"))} onClick={() => void navigator.clipboard.writeText(f.path).then(() => info("Pfad kopiert."), () => info(f.path))}>
              <span className="rd-tr rd-sp">{f.path.split("/").pop()}</span>
              {FILE_ST[f.status[0]] && <span className="rd-sc-t">{FILE_ST[f.status[0]]}</span>}
              <span className="rd-mono rd-sc-t">
                <span className="rd-grn">+{f.add}</span> <span className="rd-red">−{f.del}</span>
              </span>
            </button>
          )}
        />
      )}
      {subs.length > 0 && (
        <SideCard
          icon="team"
          label="Subagenten"
          list={subs}
          open
          count={subs.some((x) => x.status === "running") ? `${subs.filter((x) => x.status === "running").length} laufen` : subs.length}
          render={(a) => (
            <div key={a.id} className="rd-sc-row static" data-tip={a.result ? a.result.slice(0, 300) : undefined}>
              {a.status === "running" ? <Spinner /> : <Dot kind={a.status === "failed" ? "r" : undefined} />}
              <span className="rd-tr rd-sp">{a.title}</span>
              <span className="rd-sc-t">{a.status === "running" ? "läuft" : a.status === "failed" ? "Fehler" : "fertig"}</span>
            </div>
          )}
        />
      )}
      {earlier.length > 0 && (
        <SideCard
          icon="talk"
          label="Frühere Sessions"
          list={earlier}
          max={8}
          render={(x) => (
            <button key={x.id} type="button" className="rd-sc-row" {...dragProps(sessionRef(x, x.title))} onClick={() => onSession(x.id)}>
              {x.state === "running" ? <Spinner /> : <Dot kind={x.state === "waiting" || x.state === "replied" ? "b" : undefined} />}
              <span className="rd-tr rd-sp">{x.title}</span>
              {x.harness.startsWith("t3") && <span className="rd-t3b">T3</span>}
            </button>
          )}
        />
      )}
      <SideActions items={actions} />
    </aside>
  );
}

/** The session's own actions (archive, move, copy the id, delete) at the foot of its side column. */
function SideActions({ items: given }: { items: CtxItem[] }) {
  const items = flatItems(given);
  const [asking, setAsking] = useState<number | null>(null);
  const [typing, setTyping] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <section className={cx("rd-sc", open && "open")}>
      <button type="button" className="rd-sc-h" onClick={() => (setOpen(!open), setAsking(null))} aria-expanded={open}>
        <Icon name="dots" size={13} />
        <span className="rd-sp">Aktionen</span>
        <Icon name={open ? "down" : "right"} size={11} />
      </button>
      {open && (
        <div className="rd-col">
          {items.map((it, i) => {
            if ("sep" in it) return i === 0 || "sep" in (items[i - 1] ?? {}) ? null : <div key={i} className="rd-sep" />;
            if ("heading" in it) return <p key={i} className="rd-sc-e" style={{ padding: "var(--s15) var(--s2) var(--s05)" }}>{it.heading}</p>;
            if ("ask" in it)
              return typing === i ? (
                <AskField key={i} placeholder={it.ask} submit={(t) => it.submit(t).then((r) => r !== null && setTyping(null))} onCancel={() => setTyping(null)} />
              ) : (
                <button key={i} type="button" className="rd-sc-row" onClick={() => (setAsking(null), setTyping(i))}>
                  {it.icon ? <Icon name={it.icon} size={13} /> : <span style={{ width: 13 }} />}
                  <span className="rd-tr rd-sp">{it.label}</span>
                </button>
              );
            const ask = asking === i;
            return (
              <button
                key={i}
                type="button"
                className={cx("rd-sc-row", it.danger && "rd-red")}
                disabled={it.disabled}
                onClick={() => {
                  if (it.danger && !ask) return setAsking(i);
                  setAsking(null);
                  it.run();
                }}
              >
                {it.icon ? <Icon name={it.icon} size={13} /> : <span style={{ width: 13 }} />}
                <span className="rd-tr rd-sp">{ask ? it.danger : it.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
