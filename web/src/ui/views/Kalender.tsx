// Kalender (a module page, like Mail): the configured Google calendars as a day, week or month view, with
// an inspector on the right for the chosen event or, without one, the day's agenda. Read-only: Google is
// the place to change an event ("In Google öffnen"). The week shows Monday to Friday; Saturday and Sunday
// join when something is on them. Events take their Bereich's colour (config calendar.calendars[].area).
// "Planen" (P) switches to the Planen mode (views/Planen.tsx): Time-Blocking with focus blocks Jeff writes to Google.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, type JeffConfig } from "../../lib/api.ts";
import { addDays, dayStart, rangeOf, sameDay, span, useCalendarRange, type CalEvent, type CalView } from "../../lib/calendar.ts";
import { Md } from "../../lib/md.tsx";
import { deFormat } from "../../lib/dates.ts";
import { areaLooks, type AreaLook } from "../areas.ts";
import { Button, Icon, IconButton, Tabs, cx } from "../ui.tsx";
import { PlanPage, type PlanView } from "./Planen.tsx";

const VIEW_KEY = "jeff.cal.view";
const PLAN_KEY = "jeff.cal.plan";
const HOUR = 44; // px per hour in the time grid until the scroller is measured
const HOUR_MIN = 36; // never squeeze an hour below this; the grid scrolls instead
const de = (t: number, o: Intl.DateTimeFormatOptions) => deFormat(t, o);
const hm = (t: number) => deFormat(t, { hour: "2-digit", minute: "2-digit" });

function label(view: CalView, days: number[], anchor: number): string {
  if (view === "day") return de(anchor, { weekday: "long", day: "numeric", month: "long" });
  if (view === "month") return de(anchor, { month: "long", year: "numeric" });
  const a = days[0], b = days[days.length - 1];
  const sameM = new Date(a).getMonth() === new Date(b).getMonth();
  return sameM ? `${de(a, { day: "numeric" })}.–${de(b, { day: "numeric", month: "long", year: "numeric" })}` : `${de(a, { day: "numeric", month: "short" })} – ${de(b, { day: "numeric", month: "short", year: "numeric" })}`;
}

const whenOf = (e: CalEvent) => {
  const { s, e: en } = span(e);
  if (e.allDay) {
    const last = addDays(en, -1);
    return sameDay(s, last) ? `${de(s, { weekday: "long", day: "numeric", month: "long" })} · ganztägig` : `${de(s, { day: "numeric", month: "short" })} – ${de(last, { day: "numeric", month: "short" })} · ganztägig`;
  }
  return `${de(s, { weekday: "long", day: "numeric", month: "long" })} · ${hm(s)}–${hm(en)}`;
};

