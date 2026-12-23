// Kalender (a module page): Alex's Google calendars as a day, week or month grid or a list, Hermes cron jobs as routines,
// Jeff's suggestions, and on the right the mini month over the inspector (the chosen event, routine or new event; without
// one the next event). Google is written only on a click here (Save, Delete, Create, a drop after dragging): optimistic with
// rollback, checked against the event's etag and read back by the server (server/calendar). No invitations, no Meet link
// unasked, an event with other people on it changes only after Alex confirmed.
// Ported from Life OS (life-os-v2 web/src/components/CalendarView.tsx, adapted from OpenMausBot, Apache-2.0; see
// server/calendar/NOTICE.md). "Planen" (P) switches to the Time-Blocking mode (views/Planen.tsx).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { get, type JeffConfig } from "../../lib/api.ts";
import * as L from "../../lib/cal/logic.ts";
import { t } from "../../lib/cal/strings.ts";
import { dateShort, rangeLabel, relDay, stampText, timeText, weekdayShort, whenText } from "../../lib/cal/text.ts";
import {
  calOf, createEvent, decideProposal, deleteEvent, goTo, goToday, openDay, primaryWritable, reload, setAskSink, setDraft, setEventProject, setLayout,
  setProjectFilter, setToastSink, setView, step, toast, toggleCalendar, toggleRoutine, toggleRoutinesShown, updateEvent, useCalendar, useCalendarOpen,
  visibleEvents, writableCalendars, type Ask, type RoutineJob, type Toast as ToastT,
} from "../../lib/cal/data.ts";
import { useProjects } from "../../lib/projects.ts";
import { startSession } from "../../lib/sessions.ts";
import { areaLooks, type AreaLook } from "../areas.ts";
import { Button, Icon, IconButton, Toast, cx, type IconName } from "../ui.tsx";
import { ListView, MiniMonth, MonthGrid, TimeGrid, useMinute } from "./KalenderGrid.tsx";
import { PlanPage, type PlanView } from "./Planen.tsx";

const PLAN_KEY = "jeff.cal.plan";
const EV = "event:", RT = "routine:", NEW = "new";
type Ctx = { looks: AreaLook[]; color: (e: L.CalEvent) => string; select: (id?: string) => void; onSession?: (id: string) => void };

/** The Kalender page, or its Planen mode. `view` / `plan`: start in this view or mode; unset = the one last chosen on
 *  this device. For Elyx and tests. `onSession` / `onView`: where "Mit Jeff besprechen" and a block's link lead. */
export function KalenderPage({ view, plan: startPlan, onSession, onView }: { view?: L.View; plan?: PlanView | null; onSession?: (id: string) => void; onView?: (view: string) => void } = {}) {
  const [plan, setPlanState] = useState<PlanView | null>(() => (startPlan !== undefined ? startPlan : (localStorage.getItem(PLAN_KEY) as PlanView | null) || null));
  const setPlan = (p: PlanView | null) => (setPlanState(p), p ? localStorage.setItem(PLAN_KEY, p) : localStorage.removeItem(PLAN_KEY));
  useEffect(() => void (view && setView(view)), [view]);
  if (plan) return <PlanPage start={plan} onExit={() => setPlan(null)} onSession={onSession} onView={onView} />;
  return <CalendarView onPlan={(v) => setPlan(v)} onSession={onSession} />;
}

function defaultSlot(anchor: number): { start: number; end: number } {
  const now = Date.now();
  const day = L.sameDay(anchor, now) ? now : anchor;
  const w = L.wallOf(day);
  const h = L.sameDay(anchor, now) ? Math.min(w.h + 1, 22) : 9;
  const start = L.zonedToEpoch({ y: w.y, m: w.m, d: w.d, h, mi: 0 });
  return { start, end: start + 3_600_000 };
}

