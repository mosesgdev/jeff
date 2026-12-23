// Kalender → Planen: Time-Blocking for a day or a week (PRODUCT.md "Kalender", DESIGN.md "Planen").
// Left the open work (sessions that need Alex, each Bereich's projects, free tasks), in the middle the time grid with
// the free stretches of the working day, right the planned focus time per Bereich or the chosen block.
// Dragging work into the grid writes a block into Alex's Google calendar (server/plan: no guests, no Meet, no mail,
// a popup at the start); dragging a block moves it (also to another day of the week), its lower edge changes its
// length. Other people's events are shown, never changed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, type JeffConfig } from "../../lib/api.ts";
import { addDays, dayStart, rangeOf, sameDay, span, useCalendarRange, type CalEvent } from "../../lib/calendar.ts";
import { deFormat } from "../../lib/dates.ts";
import { onLive } from "../../lib/live.ts";
import { addBlock, addTask, changeBlock, removeBlock, removeTask, setWork, usePlan, type BlockKind, type PlanBlock } from "../../lib/plan.ts";
import { atHour, dur, freeGaps, H, moved, perArea, resized, snap, type Span } from "../../lib/planTime.ts";
import type { Project } from "../../lib/projects.ts";
import { useSessions } from "../../lib/sessions.ts";
import { areaLooks, type AreaLook } from "../areas.ts";
import { info } from "../eingang/store.ts";
import { Button, Field, Icon, IconButton, Swatch, Switch, Tabs, cx } from "../ui.tsx";

export type PlanView = "day" | "week";
/** Something to plan: a session, a project (`ref` = `<area>/<project id>`) or a free task. */
type Work = { key: string; kind: BlockKind; title: string; area: string | null; min: number; ref: string | null };
/** Default lengths (Alex, 21 Dec): a session 45 min, a project 1 h 30, a task 30 min. */
const MIN: Record<BlockKind, number> = { session: 45, project: 90, task: 30 };
const MIME = "text/x-jeff-work";

const hm = (t: number) => deFormat(t, { hour: "2-digit", minute: "2-digit" });
const de = (t: number, o: Intl.DateTimeFormatOptions) => deFormat(t, o);
const fail = (e: unknown) => info(String((e as Error)?.message ?? e));
const timedOn = (list: CalEvent[], day: number) => list.filter((e) => !e.allDay && !e.jeff && span(e).s < addDays(day, 1) && span(e).e > day);
const allDayOn = (list: CalEvent[], day: number) => list.filter((e) => e.allDay && span(e).s < addDays(day, 1) && span(e).e > day);