/** Timed events of one day laid out in lanes: overlapping events share the width. */
function lanes(list: CalEvent[], day: number) {
  const d0 = day, d1 = addDays(day, 1);
  const items = list
    .filter((e) => !e.allDay)
    .map((ev) => ({ ev, s: span(ev).s, end: span(ev).e }))
    .filter((x) => x.s < d1 && x.end > d0)
    .map((x) => ({ ...x, s: Math.max(x.s, d0), end: Math.min(x.end, d1) }))
    .sort((a, b) => a.s - b.s || b.end - a.end);
  const out: { e: CalEvent; s: number; en: number; lane: number; of: number }[] = [];
  let group: typeof out = [];
  let groupEnd = 0;
  const flush = () => {
    const n = Math.max(1, ...group.map((g) => g.lane + 1));
    group.forEach((g) => (g.of = n));
    out.push(...group);
    group = [];
  };
  for (const x of items) {
    if (group.length && x.s >= groupEnd) flush();
    const used = new Set(group.filter((g) => g.en > x.s).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    group.push({ e: x.ev, s: x.s, en: Math.max(x.end, x.s + 20 * 60e3), lane, of: 1 });
    groupEnd = Math.max(groupEnd, x.end);
  }
  if (group.length) flush();
  return out;
}

const allDayOn = (list: CalEvent[], day: number) =>
  list.filter((e) => {
    const { s, e: en } = span(e);
    return e.allDay && s < addDays(day, 1) && en > day;
  });
const eventsOn = (list: CalEvent[], day: number) =>
  list.filter((e) => {
    const { s, e: en } = span(e);
    return s < addDays(day, 1) && en > day;
  });

/** `view`: start in this view; unset = the one last chosen on this device (localStorage), else the week. For Elyx. */
/** The Kalender page, or its Planen mode (views/Planen.tsx). `view` / `plan`: start in this view or mode; unset = the
 *  one last chosen on this device (localStorage). For Elyx. `onSession` / `onView`: where a block's link leads. */
export function KalenderPage({ view, plan: startPlan, onSession, onView }: { view?: CalView; plan?: PlanView | null; onSession?: (id: string) => void; onView?: (view: string) => void } = {}) {
  const [plan, setPlanState] = useState<PlanView | null>(() => (startPlan !== undefined ? startPlan : (localStorage.getItem(PLAN_KEY) as PlanView | null) || null));
  const setPlan = (p: PlanView | null) => (setPlanState(p), p ? localStorage.setItem(PLAN_KEY, p) : localStorage.removeItem(PLAN_KEY));
  if (plan) return <PlanPage start={plan} onExit={() => setPlan(null)} onSession={onSession} onView={onView} />;
  return <KalenderView view={view} onPlan={(v) => setPlan(v)} />;
}

function KalenderView({ view: start, onPlan }: { view?: CalView; onPlan: (v: PlanView) => void }) {
  const [view, setViewState] = useState<CalView>(() => start ?? ((localStorage.getItem(VIEW_KEY) as CalView) || "week"));
  const setView = (v: CalView) => (setViewState(v), localStorage.setItem(VIEW_KEY, v));
  const [anchor, setAnchor] = useState(() => dayStart(Date.now()));
  const [sel, setSel] = useState<CalEvent | null>(null);
  const [looks, setLooks] = useState<AreaLook[]>([]);
  useEffect(() => void get<JeffConfig>("/api/config").then((c) => setLooks(areaLooks(c)), () => {}), []);
  const r = useMemo(() => rangeOf(view, anchor), [view, anchor]);
  const { events, error, reload } = useCalendarRange(r.from, r.to);
  const list = events ?? [];
  const today = dayStart(Date.now());
  const soon = useCalendarRange(today, addDays(today, 15)).events; // for the agenda's "Als Nächstes" past this range
  const color = (e: CalEvent) => looks.find((a) => a.id === e.area)?.color ?? "var(--blue)";

  const days = useMemo(() => (view === "week" ? r.days.filter((d, i) => i < 5 || sameDay(d, Date.now()) || eventsOn(list, d).length > 0) : r.days), [view, r.days, list]);
  const step = (n: number) => {
    setSel(null);
    setAnchor((a) => (view === "day" ? addDays(a, n) : view === "week" ? addDays(a, 7 * n) : dayStart(new Date(new Date(a).getFullYear(), new Date(a).getMonth() + n, 1).getTime())));
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]")) return;
      if (e.key === "Escape") setSel(null);
      else if (e.key === "ArrowLeft" && !e.metaKey) step(-1);
      else if (e.key === "ArrowRight" && !e.metaKey) step(1);
      else if (e.key === "t") (setAnchor(dayStart(Date.now())), setSel(null));
      else if (e.key === "d") setView("day");
      else if (e.key === "w") setView("week");
      else if (e.key === "m") setView("month");
      else if (e.key === "p" && !e.metaKey && !e.ctrlKey) onPlan(view === "day" ? "day" : "week");
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const agendaDay = view === "day" || !r.days.some((d) => sameDay(d, Date.now())) ? (view === "month" ? dayStart(Date.now()) : r.days[0]) : dayStart(Date.now());
  const agendaEmpty = events !== null && soon !== null && !eventsOn(list, agendaDay).length && !upcoming(soon).length;
  return (
    <div className="kal">
      <header className="rd-phead kal-h">
        <h1 className="rd-h1">Kalender</h1>
        <span className="rd-phead-sub rd-tr">{label(view, days, anchor)}</span>
        <span className="rd-sp" />
        {error && (
          <button type="button" className="kal-err" onClick={reload}>
            {error} · neu laden
          </button>
        )}
        <Tabs<CalView>
          value={view}
          onChange={setView}
          options={[
            ["day", "Tag"],
            ["week", "Woche"],
            ["month", "Monat"],
          ]}
        />
        <Button size="sm" icon="calck" onClick={() => onPlan(view === "day" ? "day" : "week")} tip="Tag oder Woche planen (P)">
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
        <div className={cx("kal-main", events === null && "loading")}>
          {view === "month" ? (
            <Month days={r.days} anchor={anchor} list={list} sel={sel} onSel={setSel} color={color} onDay={(d) => (setAnchor(d), setView("day"))} />
          ) : (
            <TimeGrid days={view === "day" ? [anchor] : days} list={list} sel={sel} onSel={setSel} color={color} onDay={(d) => (setAnchor(d), setView("day"))} />
          )}
        </div>
        <aside className={cx("rd-side kal-insp", !sel && agendaEmpty && "slim")} aria-label={sel ? "Termin" : "Tagesübersicht"}>
          {sel ? <Inspector e={sel} color={color(sel)} looks={looks} onClose={() => setSel(null)} /> : <Agenda day={agendaDay} list={list} soon={soon ?? []} loading={events === null} onSel={setSel} color={color} />}
        </aside>
      </div>
    </div>
  );
}

/** The hours the grid shows: the working day (7–20), widened to every timed event of these days and to now. */
function hourRange(days: number[], list: CalEvent[], now: number): [number, number] {
  let a = 7, b = 20;
  for (const d of days)
    for (const x of lanes(list, d)) {
      a = Math.min(a, Math.floor((x.s - d) / 3600e3));
      b = Math.max(b, Math.ceil((x.en - d) / 3600e3));
    }
  const td = days.find((d) => sameDay(d, now));
  if (td !== undefined) {
    const h = (now - td) / 3600e3;
    a = Math.min(a, Math.floor(h));
    b = Math.max(b, Math.ceil(h + 0.01));
  }
  return [Math.max(0, a), Math.min(24, b)];
}

function TimeGrid({ days, list, sel, onSel, color, onDay }: { days: number[]; list: CalEvent[]; sel: CalEvent | null; onSel: (e: CalEvent) => void; color: (e: CalEvent) => string; onDay: (d: number) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now());
  const [avail, setAvail] = useState(0); // the scroller's height; 0 while not laid out (hidden page, first frame)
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
  // Only the hours that matter (no empty night above the morning), stretched to the card's height.
  const [h0, h1] = hourRange(days, list, now);
  const n = h1 - h0;
  const hour = avail > 0 ? Math.max(HOUR_MIN, avail / n) : HOUR;
  const nowH = days.some((d) => sameDay(d, now)) ? (now - dayStart(now)) / 3600e3 : -1;
  useLayoutEffect(() => {
    // When the hours don't fit: start at the first hour, or keep the now line in sight. Runs again when the events
    // arrive, the week changes or the scroller gets its height (a page mounted hidden has none: scrollTop sticks at 0).
    const el = scroller.current;
    if (!el || !avail) return;
    const first = days.flatMap((d) => lanes(list, d)).reduce((m, x) => Math.min(m, (x.s - dayStart(x.s)) / 3600e3), 8);
    let top = Math.max(0, first - 1 - h0) * hour;
    if (nowH >= 0 && ((nowH - h0) * hour < top || (nowH - h0) * hour > top + avail - hour)) top = (nowH - h0) * hour - avail / 2;
    el.scrollTop = Math.max(0, top);
  }, [days.join(), h0, h1, avail > 0, Math.round(hour), list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const allDay = days.map((d) => allDayOn(list, d));
  const cols = { gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="kal-tg">
      <div className="kal-tg-head" style={cols}>
        <span />
        {days.map((d) => (
          <button key={d} type="button" className={cx("kal-dh", sameDay(d, now) && "today")} onClick={() => onDay(d)} data-tip="Tag zeigen">
            <span>{de(d, { weekday: "short" }).replace(".", "")}</span>
            <b>{new Date(d).getDate()}</b>
          </button>
        ))}
      </div>
      {allDay.some((x) => x.length) && (
        <div className="kal-tg-all" style={cols}>
          <span className="kal-gut">ganztägig</span>
          {allDay.map((x, i) => (
            <div key={days[i]} className="rd-col" style={{ gap: 2, minWidth: 0 }}>
              {x.map((e) => (
                <button key={e.id} type="button" className={cx("kal-chip", sel?.id === e.id && "on")} style={{ "--c": color(e) } as React.CSSProperties} onClick={() => onSel(e)} title={e.title}>
                  <span className="rd-tr">{e.title}</span>
                </button>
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
          {days.map((d) => (
            <div key={d} className={cx("kal-col", sameDay(d, now) && "today")}>
              {lanes(list, d).map(({ e, s, en, lane, of }) => {
                const top = ((s - d) / 3600e3 - h0) * hour;
                const h = Math.max(18, ((en - s) / 3600e3) * hour - 2);
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={cx("kal-ev", sel?.id === e.id && "on", h < 34 && "short", s + 0 < now && span(e).e < now && "past")}
                    style={{ top, height: h, left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)`, "--c": color(e) } as React.CSSProperties}
                    onClick={() => onSel(e)}
                    title={`${e.title} · ${hm(span(e).s)}–${hm(span(e).e)}${e.where ? ` · ${e.where}` : ""}`}
                  >
                    <span className="rd-tr kal-ev-t">{e.title}</span>
                    <span className="rd-mono kal-ev-m">
                      {hm(span(e).s)}
                      {h >= 34 && e.where ? ` · ${e.where}` : ""}
                    </span>
                  </button>
                );
              })}
              {sameDay(d, now) && <i className="kal-now" style={{ top: ((now - d) / 3600e3 - h0) * hour }} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Month({ days, anchor, list, sel, onSel, color, onDay }: { days: number[]; anchor: number; list: CalEvent[]; sel: CalEvent | null; onSel: (e: CalEvent) => void; color: (e: CalEvent) => string; onDay: (d: number) => void }) {
  const m = new Date(anchor).getMonth();
  return (
    <div className="kal-mo">
      {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((w) => (
        <span key={w} className="kal-mo-w">
          {w}
        </span>
      ))}
      {days.map((d) => {
        const evs = eventsOn(list, d);
        return (
          <div key={d} className={cx("kal-mo-d", new Date(d).getMonth() !== m && "out", sameDay(d, Date.now()) && "today")}>
            <button type="button" className="kal-mo-n" onClick={() => onDay(d)} data-tip="Tag zeigen">
              {new Date(d).getDate()}
            </button>
            {evs.slice(0, 3).map((e) => (
              <button key={e.id} type="button" className={cx("kal-mo-e", e.allDay && "all", sel?.id === e.id && "on")} style={{ "--c": color(e) } as React.CSSProperties} onClick={() => onSel(e)} title={e.title}>
                {!e.allDay && <span className="rd-mono">{hm(span(e).s)}</span>}
                <span className="rd-tr">{e.title}</span>
              </button>
            ))}
            {evs.length > 3 && (
              <button type="button" className="kal-mo-more" onClick={() => onDay(d)}>
                und {evs.length - 3} weitere
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Timed events still to come (from now), soonest first, at most five: the agenda's "Als Nächstes". */
const upcoming = (list: CalEvent[]) =>
  list
    .filter((e) => !e.allDay && span(e).s > Date.now())
    .sort((a, b) => span(a).s - span(b).s)
    .slice(0, 5);

function Agenda({ day, list, soon, loading, onSel, color }: { day: number; list: CalEvent[]; soon: CalEvent[]; loading: boolean; onSel: (e: CalEvent) => void; color: (e: CalEvent) => string }) {
  const isToday = sameDay(day, Date.now());
  const evs = eventsOn(list, day).sort((a, b) => Number(b.allDay) - Number(a.allDay) || span(a).s - span(b).s);
  // Today with nothing left (all-day markers like "Zuhause" don't count): the next appointments instead.
  const left = evs.some((e) => !e.allDay && span(e).e > Date.now());
  const next = isToday && !left ? upcoming(soon).filter((e) => !sameDay(span(e).s, day)) : [];
  const later = !isToday ? list.find((e) => !e.allDay && span(e).s > Date.now()) : undefined;
  const tag = (t: number) => (sameDay(t, addDays(Date.now(), 1)) ? "Morgen" : de(t, { weekday: "short" }).replace(".", ""));
  const row = (e: CalEvent, when: string) => (
    <button key={e.id} type="button" className="rd-sc-row" onClick={() => onSel(e)} title={`${e.title} · ${whenOf(e)}`}>
      <i className="kal-dot" style={{ background: color(e) }} />
      <span className="rd-mono rd-sc-t kal-when">{when}</span>
      <span className="rd-tr rd-sp">{e.title}</span>
    </button>
  );
  return (
    <section className="rd-sc">
      <div className="rd-sc-h static">
        <Icon name="cal" size={13} />
        <span className="rd-sp">{isToday ? "Heute" : de(day, { weekday: "long", day: "numeric", month: "long" })}</span>
        {evs.length > 0 && <span className="rd-mono">{evs.length}</span>}
      </div>
      {loading && <p className="rd-sc-e">Lädt …</p>}
      {!loading && !evs.length && <p className="rd-sc-e">Keine Termine{isToday ? " mehr heute" : ""}.</p>}
      {!loading && evs.length > 0 && isToday && !left && <p className="rd-sc-e">Nichts mehr heute.</p>}
      <div className="rd-col">{evs.map((e) => row(e, e.allDay ? "ganztägig" : hm(span(e).s)))}</div>
      {next.length > 0 && (
        <>
          <span className="rd-lbl kal-next">Als Nächstes</span>
          <div className="rd-col">{next.map((e) => row(e, `${tag(span(e).s)} ${hm(span(e).s)}`))}</div>
        </>
      )}
      {later && !sameDay(span(later).s, day) && (
        <p className="rd-sc-e">
          Als Nächstes: {later.title}, {de(span(later).s, { weekday: "short" }).replace(".", "")} {hm(span(later).s)}
        </p>
      )}
    </section>
  );
}

const STATUS: Record<string, string> = { accepted: "zugesagt", declined: "abgesagt", tentative: "vielleicht", needsAction: "offen" };

function Inspector({ e, color, looks, onClose }: { e: CalEvent; color: string; looks: AreaLook[]; onClose: () => void }) {
  const area = looks.find((a) => a.id === e.area);
  const desc = e.desc ? (/<[a-z][\s\S]*>/i.test(e.desc) ? new DOMParser().parseFromString(e.desc.replace(/<br\s*\/?>/gi, "\n"), "text/html").body.textContent ?? "" : e.desc) : "";
  return (
    <section className="rd-sc kal-i">
      <div className="kal-i-h">
        <i className="kal-dot" style={{ background: color, marginTop: 7 }} />
        <h2 className="rd-h2 rd-sp">{e.title}</h2>
        <IconButton icon="x" label="Schließen (Esc)" onClick={onClose} />
      </div>
      <p className="kal-i-w">{whenOf(e)}</p>
      {area && <p className="rd-sc-e">{area.name}</p>}
      <div className="kal-i-acts">
        {e.link && (
          <Button variant="blue" size="sm" icon="meet" onClick={() => window.open(e.link!, "_blank", "noreferrer")}>
            Beitreten
          </Button>
        )}
        {e.html && (
          <Button size="sm" icon="ext" onClick={() => window.open(e.html!, "_blank", "noreferrer")}>
            In Google öffnen
          </Button>
        )}
      </div>
      {e.where && (
        <p className="kal-i-row">
          <Icon name="pin" size={13} />
          <span>{e.where}</span>
        </p>
      )}
      {e.attendees.length > 0 && (
        <div className="kal-i-sec">
          <span className="rd-lbl">Teilnehmer · {e.attendees.length}</span>
          {e.attendees.slice(0, 12).map((a) => (
            <p key={a.email} className="kal-i-row" title={a.email}>
              <span className="rd-tr rd-sp">{a.name || a.email}{a.self ? " (du)" : ""}</span>
              <span className={cx("rd-sc-t", a.status === "declined" && "kal-no")}>{STATUS[a.status] ?? ""}</span>
            </p>
          ))}
          {e.attendees.length > 12 && <p className="rd-sc-e">und {e.attendees.length - 12} weitere</p>}
        </div>
      )}
      {e.organizer && !e.attendees.length && <p className="rd-sc-e">Von {e.organizer}</p>}
      {desc.trim() && (
        <div className="kal-i-sec kal-i-desc">
          <Md text={desc.trim()} />
        </div>
      )}
    </section>
  );
}