function CalendarView({ onPlan, onSession }: { onPlan: (v: PlanView) => void; onSession?: (id: string) => void }) {
  const s = useCalendar();
  useCalendarOpen();
  const [sel, setSel] = useState<string | undefined>();
  const [looks, setLooks] = useState<AreaLook[]>([]);
  useEffect(() => void get<JeffConfig>("/api/config").then((c) => setLooks(areaLooks(c)), () => {}), []);
  const range = useMemo(() => L.rangeFor(s.view, s.anchor), [s.view, s.anchor]);
  const events = useMemo(() => visibleEvents(s), [s.events, s.hidden, s.project]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocks = useMemo(() => (s.showRoutines ? L.groupRoutineItems(s.routines) : []), [s.routines, s.showRoutines]);
  const writable = primaryWritable(s.calendars);
  const [shown, setShown] = useState(s.anchor);
  useEffect(() => setShown(s.anchor), [L.monthStart(s.anchor)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void (sel !== NEW && s.draft && setDraft(null)), [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const color = (e: L.CalEvent) => looks.find((a) => a.id === e.area)?.color ?? calOf(s, e.calendarId)?.color ?? "var(--ink3)";

  // Toasts (one at a time, with undo where the store offers it) and the guest confirmation, both rendered here.
  const [toast, setToast] = useState<(ToastT & { n: number }) | null>(null);
  const toastTimer = useRef(0);
  useEffect(
    () =>
      setToastSink((x) => {
        clearTimeout(toastTimer.current);
        setToast({ ...x, n: Date.now() });
        toastTimer.current = window.setTimeout(() => setToast(null), x.undo ? 6_000 : 3_500);
      }),
    [],
  );
  const [ask, setAsk] = useState<(Ask & { done: (ok: boolean) => void }) | null>(null);
  useEffect(() => setAskSink((a) => new Promise<boolean>((done) => setAsk({ ...a, done: (ok) => (setAsk(null), done(ok)) }))), []);

  // The week shows Monday to Friday; Saturday and Sunday join only when something is on them.
  const days = useMemo(() => {
    if (s.view !== "week") return range.days;
    const busy = (d: number) =>
      events.some((e) => (e.allDay ? L.allDayOnDay([e], d).length > 0 : L.timedOnDay([e], d).length > 0)) ||
      blocks.some((b) => L.sameDay(b.start, d)) ||
      s.proposals.some((p) => p.input.start !== undefined && L.sameDay(p.input.start, d));
    return range.days.filter((d, i) => i < 5 || busy(d) || L.sameDay(d, Date.now()));
  }, [s.view, range.days, events, blocks, s.proposals]);

  const startNew = (r: { start: number; end: number; allDay?: boolean }) => {
    if (!writable) return;
    setDraft({ ...r, calendarId: writable });
    setSel(NEW);
  };
  const move = async (e: L.CalEvent, r: { start: number; end: number }) => {
    const res = await updateEvent(e, r, { quiet: true });
    if (res.outcome === "ok") {
      const after = res.event!;
      setToastQuick(t("toastMoved", { title: after.title || t("noTitle"), when: stampText(after.start) }), () => void updateEvent(after, { start: e.start, end: e.end }, { quiet: true }));
    }
  };
  const setToastQuick = (text: string, undo?: () => void) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo, n: Date.now() });
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 6_000 : 3_500);
  };

  // Keyboard: ← → step, T today, D W M view, L list, P Planen, ⌘N new, Esc closes the inspector.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") return void (e.preventDefault(), startNew(defaultSlot(s.anchor)));
      if (e.key === "Escape" && !ask) return void ((document.activeElement as HTMLElement | null)?.blur?.(), setSel(undefined), setDraft(null));
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "t") goToday();
      else if (e.key === "d") setView("day");
      else if (e.key === "w") setView("week");
      else if (e.key === "m") setView("month");
      else if (e.key === "l") setLayout(s.layout === "list" ? "grid" : "list");
      else if (e.key === "p") onPlan(s.view === "day" ? "day" : "week");
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const label = s.view === "week" && days.length ? rangeLabel("week", days[0], L.addDays(days[days.length - 1], 1), s.anchor) : rangeLabel(s.view, range.from, range.to, s.anchor);
  const band = s.view === "week" ? days : s.view === "day" ? [L.startOfDay(s.anchor)] : [];
  const ctx: Ctx = { looks, color, select: setSel, onSession };

  return (
    <section className="cal" data-cal-view={s.view}>
      <header className="cal-h">
        <h1 className="rd-h1">{t("title")}</h1>
        <div className="cal-nav">
          <IconButton icon="left" label={t("prev")} onClick={() => step(-1)} />
          <Button size="sm" onClick={goToday} tip="T">
            {t("todayBtn")}
          </Button>
          <IconButton icon="right" label={t("next")} onClick={() => step(1)} />
          <span className="cal-range">{label}</span>
        </div>
        <div className="cal-hr">
          <div className="cal-seg" role="radiogroup" aria-label="Ansicht">
            {(["day", "week", "month"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={s.view === v} className={cx(s.view === v && "on")} onClick={() => setView(v)} data-tip={v[0].toUpperCase()}>
                {t(v)}
              </button>
            ))}
          </div>
          <Button size="sm" icon="calck" onClick={() => onPlan(s.view === "day" ? "day" : "week")} tip={t("planTip")}>
            {t("plan")}
          </Button>
          <Button size="sm" variant="primary" icon="plus" onClick={() => startNew(defaultSlot(s.anchor))} disabled={!writable} tip={writable ? "⌘N" : t("roCalendar")}>
            {t("newBtn")}
          </Button>
        </div>
      </header>
      <div className="cal-chips">
        <div className="cal-chipset" data-cal-chips>
          {s.calendars.map((c) => {
            const off = s.hidden.includes(c.id);
            const col = looks.find((a) => a.id === c.area)?.color ?? c.color ?? "var(--ink3)";
            return (
              <button key={c.id} type="button" onClick={() => toggleCalendar(c.id)} role="checkbox" aria-checked={!off} data-cal-toggle={c.id} className={cx("cal-pchip", !off && "on")} title={t(off ? "showCalendar" : "hideCalendar", { name: c.name })}>
                <i className={cx("cal-sq", off && "off")} style={{ "--cc": col } as React.CSSProperties} />
                {c.name}
              </button>
            );
          })}
          <button type="button" onClick={toggleRoutinesShown} role="checkbox" aria-checked={s.showRoutines} data-cal-toggle="routines" className={cx("cal-pchip", s.showRoutines && "on")} title={t("showRoutines")}>
            <i className={cx("cal-sq rt", !s.showRoutines && "off")} />
            {t("routines")}
          </button>
          {!s.loaded && s.calendars.length === 0 && <span className="cal-muted">{t("loading")}</span>}
        </div>
        <ProjectFilter looks={looks} events={s.events} value={s.project} />
        <button type="button" onClick={() => void reload()} disabled={s.loading} data-tip={t("syncNow")} aria-label={t("syncNow")} className="cal-sync">
          <i className={s.googleError ? "bad" : "ok"} />
          {s.loading ? t("syncing") : s.fetchedAt ? t("synced", { time: timeText(s.fetchedAt) }) : t("loading")}
        </button>
        <div className="cal-seg icon" role="radiogroup" aria-label="Darstellung">
          <button type="button" role="radio" aria-checked={s.layout === "grid"} className={cx(s.layout === "grid" && "on")} onClick={() => setLayout("grid")} aria-label={t("grid")} data-tip={t("grid")} data-cal-layout="grid">
            <Icon name="grid" size={14} />
          </button>
          <button type="button" role="radio" aria-checked={s.layout === "list"} className={cx(s.layout === "list" && "on")} onClick={() => setLayout("list")} aria-label={t("list")} data-tip={`${t("list")} (L)`} data-cal-layout="list">
            <Icon name="list" size={14} />
          </button>
        </div>
      </div>
      {(s.googleError || s.calendarErrors.length > 0 || (s.routinesError && s.showRoutines)) && (
        <div className="cal-notes">
          {s.googleError && <div className="cal-note red">{t("googleDown", { error: s.googleError })}</div>}
          {s.calendarErrors.length > 0 && <div className="cal-note">{t("calendarsFailed", { list: s.calendarErrors.map((f) => `${calOf(s, f.calendarId)?.name ?? f.calendarId}: ${f.error}`).join(" · ") })}</div>}
          {s.routinesError && s.showRoutines && <div className="cal-note">{t("routinesDown", { error: s.routinesError })}</div>}
        </div>
      )}
      <div className="cal-main">
        <div className={cx("cal-center", s.loading && !s.loaded && "loading")}>
          {(s.view === "month" || s.layout === "list") && s.proposals.length > 0 && <Proposals color={color} />}
          {!s.loaded ? (
            <div className="cal-empty">{t("loading")}</div>
          ) : s.layout === "list" ? (
            <ListView days={s.view === "month" ? range.days.filter((d) => L.inMonth(d, s.anchor)) : days} events={events} color={color} selected={sel} onOpen={(e) => setSel(EV + e.key)} />
          ) : s.view === "month" ? (
            <MonthGrid
              anchor={s.anchor}
              events={events}
              blocks={blocks}
              color={color}
              selected={sel}
              onOpenEvent={(e) => setSel(EV + e.key)}
              onOpenDay={openDay}
              onNew={(day) => {
                const start = L.zonedToEpoch({ ...L.wallOf(day + 12 * 3_600_000), h: 9, mi: 0 });
                startNew({ start, end: start + 3_600_000 });
              }}
            />
          ) : (
            <TimeGrid
              days={days}
              events={events}
              blocks={blocks}
              color={color}
              selected={sel}
              draft={s.draft}
              proposals={s.proposals}
              busy={s.busy}
              onDecide={(p, d) => void decideProposal(p, d)}
              onOpenEvent={(e) => setSel(EV + e.key)}
              onOpenRoutine={(b) => setSel(RT + b.routineKey)}
              onCreate={startNew}
              onMove={(e, r) => void move(e, r)}
              onOpenDay={openDay}
            />
          )}
          {s.loaded && !s.googleError && s.calendars.length === 0 && (
            <div className="cal-empty">
              <b>{t("noCalendarsTitle")}</b>
              <span>{t("noCalendarsText")}</span>
            </div>
          )}
        </div>
        <aside data-inspector="calendar" className={cx("cal-side", sel && "open")}>
          <MiniMonth shown={shown} band={band} onPick={(d) => (goTo(d), setShown(d))} onShift={(dir) => setShown(L.shift("month", shown, dir))} />
          <Detail id={sel} ctx={ctx} />
        </aside>
      </div>
      {ask && (
        <div className="cal-ask" role="alertdialog" aria-label="Bestätigen">
          <span>{t("guestsAsk", { title: ask.title, n: ask.guests === 1 ? t("guestsOne") : t("guestsMany", { n: ask.guests }) })}</span>
          <Button size="sm" onClick={() => ask.done(false)}>
            {t("cancel")}
          </Button>
          <Button size="sm" variant="primary" onClick={() => ask.done(true)} autoFocus>
            {ask.kind === "delete" ? t("guestsDelete") : t("guestsYes")}
          </Button>
        </div>
      )}
      {toast && (
        <Toast
          float
          bar={!!toast.undo}
          key={toast.n}
          action={toast.undo ? t("undo") : undefined}
          onAction={() => {
            toast.undo?.();
            setToast(null);
          }}
        >
          {toast.text}
        </Toast>
      )}
    </section>
  );
}