export function PlanPage({ start = "day", onExit, onSession, onView }: { start?: PlanView; onExit: () => void; onSession?: (id: string) => void; onView?: (view: string) => void }) {
  const [view, setView] = useState<PlanView>(start);
  const [anchor, setAnchor] = useState(() => dayStart(Date.now()));
  const [looks, setLooks] = useState<AreaLook[]>([]);
  useEffect(() => void get<JeffConfig>("/api/config").then((c) => setLooks(areaLooks(c)), () => {}), []);
  const r = useMemo(() => rangeOf(view, anchor), [view, anchor]);
  const { events, error, reload } = useCalendarRange(r.from, r.to);
  const list = events ?? [];
  const plan = usePlan();
  const work = plan?.work ?? [8, 19];
  // The week: Monday to Friday, the weekend when something is on it.
  const days = view === "day" ? [anchor] : r.days.filter((d, i) => i < 5 || sameDay(d, Date.now()) || list.some((e) => span(e).s < addDays(d, 1) && span(e).e > d) || (plan?.blocks ?? []).some((b) => sameDay(b.s, d)));
  const blocks = (plan?.blocks ?? []).filter((b) => days.some((d) => sameDay(d, b.s)));
  const [sel, setSel] = useState<string | null>(null);
  const [pending, setPending] = useState<(Span & { key: string; title: string; area: string | null })[]>([]);
  const chosen = blocks.find((b) => b.id === sel) ?? null;
  const open = useOpenWork(looks, plan?.tasks ?? []);
  const color = (area: string | null) => looks.find((a) => a.id === area)?.color ?? "var(--ink3)";

  const place = (w: Work, s: number) => {
    const p = { key: `${w.key}@${s}`, title: w.title, area: w.area, s, e: s + w.min * 60_000 };
    setPending((x) => [...x, p]);
    addBlock({ title: w.title, area: w.area, kind: w.kind, ref: w.ref, s: p.s, e: p.e })
      .then((b) => setSel(b.id), fail)
      .finally(() => setPending((x) => x.filter((y) => y.key !== p.key)));
  };
  /** Without dragging (a click on the row): the first free stretch that fits, from now on, in the shown days. */
  const placeFirst = (w: Work) => {
    for (const d of days) {
      const busy = [...timedOn(list, d).map(span), ...blocks];
      const g = freeGaps(d, busy, work, w.min * 60_000).find((x) => x.e > Date.now() && Math.min(x.e, x.e) - Math.max(x.s, snap(Date.now() + 7.5 * 60_000)) >= w.min * 60_000);
      if (g) return place(w, Math.max(g.s, snap(Date.now() + 7.5 * 60_000)));
    }
    info(view === "day" ? "Heute ist keine Lücke mehr frei, die passt." : "Diese Woche ist keine Lücke mehr frei, die passt.");
  };

  const step = (n: number) => (setSel(null), setAnchor((a) => addDays(a, view === "day" ? n : 7 * n)));
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") setSel(null);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "t") (setAnchor(dayStart(Date.now())), setSel(null));
      else if (e.key === "d") setView("day");
      else if (e.key === "w") setView("week");
      else if (e.key === "p") onExit();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const label = view === "day" ? de(anchor, { weekday: "long", day: "numeric", month: "long" }) : `${de(days[0], { day: "numeric" })}.–${de(days[days.length - 1], { day: "numeric", month: "long" })}`;
  return (
    <div className="kal plan">
      <header className="rd-phead kal-h">
        <h1 className="rd-h1">Kalender</h1>
        <span className="rd-phead-sub rd-tr">{label}</span>
        <span className="rd-sp" />
        {error && (
          <button type="button" className="kal-err" onClick={reload}>
            {error} · neu laden
          </button>
        )}
        <Tabs<PlanView>
          value={view}
          onChange={(v) => (setView(v), setSel(null))}
          options={[
            ["day", "Tag"],
            ["week", "Woche"],
          ]}
        />
        <Button size="sm" variant="blue" icon="calck" onClick={onExit} tip="Planen beenden (P)" aria-pressed>
          Planen
        </Button>
        <div className="kal-nav">
          <IconButton icon="left" label="Zurück (←)" onClick={() => step(-1)} />
          <Button size="sm" onClick={() => (setAnchor(dayStart(Date.now())), setSel(null))} tip="Heute (T)">
            Heute
          </Button>
          <IconButton icon="right" label="Weiter (→)" onClick={() => step(1)} />
        </div>
      </header>
      <div className="kal-b">
        <OpenWork open={open} looks={looks} onPlace={placeFirst} onTask={(t) => void addTask(t).catch(fail)} onTaskDone={(id) => void removeTask(id)} />
        <div className={cx("kal-main", (events === null || !plan) && "loading")}>
          <PlanGrid days={days} list={list} blocks={blocks} pending={pending} work={work} sel={sel} color={color} onSel={setSel} onDrop={place} onChange={(id, s, e) => void changeBlock(id, { s, e }).catch(fail)} />
        </div>
        <aside className="rd-side kal-insp" aria-label={chosen ? "Block" : "Geplant"}>
          {chosen ? (
            <BlockInspector
              b={chosen}
              look={looks.find((a) => a.id === chosen.area)}
              onClose={() => setSel(null)}
              onOpen={() => (chosen.kind === "session" && chosen.ref ? onSession?.(chosen.ref) : chosen.kind === "project" && chosen.ref && chosen.area ? onView?.(`bereich:${chosen.area}/${encodeURIComponent(chosen.ref.slice(chosen.ref.indexOf("/") + 1))}`) : undefined)}
              onRemind={(v) => void changeBlock(chosen.id, { remind: v }).catch(fail)}
              onDelete={() => (setSel(null), void removeBlock(chosen.id).catch(fail))}
            />
          ) : (
            <Summary days={days} view={view} list={list} blocks={blocks} work={work} looks={looks} />
          )}
        </aside>
      </div>
    </div>
  );
}

