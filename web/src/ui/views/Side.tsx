// The side column (DESIGN.md "Side column"): a floating 264px column of quiet cards beside the one main thing.
// Beside Jeff and a Bereich it holds the context Jeff works with (Eingang, Termine, Memory, Crons, Skills);
// beside a session it holds that session's team (the agent and its subagents), its files and the earlier
// sessions of the same Bereich. Every card comes from a real source; a card without one is left out.
import { useState, type ReactNode } from "react";
import { nextRun, useAreaContext, when, type StoredAgent } from "../../lib/context.ts";
import type { LiveAgent } from "../../lib/hermes.ts";
import type { Session } from "../../lib/sessions.ts";
import type { Item } from "../eingang/model.ts";
import { info } from "../eingang/store.ts";
import { cx, Dot, Icon, JeffAvatar, Logo, type IconName, type JeffMode } from "../ui.tsx";

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const dur = (s: number) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1).replace(".", ",")} h`);

/** One card: label and count; folded it shows its first entry, open all of them (at most `max`). */
export function SideCard<T>({ icon, label, list, render, empty, max = 8, open: start = false, action, folded = 1, count, foot }: { icon: IconName; label: string; list: T[]; render: (x: T, i: number) => ReactNode; empty?: string; max?: number; open?: boolean; action?: ReactNode; folded?: number; count?: string | number; foot?: ReactNode }) {
  const [open, setOpen] = useState(start);
  const many = list.length > folded;
  const shown = open ? list.slice(0, max) : list.slice(0, folded);
  return (
    <section className={cx("rd-sc", open && many && "open")}>
      <button type="button" className="rd-sc-h" onClick={() => many && setOpen(!open)} aria-expanded={many ? open : undefined} disabled={!many}>
        <Icon name={icon} size={13} />
        <span className="rd-sp">{label}</span>
        {(count ?? list.length) ? <span className="rd-mono">{count ?? list.length}</span> : null}
        {many && <Icon name={open ? "down" : "right"} size={11} />}
      </button>
      {action}
      {!list.length && empty && <p className="rd-sc-e">{empty}</p>}
      <div className="rd-col">{shown.map((x, i) => render(x, i))}</div>
      {open && list.length > max && <p className="rd-sc-e">und {list.length - max} weitere</p>}
      {foot}
    </section>
  );
}

// ---------------------------------------------------------------- beside Jeff and a Bereich

/** `area` "" = the Jeff page (Jeff's own profile, every calendar). `need`: Eingang items for this place. */
export function KontextSide({ area, areaName, need, onItem, onEingang }: { area: string; areaName: string; need: Item[]; onItem: (it: Item) => void; onEingang: () => void }) {
  const c = useAreaContext(area);
  return (
    <aside className="rd-side" aria-label={`Kontext ${areaName}`}>
      <SideCard
        icon="inbox"
        label="Eingang"
        list={need}
        open={need.length > 0 && need.length <= 3}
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
            <Logo k={it.logo} size={18} grey />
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
          render={(m) => (
            <a key={m.id} className="rd-sc-row" href={m.link ?? undefined} target="_blank" rel="noreferrer" onClick={(e) => !m.link && e.preventDefault()} data-tip={m.where ?? undefined}>
              <span className="rd-mono rd-sc-t">{when(m)}</span>
              <span className="rd-tr rd-sp">{m.title}</span>
              {m.link && <Icon name="ext" size={11} />}
            </a>
          )}
        />
      )}
      {c?.memory && (
        <SideCard
          icon="brain"
          label="Memory"
          list={c.memory}
          empty="Noch nichts gemerkt."
          render={(m, i) => (
            <p key={i} className="rd-sc-mem" title={m}>
              {m}
            </p>
          )}
        />
      )}
      {c?.crons && (
        <SideCard
          icon="clock"
          label="Crons"
          list={c.crons.filter((x) => x.on)}
          folded={3}
          count={c.crons.filter((x) => x.on).length}
          empty="Kein Cron aktiv."
          foot={c.crons.some((x) => !x.on) ? <p className="rd-sc-e">{c.crons.filter((x) => !x.on).length} pausiert</p> : null}
          render={(j, i) => (
            <div key={i} className={cx("rd-sc-row", "static", !j.on && "off")}>
              <Dot kind={j.on ? (j.lastOk === false ? "r" : "g") : undefined} />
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
      {c && !c.memory && !c.meetings && <p className="rd-sc-e">Für {areaName} ist noch kein Hermes-Profil eingetragen (config: areas[].hermes.profile).</p>}
    </aside>
  );
}

// ---------------------------------------------------------------- beside a session

export type TeamRow = { id: string; goal: string; state: "running" | "done" | "failed"; tool?: string; took?: number; child?: string; depth: number };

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

export function SessionSide({ agent, mode, state, team, files, earlier, peek, onPeek, onSession }: { agent: string; mode: JeffMode; state: string; team: TeamRow[]; files: SessionFile[]; earlier: Session[]; peek: string | null; onPeek: (r: TeamRow | null) => void; onSession: (id: string) => void }) {
  const running = team.filter((t) => t.state === "running").length;
  return (
    <aside className="rd-side" aria-label="Session">
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <Icon name="team" size={13} />
          <span className="rd-sp">Agenten</span>
          {team.length > 0 && <span className="rd-mono">{running ? `${running} laufen` : team.length}</span>}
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
              className={cx("rd-sc-row", "rd-sc-agent", peek === t.child && "on")}
              style={{ paddingLeft: 8 + (t.depth - 1) * 12 }}
              onClick={() => (t.child ? onPeek(t) : info("Diesen Subagenten hat Hermes nicht gespeichert."))}
              aria-current={peek === t.child || undefined}
              data-tip={t.goal.length > 40 ? t.goal : undefined}
            >
              <Dot kind={t.state === "running" ? "g" : t.state === "failed" ? "r" : undefined} />
              <span className="rd-col rd-sp" style={{ minWidth: 0 }}>
                <span className="rd-tr">{t.goal}</span>
                {t.state === "running" && t.tool && <span className="rd-tr rd-sc-t">{t.tool}</span>}
              </span>
              <span className={cx("rd-sc-t", t.state === "running" && "rd-grn")}>{t.state === "running" ? "läuft" : t.state === "failed" ? "Fehler" : t.took ? dur(t.took) : "fertig"}</span>
            </button>
          ))}
          {!team.length && <p className="rd-sc-e">{agent} arbeitet allein. Startet er Subagenten, stehen sie hier.</p>}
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
              data-tip={f.path}
              onClick={() => {
                if (/\/\.hermes\/(profiles\/[^/]+\/)?cache\//.test(f.path)) window.open(`/api/media?path=${encodeURIComponent(f.path)}`, "_blank", "noreferrer");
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
            <button key={s.id} type="button" className="rd-sc-row" onClick={() => onSession(s.id)}>
              <Dot kind={s.state === "running" ? "g" : s.state === "waiting" || s.state === "replied" ? "b" : undefined} />
              <span className="rd-tr rd-sp">{s.title}</span>
              <span className="rd-mono rd-sc-t">{new Date(s.updatedAt).toDateString() === new Date().toDateString() ? hhmm(s.updatedAt) : new Date(s.updatedAt).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}</span>
            </button>
          )}
        />
      )}
    </aside>
  );
}