/** Suggestions in the month and the list (the time grid shows them as dashed cards). */
function Proposals({ color }: { color: (e: L.CalEvent) => string }) {
  const s = useCalendar();
  void color;
  return (
    <div className="cal-props" data-cal-proposals>
      {s.proposals.map((p) => (
        <div key={p.id} className="cal-pcard">
          <span className="cal-muted">{t("proposalFrom", { agent: p.agent })}</span>
          <b>{p.input.title}</b>
          <span className="cal-muted">
            {p.input.start !== undefined && p.input.end !== undefined ? whenText({ start: p.input.start, end: p.input.end, allDay: !!p.input.allDay }) : ""}
            {p.reason ? ` · ${p.reason}` : ""}
          </span>
          <span className="cal-row">
            <Button size="sm" variant="primary" disabled={s.busy.includes(`proposal:${p.id}`)} onClick={() => void decideProposal(p, "approve")}>
              {t("proposalApprove")}
            </Button>
            <Button size="sm" disabled={s.busy.includes(`proposal:${p.id}`)} onClick={() => void decideProposal(p, "reject")}>
              {t("proposalReject")}
            </Button>
          </span>
        </div>
      ))}
    </div>
  );
}

/** The project filter: the projects events are assigned to (names from each Bereich's project list). */
function ProjectFilter({ looks, events, value }: { looks: AreaLook[]; events: L.CalEvent[]; value: string | null }) {
  const used = [...new Set([...events.map((e) => e.project).filter((x): x is string => !!x), ...(value ? [value] : [])])];
  if (!used.length) return null;
  const areas = [...new Set(used.map((p) => p.split("/")[0]))];
  return (
    <select className="cal-pf" value={value ?? ""} onChange={(e) => setProjectFilter(e.target.value || null)} aria-label={t("filterProject")} data-tip={t("filterProject")} data-cal-project-filter>
      <option value="">{t("allProjects")}</option>
      {areas.map((a) => (
        <ProjectOptions key={a} area={a} label={looks.find((x) => x.id === a)?.name ?? a} only={used} />
      ))}
    </select>
  );
}
function ProjectOptions({ area, label, only }: { area: string; label: string; only?: string[] }) {
  const list = useProjects(area)?.projects ?? [];
  const items = list.filter((p) => !only || only.includes(`${area}/${p.id}`)).filter((p) => !p.closed || only?.includes(`${area}/${p.id}`));
  if (!items.length) return null;
  return (
    <optgroup label={label}>
      {items.map((p) => (
        <option key={p.id} value={`${area}/${p.id}`}>
          {p.name}
        </option>
      ))}
    </optgroup>
  );
}