/** Open work: sessions that need Alex, each Bereich's newest open projects, the free tasks. */
function useOpenWork(looks: AreaLook[], tasks: { id: string; title: string; area: string | null }[]): Work[] {
  const { sessions } = useSessions();
  const need: Work[] = sessions
    .filter((s) => !s.archived && !s.side && !(s.parent && !s.branch) && (s.state === "waiting" || s.state === "replied"))
    .sort((a, b) => (b.stateAt ?? b.updatedAt) - (a.stateAt ?? a.updatedAt))
    .slice(0, 6)
    .map((s) => ({ key: `session:${s.id}`, kind: "session", title: s.title, area: s.area, min: MIN.session, ref: s.id }));
  const [projects, setProjects] = useState<Work[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => onLive("projects.changed", () => setTick((x) => x + 1)), []);
  const ids = looks.map((a) => a.id).join();
  useEffect(() => {
    if (!ids) return;
    let live = true;
    Promise.all(
      looks.map((a) =>
        get<{ projects: Project[] }>(`/api/projects?area=${encodeURIComponent(a.id)}`).then(
          (l) => l.projects.filter((p) => !p.closed).sort((x, y) => y.updated - x.updated).slice(0, 4).map((p): Work => ({ key: `project:${a.id}/${p.id}`, kind: "project", title: p.name, area: a.id, min: MIN.project, ref: `${a.id}/${p.id}` })),
          () => [] as Work[],
        ),
      ),
    ).then((x) => live && setProjects(x.flat()));
    return () => void (live = false);
  }, [ids, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return [...need, ...projects, ...tasks.map((t): Work => ({ key: `task:${t.id}`, kind: "task", title: t.title, area: t.area, min: MIN.task, ref: t.id }))];
}

function OpenWork({ open, looks, onPlace, onTask, onTaskDone }: { open: Work[]; looks: AreaLook[]; onPlace: (w: Work) => void; onTask: (t: string) => void; onTaskDone: (id: string) => void }) {
  const [t, setT] = useState("");
  const row = (w: Work) => (
    <div key={w.key} className="rd-sc-row plan-w" draggable onDragStart={(e) => (e.dataTransfer.setData(MIME, JSON.stringify(w)), (e.dataTransfer.effectAllowed = "copy"))}>
      <button type="button" className="plan-w-b" onClick={() => onPlace(w)} data-tip="In die nächste freie Lücke, oder ins Raster ziehen">
        {w.kind === "session" ? <i className="plan-need" /> : <i className="kal-dot" style={{ background: looks.find((a) => a.id === w.area)?.color ?? "var(--ink3)" }} />}
        <span className="rd-tr rd-sp">{w.title}</span>
        <span className="rd-sc-t">{dur(w.min * 60_000)}</span>
      </button>
      {w.kind === "task" && w.ref && <IconButton icon="check" label="Erledigt" className="plan-w-x" onClick={() => onTaskDone(w.ref!)} />}
    </div>
  );
  const need = open.filter((w) => w.kind === "session");
  const tasks = open.filter((w) => w.kind === "task");
  return (
    <aside className="rd-side plan-open" aria-label="Offene Arbeit">
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <span className="rd-sp">Braucht dich</span>
          {need.length > 0 && <span className="rd-mono">{need.length}</span>}
        </div>
        {need.length ? need.map(row) : <p className="rd-sc-e">Nichts wartet auf dich.</p>}
      </section>
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <span className="rd-sp">Projekte</span>
        </div>
        {looks.map((a) => {
          const ps = open.filter((w) => w.kind === "project" && w.area === a.id);
          return ps.length ? (
            <div key={a.id} className="rd-col plan-area">
              <span className="rd-lbl plan-al">
                <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={12} />
                {a.name}
              </span>
              {ps.map(row)}
            </div>
          ) : null;
        })}
        {!open.some((w) => w.kind === "project") && <p className="rd-sc-e">Keine offenen Projekte.</p>}
      </section>
      <section className="rd-sc">
        <div className="rd-sc-h static">
          <span className="rd-sp">Aufgaben</span>
        </div>
        {tasks.map(row)}
        <form className="plan-add" onSubmit={(e) => (e.preventDefault(), t.trim() && (onTask(t.trim()), setT("")))}>
          <Field value={t} onChange={(e) => setT(e.target.value)} placeholder="Aufgabe hinzufügen …" aria-label="Aufgabe hinzufügen" />
        </form>
      </section>
    </aside>
  );
}

type Drag = { id: string; s: number; e: number };

function PlanGrid({ days, list, blocks, pending, work, sel, color, onSel, onDrop, onChange }: { days: number[]; list: CalEvent[]; blocks: PlanBlock[]; pending: (Span & { key: string; title: string; area: string | null })[]; work: [number, number]; sel: string | null; color: (a: string | null) => string; onSel: (id: string | null) => void; onDrop: (w: Work, s: number) => void; onChange: (id: string, s: number, e: number) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  const [ghost, setGhost] = useState<{ d: number; s: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    setAvail(el.clientHeight);
    const ro = new ResizeObserver(() => setAvail(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The working day with an hour around it, widened to every event and block shown.
  let h0 = Math.max(0, Math.min(7, work[0] - 1)), h1 = Math.min(24, Math.max(20, work[1] + 1));
  for (const d of days) for (const x of [...timedOn(list, d).map(span), ...blocks.filter((b) => sameDay(b.s, d))]) (h0 = Math.min(h0, Math.floor((Math.max(x.s, d) - d) / H))), (h1 = Math.max(h1, Math.ceil((Math.min(x.e, addDays(d, 1)) - d) / H)));
  const n = h1 - h0;
  const hour = avail > 0 ? Math.max(36, avail / n) : 44;
  const y = (d: number, t: number) => ((t - d) / H - h0) * hour;
  const at = (d: number, px: number) => snap(d + (px / hour + h0) * H);
  const cols = { gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))` };
  const allDay = days.map((d) => allDayOn(list, d));

  // Move a block (drag its body, also to another day) or change its length (drag its lower edge), in 15-minute
  // steps. A press without movement selects it.
  const grab = (e: React.PointerEvent, b: PlanBlock, edge: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, d0 = dayStart(b.s);
    let cur: Drag | null = null;
    const mv = (ev: PointerEvent) => {
      if (!cur && Math.abs(ev.clientY - y0) < 4 && Math.abs(ev.clientX - x0) < 4) return;
      const dt = ((ev.clientY - y0) / hour) * H;
      if (edge) cur = { id: b.id, ...resized(b, dt, addDays(d0, 1)) };
      else {
        const col = (document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => (el as HTMLElement).dataset?.day) as HTMLElement | undefined)?.dataset.day;
        const d1 = col ? Number(col) : d0;
        const shifted = { s: b.s - d0 + d1, e: b.e - d0 + d1 };
        cur = { id: b.id, ...moved(shifted, dt, d1, addDays(d1, 1)) };
      }
      setDrag(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (!cur) return onSel(b.id);
      if (cur.s !== b.s || cur.e !== b.e) onChange(b.id, cur.s, cur.e);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="kal-tg">
      <div className="kal-tg-head" style={cols}>
        <span />
        {days.map((d) => (
          <div key={d} className={cx("kal-dh", sameDay(d, now) && "today")}>
            <span>{de(d, { weekday: "short" }).replace(".", "")}</span>
            <b>{new Date(d).getDate()}</b>
          </div>
        ))}
      </div>
      {allDay.some((x) => x.length) && (
        <div className="kal-tg-all" style={cols}>
          <span className="kal-gut">ganztägig</span>
          {allDay.map((x, i) => (
            <div key={days[i]} className="rd-col" style={{ gap: "var(--s05)", minWidth: 0 }}>
              {x.map((e) => (
                <span key={e.id} className="kal-chip plan-their" title={e.title}>
                  <span className="rd-tr">{e.title}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      <div ref={scroller} className="kal-tg-scroll">
        <div className="kal-tg-body" style={{ ...cols, height: n * hour, "--hour": `${hour}px` } as React.CSSProperties}>
          <div className="kal-gut">
            {Array.from({ length: n }, (_, i) => (
              <span key={i} className={cx(i === 0 && "first")} style={{ top: i * hour }}>
                {String(h0 + i).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          {days.map((d) => {
            const mine = blocks.filter((b) => sameDay(b.s, d)).map((b) => (drag?.id === b.id ? { ...b, s: drag.s, e: drag.e } : b));
            const moving = drag && blocks.find((b) => b.id === drag.id && sameDay(drag.s, d) && !sameDay(b.s, d));
            const shown = moving ? [...mine, { ...moving, s: drag!.s, e: drag!.e }] : mine.filter((b) => !drag || b.id !== drag.id || sameDay(drag.s, d));
            const theirs = timedOn(list, d);
            // Free time that is already over is not free any more: past stretches go, today's starts at the next step.
            const gaps = freeGaps(d, [...theirs.map(span), ...shown, ...pending.filter((p) => sameDay(p.s, d)), { s: 0, e: snap(now + 7.5 * 60_000) }], work);
            return (
              <div
                key={d}
                data-day={d}
                className={cx("kal-col", sameDay(d, now) && "today")}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(MIME)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  const g = { d, s: at(d, e.clientY - e.currentTarget.getBoundingClientRect().top) };
                  if (ghost?.s !== g.s) setGhost(g);
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setGhost(null)}
                onDrop={(e) => {
                  const raw = e.dataTransfer.getData(MIME);
                  setGhost(null);
                  if (!raw) return;
                  e.preventDefault();
                  onDrop(JSON.parse(raw), at(d, e.clientY - e.currentTarget.getBoundingClientRect().top));
                }}
                onClick={() => onSel(null)}
              >
                <i className="plan-off" style={{ top: 0, height: Math.max(0, y(d, atHour(d, work[0]))) }} />
                <i className="plan-off" style={{ top: y(d, atHour(d, work[1])), bottom: 0 }} />
                {gaps.map((g) => (
                  <span key={g.s} className="plan-gap" style={{ top: y(d, g.s) + 2, height: y(d, g.e) - y(d, g.s) - 4 }}>
                    <span className="rd-mono">frei · {dur(g.e - g.s)}</span>
                  </span>
                ))}
                {theirs.map((e) => {
                  const { s, e: en } = span(e);
                  const top = y(d, Math.max(s, d));
                  const h = Math.max(18, y(d, Math.min(en, addDays(d, 1))) - top - 2);
                  return (
                    <div key={e.id} className={cx("kal-ev plan-their", h < 34 && "short")} style={{ top, height: h, left: 2, width: "calc(100% - 4px)" }} title={`${e.title} · ${hm(s)}–${hm(en)}`}>
                      <span className="rd-tr kal-ev-t">{e.title}</span>
                      <span className="rd-mono kal-ev-m">{hm(s)}</span>
                    </div>
                  );
                })}
                {shown.map((b) => {
                  const h = Math.max(18, ((b.e - b.s) / H) * hour - 2);
                  return (
                    <div
                      key={b.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${b.title}, ${hm(b.s)} bis ${hm(b.e)}`}
                      className={cx("kal-ev plan-blk", sel === b.id && "on", drag?.id === b.id && "drag", h < 34 && "short", b.e < now && "past")}
                      style={{ top: y(d, b.s), height: h, left: 2, width: "calc(100% - 4px)", "--c": color(b.area) } as React.CSSProperties}
                      onPointerDown={(e) => grab(e, b, false)}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSel(b.id))}
                    >
                      <span className="rd-tr kal-ev-t">{b.title}</span>
                      <span className="rd-mono kal-ev-m">
                        {hm(b.s)}–{hm(b.e)}
                        {h >= 34 ? ` · ${dur(b.e - b.s)}` : ""}
                      </span>
                      {b.remind && h >= 34 && (
                        <span className="plan-bell" aria-hidden>
                          <Icon name="bell" size={11} />
                        </span>
                      )}
                      <i className="plan-edge" onPointerDown={(e) => grab(e, b, true)} />
                    </div>
                  );
                })}
                {pending
                  .filter((p) => sameDay(p.s, d))
                  .map((p) => (
                    <div key={p.key} className="kal-ev plan-blk pending" style={{ top: y(d, p.s), height: ((p.e - p.s) / H) * hour - 2, left: 2, width: "calc(100% - 4px)", "--c": color(p.area) } as React.CSSProperties}>
                      <span className="rd-tr kal-ev-t">{p.title}</span>
                      <span className="rd-mono kal-ev-m">wird angelegt …</span>
                    </div>
                  ))}
                {ghost && sameDay(ghost.d, d) && (
                  <div className="plan-ghost" style={{ top: y(d, ghost.s), height: hour - 2 }}>
                    <span className="rd-mono">{hm(ghost.s)}</span>
                  </div>
                )}
                {sameDay(d, now) && <i className="kal-now" style={{ top: y(d, now) }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Summary({ days, view, list, blocks, work, looks }: { days: number[]; view: PlanView; list: CalEvent[]; blocks: PlanBlock[]; work: [number, number]; looks: AreaLook[] }) {
  const per = perArea(blocks, days[0], addDays(days[days.length - 1], 1));
  const total = per.reduce((m, x) => m + x.ms, 0);
  const free = days.flatMap((d) => freeGaps(d, [...timedOn(list, d).map(span), ...blocks], work).map((g) => ({ ...g, d })));
  const left = free.filter((g) => g.e > Date.now());
  const [edit, setEdit] = useState(false);
  const hours = Array.from({ length: 25 }, (_, i) => i);
  return (
    <section className="rd-sc plan-sum">
      <div className="rd-sc-h static">
        <Icon name="focus" size={13} />
        <span className="rd-sp">{view === "day" ? "Fokus geplant" : "Fokus diese Woche"}</span>
        {total > 0 && <span className="rd-mono">{dur(total)}</span>}
      </div>
      <div className="plan-bars">
        {per.map(({ area, ms }) => {
          const a = looks.find((x) => x.id === area);
          return (
            <div key={area} className="plan-bar">
              <span className="plan-bar-l">
                <i className="kal-dot" style={{ background: a?.color ?? "var(--ink3)" }} />
                <span className="rd-tr rd-sp">{a?.name ?? "Ohne Bereich"}</span>
                <span className="rd-sc-t">{dur(ms)}</span>
              </span>
              <span className="plan-track">
                <i style={{ width: `${(ms / total) * 100}%`, background: a?.color ?? "var(--ink3)" }} />
              </span>
            </div>
          );
        })}
        {!per.length && <p className="rd-sc-e">Nichts geplant. Zieh etwas von links ins Raster.</p>}
      </div>
      <div className="rd-sc-h static plan-sub">
        <span className="rd-sp">Frei</span>
        {left.length > 0 && <span className="rd-mono">{dur(left.reduce((m, g) => m + g.e - Math.max(g.s, Date.now()), 0))}</span>}
      </div>
      <div className="rd-col">
        {left.slice(0, 8).map((g) => (
          <div key={g.s} className="rd-sc-row">
            <span className="rd-mono rd-sc-t kal-when">
              {view === "week" ? `${de(g.d, { weekday: "short" }).replace(".", "")} ` : ""}
              {hm(Math.max(g.s, snap(Date.now())))}–{hm(g.e)}
            </span>
            <span className="rd-sp" />
            <span className="rd-sc-t">{dur(g.e - Math.max(g.s, snap(Date.now())))}</span>
          </div>
        ))}
        {!left.length && <p className="rd-sc-e">{view === "day" ? "Keine freie Zeit mehr an diesem Tag." : "Keine freie Zeit mehr in dieser Woche."}</p>}
        {left.length > 8 && <p className="rd-sc-e">und {left.length - 8} weitere</p>}
      </div>
      {edit ? (
        <div className="rd-sc-row plan-work">
          <Icon name="clock" size={13} />
          <span className="rd-sp">Arbeitszeit</span>
          <select className="plan-hr" aria-label="Beginn" value={work[0]} onChange={(e) => void setWork(Number(e.target.value), Math.max(work[1], Number(e.target.value) + 1))}>
            {hours.slice(0, 24).map((h) => (
              <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
            ))}
          </select>
          <span className="rd-sc-t">–</span>
          <select className="plan-hr" aria-label="Ende" value={work[1]} onChange={(e) => void setWork(Math.min(work[0], Number(e.target.value) - 1), Number(e.target.value))}>
            {hours.slice(1).map((h) => (
              <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
            ))}
          </select>
          <IconButton icon="check" label="Fertig" onClick={() => setEdit(false)} />
        </div>
      ) : (
        <button type="button" className="rd-sc-row plan-work" onClick={() => setEdit(true)} data-tip="Arbeitszeit ändern">
          <Icon name="clock" size={13} />
          <span className="rd-sp">Arbeitszeit</span>
          <span className="rd-mono rd-sc-t">
            {String(work[0]).padStart(2, "0")}:00–{String(work[1]).padStart(2, "0")}:00
          </span>
        </button>
      )}
    </section>
  );
}

function BlockInspector({ b, look, onClose, onOpen, onRemind, onDelete }: { b: PlanBlock; look?: AreaLook; onClose: () => void; onOpen: () => void; onRemind: (v: boolean) => void; onDelete: () => void }) {
  const to = b.kind === "session" && b.ref ? "Zur Session" : b.kind === "project" && b.ref && b.area ? "Zum Projekt" : null;
  return (
    <section className="rd-sc kal-i">
      <div className="kal-i-h">
        <i className="kal-dot" style={{ background: look?.color ?? "var(--ink3)", marginTop: 7 }} />
        <h2 className="rd-h2 rd-sp">{b.title}</h2>
        <IconButton icon="x" label="Schließen (Esc)" onClick={onClose} />
      </div>
      <p className="kal-i-w">
        {de(b.s, { weekday: "long", day: "numeric", month: "long" })} · {hm(b.s)}–{hm(b.e)}
      </p>
      <p className="rd-sc-e">{look ? `${look.name} · ` : ""}Fokusblock von Jeff</p>
      <div className="kal-i-acts">
        {to && (
          <Button size="sm" icon="right" onClick={onOpen}>
            {to}
          </Button>
        )}
        {b.html && (
          <Button size="sm" icon="ext" onClick={() => window.open(b.html!, "_blank", "noreferrer")}>
            In Google öffnen
          </Button>
        )}
      </div>
      <div className="kal-i-sec">
        <Switch on={b.remind} onChange={onRemind} label="Zum Beginn erinnern" />
        <p className="rd-sc-e">{b.remind ? `Jeff meldet sich um ${hm(b.s)}${to ? ` mit Link ${to === "Zur Session" ? "zur Session" : "zum Projekt"}` : ""}.` : "Keine Erinnerung."}</p>
      </div>
      <div className="kal-i-sec">
        <span className="rd-lbl">Im Google Kalender</span>
        <p className="rd-sc-e">Nur in deinem Kalender, ohne Gäste und ohne Meet-Link.</p>
      </div>
      <div className="kal-i-acts">
        <Button size="sm" icon="trash" onClick={onDelete}>
          Block löschen
        </Button>
      </div>
    </section>
  );
}