// ---- inspector ----
function PanelHead({ title, badge, children }: { title: ReactNode; badge?: ReactNode; children?: ReactNode }) {
  return (
    <div className="cal-ph">
      <span>{title}</span>
      {badge}
      {children}
    </div>
  );
}
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="cal-f">
    <span>{label}</span>
    {children}
  </label>
);

function Detail({ id, ctx }: { id?: string; ctx: Ctx }) {
  const s = useCalendar();
  useMinute();
  const now = Date.now();
  const close = (
    <IconButton
      icon="x"
      label={t("close")}
      onClick={() => {
        setDraft(null);
        ctx.select();
      }}
    />
  );
  if (id === NEW) {
    return (
      <div className="cal-detail" data-event-inspector="new">
        <PanelHead title={t("newEvent")}>{close}</PanelHead>
        <div className="cal-dbody">{s.draft ? <EventForm draft={s.draft} ctx={ctx} /> : <div className="cal-empty">{t("loading")}</div>}</div>
      </div>
    );
  }
  if (id?.startsWith(RT)) {
    return (
      <div className="cal-detail">
        <PanelHead title={t("routineTitle")}>{close}</PanelHead>
        <div className="cal-dbody">
          <RoutineInspector id={id} ctx={ctx} />
        </div>
      </div>
    );
  }
  let ev: L.CalEvent | undefined, isNext = false;
  if (id) {
    ev = s.events.find((e) => e.key === id.slice(EV.length));
    if (!ev)
      return (
        <div className="cal-detail">
          <PanelHead title={t("eventTitle")}>{close}</PanelHead>
          <div className="cal-empty">{s.loaded && !s.loading ? t("gone") : t("loading")}</div>
        </div>
      );
  } else {
    isNext = true;
    const upcoming = visibleEvents(s).filter((e) => e.end > now && !e.id.startsWith("tmp-")).sort((a, b) => a.start - b.start);
    ev = upcoming.find((e) => !e.allDay) ?? upcoming[0];
    if (!ev)
      return (
        <div className="cal-detail">
          <PanelHead title={t("nextEvent")} />
          <div className="cal-empty">{s.loaded ? t("noNext") : t("loading")}</div>
        </div>
      );
  }
  return <EventDetail key={ev.key} ev={ev} isNext={isNext} ctx={ctx} close={close} />;
}

function whenShort(e: L.CalEvent, now: number): string {
  if (e.allDay || !L.sameDay(e.start, e.end - 1)) return whenText(e);
  const word = L.sameDay(e.start, now) ? t("dayToday") : L.sameDay(e.start, now + 86_400_000) ? t("dayTomorrow") : `${weekdayShort(e.start)}, ${dateShort(e.start)}`;
  return `${word}, ${timeText(e.start)}–${timeText(e.end)}`;
}
function untilBadge(e: L.CalEvent, now: number): string | null {
  if (e.allDay) return null;
  if (e.start <= now && now < e.end) return t("nowRunning");
  const mins = Math.ceil((e.start - now) / 60_000);
  if (mins <= 0) return null;
  if (mins < 60) return t("inMin", { n: mins });
  if (mins < 24 * 60) return t("inHour", { n: Math.round(mins / 60) });
  return null;
}
const RESP: Record<string, string> = { accepted: t("respAccepted"), declined: t("respDeclined"), tentative: t("respTentative"), needsAction: t("respNeedsAction") };

/** "Mit Jeff besprechen": a new session in the event's Bereich (and project) that starts with the event. */
async function discuss(ctx: Ctx, label: string, text: string, area: string | null, project: string | null) {
  try {
    const r = await startSession({ title: label, titleSource: "derived", area, project: project?.split("/")[1] ?? null, prompt: text });
    ctx.onSession?.(r.id);
  } catch (e) {
    toast(String((e as Error)?.message ?? e));
  }
}

function EventDetail({ ev, isNext, ctx, close }: { ev: L.CalEvent; isNext: boolean; ctx: Ctx; close: ReactNode }) {
  const s = useCalendar();
  const [editing, setEditing] = useState(false);
  const now = Date.now();
  const cal = calOf(s, ev.calendarId);
  const temp = ev.id.startsWith("tmp-");
  const badge = untilBadge(ev, now);
  const title = ev.title || t("noTitle");
  const area = ctx.looks.find((a) => a.id === ev.area);
  const guests = ev.attendees;
  const ask = () =>
    void discuss(ctx, title, t("askEvent", { title, when: whenText(ev), where: ev.location ? ` · ${ev.location}` : "", guests: guests.length ? ` · ${guests.map((a) => a.name ?? a.email).join(", ")}` : "" }), ev.area, ev.project);
  const ro = !ev.canEdit && ev.readOnlyReason;
  return (
    <div className="cal-detail" {...(isNext ? { "data-cal-next": ev.key } : { "data-event-inspector": ev.key })}>
      <PanelHead title={isNext ? t("nextEvent") : t("eventTitle")} badge={badge ? <em className="cal-badge">{badge}</em> : null}>
        {ev.canEdit && !temp && <IconButton icon="edit" label={t("edit")} on={editing} onClick={() => setEditing((v) => !v)} data-cal-edit />}
        {!isNext && close}
      </PanelHead>
      <div className="cal-dbody">
        {temp ? (
          <div className="cal-empty">{t("creating")}</div>
        ) : editing ? (
          <EventForm key={ev.key} ev={ev} ctx={ctx} onDone={() => setEditing(false)} />
        ) : (
          <div className="cal-info">
            <div className="cal-ihead">
              <div className="cal-iico">
                <Icon name={ev.meetLink ? "meet" : "cal"} size={18} />
              </div>
              <div>
                <h2>{title}</h2>
                <span>{whenShort(ev, now)}</span>
              </div>
            </div>
            {ro && <div className="cal-conflict neutral">{t(ro === "calendar" ? "roCalendar" : ro === "type" ? "roType" : "roGuest")}</div>}
            <div className="cal-irows">
              {ev.meetLink && (
                <Row icon="link">
                  <a href={ev.meetLink} target="_blank" rel="noreferrer" className="cal-mono">
                    {ev.meetLink.replace(/^https?:\/\//, "")}
                  </a>
                </Row>
              )}
              <Row icon="cal">
                <span className="cal-calname">
                  <i className="cal-sq" style={{ "--cc": ctx.color(ev) } as React.CSSProperties} />
                  {area?.name ?? cal?.name ?? ev.calendarId} · {ev.jeff ? t("focusBlock") : ev.recurring ? t("series") : t("noRepeat")}
                  {ev.status === "tentative" ? ` · ${t("tentative")}` : ""}
                </span>
              </Row>
              {ev.location && (
                <Row icon="pin">
                  <span>{ev.location}</span>
                </Row>
              )}
              {ev.description && (
                <Row icon="doc">
                  <span className="cal-desc">{plain(ev.description)}</span>
                </Row>
              )}
              {ev.area && <ProjectRow ev={ev} />}
            </div>
            {guests.length > 0 && (
              <div className="cal-att" data-cal-attendees>
                <b>{t("attendees", { count: guests.length })}</b>
                {guests.slice(0, 20).map((a) => {
                  const name = a.name ?? a.email;
                  return (
                    <div key={a.email} title={a.email}>
                      <i>{name.slice(0, 1).toUpperCase()}</i>
                      <span>
                        {name}
                        {a.self ? ` (${t("you")})` : ""}
                      </span>
                      <em className={cx(a.response === "declined" && "no")}>{a.organizer ? t("organizer") : (RESP[a.response ?? ""] ?? "")}</em>
                    </div>
                  );
                })}
                {guests.length > 20 && <span className="cal-muted">+{guests.length - 20}</span>}
              </div>
            )}
          </div>
        )}
      </div>
      {!editing && !temp && (
        <div className="cal-dfoot">
          {ev.canEdit && (
            <Button onClick={() => setEditing(true)} data-cal-move>
              {t("moveBtn")}
            </Button>
          )}
          <Button icon="talk" onClick={ask} data-cal-ask>
            {t("ask")}
          </Button>
          {ev.meetLink ? (
            <Button variant="primary" icon="meet" onClick={() => window.open(ev.meetLink!, "_blank", "noreferrer")}>
              {t("join")}
            </Button>
          ) : (
            ev.htmlLink && (
              <Button icon="ext" onClick={() => window.open(ev.htmlLink!, "_blank", "noreferrer")}>
                {t("openInGoogle")}
              </Button>
            )
          )}
        </div>
      )}
    </div>
  );
}
const Row = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <div>
    <Icon name={icon} size={15} />
    {children}
  </div>
);
const plain = (d: string) => (/<[a-z][\s\S]*>/i.test(d) ? (new DOMParser().parseFromString(d.replace(/<br\s*\/?>/gi, "\n"), "text/html").body.textContent ?? "") : d).trim();

/** The project this event (or its series) belongs to: the projects of the event's Bereich. */
function ProjectRow({ ev }: { ev: L.CalEvent }) {
  const area = ev.area!;
  const list = useProjects(area)?.projects ?? [];
  const pid = ev.project?.startsWith(`${area}/`) ? ev.project : null;
  return (
    <div>
      <Icon name="folder" size={15} />
      <select className="cal-pick" value={pid ?? ""} onChange={(e) => void setEventProject(ev, e.target.value || null)} aria-label={t("fProject")} data-cal-project>
        <option value="">{t("noProject")}</option>
        {list
          .filter((p) => !p.closed || `${area}/${p.id}` === pid)
          .map((p) => (
            <option key={p.id} value={`${area}/${p.id}`}>
              {p.name}
            </option>
          ))}
        {ev.project && !pid && (
          <option value={ev.project}>{ev.project.split("/")[1]}</option>
        )}
      </select>
    </div>
  );
}

function EventForm({ ev, draft, ctx, onDone }: { ev?: L.CalEvent; draft?: { start: number; end: number; allDay?: boolean; calendarId?: string }; ctx: Ctx; onDone?: () => void }) {
  const s = useCalendar();
  const writable = writableCalendars(s.calendars);
  const mk = (): L.FormState =>
    ev ? L.formFromEvent(ev) : L.formFromEvent({ title: "", allDay: !!draft?.allDay, start: draft!.start, end: draft!.end, location: null, description: null, meetLink: null, recurrence: null, calendarId: draft?.calendarId ?? writable[0]?.id ?? "" });
  const [base, setBase] = useState(ev);
  const [form, setForm] = useState<L.FormState>(mk);
  const [ack, setAck] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string>();
  const set = (p: Partial<L.FormState>) => (setForm((f) => ({ ...f, ...p })), setErr(undefined));

  // A new slot swept on the grid while the form is open moves the new event; an edit never gets this.
  useEffect(() => {
    if (ev || !draft) return;
    const times = L.formFromEvent({ ...form, allDay: !!draft.allDay, start: draft.start, end: draft.end, meetLink: null, recurrence: null } as never);
    setForm((f) => ({ ...f, allDay: times.allDay, startDate: times.startDate, startTime: times.startTime, endDate: times.endDate, endTime: times.endTime }));
  }, [draft?.start, draft?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = ev && base ? L.inputFromForm(form, base) : null;
  const dirty = ev ? !L.isEmpty(patch) : form.title.trim() !== "";
  const liveEtag = ev?.etag, baseEtag = ack ?? base?.etag;
  const googleMoved = !!ev && !!base && liveEtag !== baseEtag;
  // Not edited yet: take Google's version quietly. Edited: never overwrite, ask.
  useEffect(() => {
    if (ev && base && googleMoved && !dirty) (setBase(ev), setForm(L.formFromEvent(ev)));
  }, [liveEtag]); // eslint-disable-line react-hooks/exhaustive-deps
  const conflict = googleMoved && dirty;

  const save = async () => {
    const input = ev && base ? L.inputFromForm(form, base) : L.inputFromForm(form);
    if (!input) return setErr(L.timesFromForm(form) ? t("errTitle") : t("errTime"));
    if (ev && L.isEmpty(input)) return;
    setSaving(true);
    if (!ev) {
      const created = await createEvent(form.calendarId, input);
      setSaving(false);
      if (created) (setDraft(null), ctx.select(EV + created.key));
      return;
    }
    const res = await updateEvent(ev, input, { baseEtag });
    setSaving(false);
    if (res.outcome === "ok" && res.event) (setBase(res.event), setAck(undefined), setForm(L.formFromEvent(res.event)), onDone?.());
    if (res.outcome === "gone") ctx.select();
  };
  const remove = () => {
    if (!ev) return;
    ctx.select();
    void deleteEvent(ev);
  };
  const cal = calOf(s, form.calendarId);

  return (
    <div className="cal-form" data-event-form={ev ? "edit" : "new"}>
      {conflict && ev && (
        <div data-cal-conflict className="cal-conflict">
          <b>{t("conflictTitle")}</b>
          <span>{t("conflictText")}</span>
          <span className="cal-row">
            <Button size="sm" onClick={() => (setBase(ev), setAck(undefined), setForm(L.formFromEvent(ev)))}>
              {t("conflictTake")}
            </Button>
            <Button size="sm" onClick={() => setAck(liveEtag)}>
              {t("conflictKeep")}
            </Button>
          </span>
        </div>
      )}
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <Field label={t("fTitle")}>
          <input className="cal-in" data-f="title" autoFocus={!ev} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder={t("fTitlePh")} />
        </Field>
        <label className="cal-check">
          <input type="checkbox" data-f="allDay" checked={form.allDay} onChange={(e) => set({ allDay: e.target.checked })} />
          {t("fAllDay")}
        </label>
        <div className="cal-dt">
          <Field label={t("fStart")}>
            <input className="cal-in" data-f="startDate" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value, ...(form.endDate < e.target.value ? { endDate: e.target.value } : {}) })} />
          </Field>
          {!form.allDay && (
            <Field label={t("fTime")}>
              <input className="cal-in" data-f="startTime" type="time" step={900} value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
            </Field>
          )}
          <Field label={t("fEnd")}>
            <input className="cal-in" data-f="endDate" type="date" value={form.endDate} min={form.startDate} onChange={(e) => set({ endDate: e.target.value })} />
          </Field>
          {!form.allDay && (
            <Field label={t("fTime")}>
              <input className="cal-in" data-f="endTime" type="time" step={900} value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
            </Field>
          )}
        </div>
        {!ev && writable.length > 1 && (
          <Field label={t("fCalendar")}>
            <select className="cal-in" data-f="calendar" value={form.calendarId} onChange={(e) => set({ calendarId: e.target.value })}>
              {writable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t("fLocation")}>
          <input className="cal-in" data-f="location" value={form.location} onChange={(e) => set({ location: e.target.value })} />
        </Field>
        <div className="cal-meet">
          <label className="cal-check">
            <input type="checkbox" data-f="meet" checked={form.meet} disabled={!!ev?.meetLink} onChange={(e) => set({ meet: e.target.checked })} />
            {ev?.meetLink ? t("fMeetHas") : t("fMeetAdd")}
          </label>
          {ev?.meetLink && (
            <a href={ev.meetLink} target="_blank" rel="noreferrer" className="cal-lnk">
              <Icon name="meet" size={13} />
              {t("fMeetJoin")}
            </a>
          )}
        </div>
        <Field label={t("fRepeat")}>
          <select className="cal-in" data-f="repeat" value={form.recurrence} disabled={!!ev?.recurringEventId || form.recurrence === "custom"} onChange={(e) => set({ recurrence: e.target.value as L.RecurrencePreset })}>
            <option value="none">{t("recNone")}</option>
            <option value="daily">{t("recDaily")}</option>
            <option value="weekly">{t("recWeekly")}</option>
            <option value="monthly">{t("recMonthly")}</option>
            <option value="yearly">{t("recYearly")}</option>
            {form.recurrence === "custom" && <option value="custom">{t("recCustom")}</option>}
          </select>
          {ev?.recurringEventId && <small className="cal-muted">{t("fInstance")}</small>}
        </Field>
        {ev && L.guestsOf(ev).length > 0 && (
          <Field label={t("fGuests")}>
            <span className="cal-muted">
              {L.guestsOf(ev)
                .map((a) => a.name ?? a.email)
                .join(", ")}
              . {t("fGuestsNote")}
            </span>
          </Field>
        )}
        <Field label={t("fDescription")}>
          <textarea className="cal-in" data-f="description" rows={4} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        {err && <small className="cal-bad">{err}</small>}
        <div className="cal-row end">
          <Button type="submit" variant="primary" data-save disabled={saving || (!!ev && !dirty) || (!ev && !form.title.trim())}>
            {saving ? t("saving") : ev ? t("save") : t("create")}
          </Button>
          {ev ? (
            <Button onClick={() => (setForm(L.formFromEvent(base ?? ev)), setAck(undefined), onDone?.())}>{dirty ? t("revert") : t("cancel")}</Button>
          ) : (
            <Button onClick={() => (setDraft(null), ctx.select())}>{t("cancel")}</Button>
          )}
          {ev && (
            <Button icon="trash" className="cal-del" data-delete onClick={remove}>
              {t("delete")}
            </Button>
          )}
        </div>
        {cal && !ev && <small className="cal-muted">{t("createNote", { name: cal.name })}</small>}
      </form>
    </div>
  );
}

// ---- routine inspector: the switch pauses or resumes the Hermes cron job ----
const STATE: Record<RoutineJob["state"], string> = { ok: t("stateOk"), paused: t("statePaused"), failing: t("stateFailing"), waiting: t("stateWaiting"), done: t("stateDone") };

function RoutineInspector({ id, ctx }: { id: string; ctx: Ctx }) {
  const s = useCalendar();
  const key = id.slice(RT.length);
  const j = s.jobs.find((x) => x.key === key);
  const next = s.routines.filter((r) => r.routineKey === key && r.kind === "next").sort((a, b) => a.at - b.at).slice(0, 4);
  if (!j) return <div className="cal-empty">{s.loaded ? t("routineGone") : t("loading")}</div>;
  const state = STATE[j.state];
  const busy = s.busy.includes(`routine:${j.key}`);
  const rows: [string, ReactNode][] = [
    [t("rWhen"), j.scheduleDisplay || "–"],
    ...(j.schedule?.kind === "cron" ? [[t("rCron"), <code key="c">{j.schedule.expr}</code>] as [string, ReactNode]] : []),
    [t("rNext"), j.enabled && j.nextRun ? relDay(Date.parse(j.nextRun)) : !j.enabled ? t("rPaused") : "–"],
    [t("rLast"), j.lastRun ? `${relDay(Date.parse(j.lastRun))}${j.lastStatus ? ` · ${j.lastStatus === "ok" || j.lastStatus === "silent" ? t("rOk") : t("rFailed")}` : ""}` : t("rNever")],
    [t("rSource"), j.kind === "script" ? t("rScript") : t("rAgent")],
    [t("rProfile"), j.profile],
  ];
  return (
    <div className="cal-ro" data-routine-inspector={j.key}>
      <div className="cal-rhead">
        <h2>{j.name}</h2>
        <span>
          <em className={cx("cal-state", j.state)}>{state}</em>
          {j.failures > 1 && <em className="cal-state failing">{t("streak", { n: j.failures })}</em>}
        </span>
      </div>
      <button type="button" role="switch" aria-checked={j.enabled} disabled={busy} className="cal-switch" onClick={() => void toggleRoutine(j, !j.enabled)} aria-label={t(j.enabled ? "routineOff" : "routineOn", { name: j.name })} data-cal-routine-switch>
        <span className={cx("rd-sw", j.enabled && "on")} />
        <span>{j.enabled ? t("routineIsOn") : t("routineIsOff")}</span>
      </button>
      {j.lastError && <div className="cal-conflict bad">{j.lastError}</div>}
      <b className="cal-sec">{t("rSchedule")}</b>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {next.length > 0 && (
        <>
          <b className="cal-sec">{t("rUpcoming")}</b>
          <ul className="cal-next">
            {next.map((r) => (
              <li key={r.key}>
                <Icon name="clock" size={12} />
                {stampText(r.at)}
                {r.status === "paused" ? ` · ${t("rPaused")}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="cal-muted">{t("rNote")}</p>
      <div className="cal-row">
        <Button icon="talk" onClick={() => void discuss(ctx, j.name, t("askRoutine", { name: j.name, profile: j.profile, schedule: j.scheduleDisplay, state }), null, null)}>
          {t("ask")}
        </Button>
      </div>
    </div>
  );
}
