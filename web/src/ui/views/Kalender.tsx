// Kalender (a module page, like Mail): the configured Google calendars as a day, week or month view, with
// an inspector on the right for the chosen event or, without one, the day's agenda. Read-only: Google is
// the place to change an event ("In Google öffnen"). The week shows Monday to Friday; Saturday and Sunday
// join when something is on them. Events take their Bereich's colour (config calendar.calendars[].area).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, type JeffConfig } from "../../lib/api.ts";
import { addDays, dayStart, rangeOf, sameDay, span, useCalendarRange, type CalEvent, type CalView } from "../../lib/calendar.ts";
import { Md } from "../../lib/md.tsx";
import { areaLooks, type AreaLook } from "../areas.ts";
import { Button, Icon, IconButton, Tabs, cx } from "../ui.tsx";

const VIEW_KEY = "jeff.cal.view";
const HOUR = 44; // px per hour in the time grid
const de = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("de-DE", o);
const hm = (t: number) => new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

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
export function KalenderPage({ view: start }: { view?: CalView } = {}) {
  const [view, setViewState] = useState<CalView>(() => start ?? ((localStorage.getItem(VIEW_KEY) as CalView) || "week"));
  const setView = (v: CalView) => (setViewState(v), localStorage.setItem(VIEW_KEY, v));
  const [anchor, setAnchor] = useState(() => dayStart(Date.now()));
  const [sel, setSel] = useState<CalEvent | null>(null);
  const [looks, setLooks] = useState<AreaLook[]>([]);
  useEffect(() => void get<JeffConfig>("/api/config").then((c) => setLooks(areaLooks(c)), () => {}), []);
  const r = useMemo(() => rangeOf(view, anchor), [view, anchor]);
  const { events, error, reload } = useCalendarRange(r.from, r.to);
  const list = events ?? [];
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
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const agendaDay = view === "day" || !r.days.some((d) => sameDay(d, Date.now())) ? (view === "month" ? dayStart(Date.now()) : r.days[0]) : dayStart(Date.now());
  return (
    <div className="kal">
      <header className="kal-h">
        <div className="rd-col" style={{ minWidth: 0 }}>
          <h1 className="rd-h1">Kalender</h1>
          <span className="rd-sub">{label(view, days, anchor)}</span>
        </div>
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
        <aside className="rd-side kal-insp" aria-label={sel ? "Termin" : "Tagesübersicht"}>
          {sel ? <Inspector e={sel} color={color(sel)} looks={looks} onClose={() => setSel(null)} /> : <Agenda day={agendaDay} list={list} loading={events === null} onSel={setSel} color={color} />}
        </aside>
      </div>
    </div>
  );
}

function TimeGrid({ days, list, sel, onSel, color, onDay }: { days: number[]; list: CalEvent[]; sel: CalEvent | null; onSel: (e: CalEvent) => void; color: (e: CalEvent) => string; onDay: (d: number) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  useLayoutEffect(() => {
    // Land on the working day: an hour before the first event, never later than 8:00.
    const first = days.flatMap((d) => lanes(list, d)).reduce((m, x) => Math.min(m, new Date(x.s).getHours()), 8);
    if (scroller.current) scroller.current.scrollTop = Math.max(0, first - 1) * HOUR;
  }, [days.join()]); // eslint-disable-line react-hooks/exhaustive-deps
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
                <button key={e.id} type="button" className={cx("kal-chip", sel?.id === e.id && "on")} style={{ "--c": color(e) } as React.CSSProperties} onClick={() => onSel(e)}>
                  <span className="rd-tr">{e.title}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div ref={scroller} className="kal-tg-scroll">
        <div className="kal-tg-body" style={{ ...cols, height: 24 * HOUR }}>
          <div className="kal-gut">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} style={{ top: (h + 1) * HOUR }}>
                {String(h + 1).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          {days.map((d) => (
            <div key={d} className={cx("kal-col", sameDay(d, now) && "today")}>
              {lanes(list, d).map(({ e, s, en, lane, of }) => {
                const top = ((s - d) / 3600e3) * HOUR;
                const h = Math.max(18, ((en - s) / 3600e3) * HOUR - 2);
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={cx("kal-ev", sel?.id === e.id && "on", h < 34 && "short", s + 0 < now && span(e).e < now && "past")}
                    style={{ top, height: h, left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)`, "--c": color(e) } as React.CSSProperties}
                    onClick={() => onSel(e)}
                  >
                    <span className="rd-tr kal-ev-t">{e.title}</span>
                    <span className="rd-mono kal-ev-m">
                      {hm(span(e).s)}
                      {h >= 34 && e.where ? ` · ${e.where}` : ""}
                    </span>
                  </button>
                );
              })}
              {sameDay(d, now) && <i className="kal-now" style={{ top: ((now - d) / 3600e3) * HOUR }} />}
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
              <button key={e.id} type="button" className={cx("kal-mo-e", e.allDay && "all", sel?.id === e.id && "on")} style={{ "--c": color(e) } as React.CSSProperties} onClick={() => onSel(e)}>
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

function Agenda({ day, list, loading, onSel, color }: { day: number; list: CalEvent[]; loading: boolean; onSel: (e: CalEvent) => void; color: (e: CalEvent) => string }) {
  const evs = eventsOn(list, day).sort((a, b) => Number(b.allDay) - Number(a.allDay) || span(a).s - span(b).s);
  const next = list.find((e) => !e.allDay && span(e).s > Date.now());
  return (
    <section className="rd-sc">
      <div className="rd-sc-h static">
        <Icon name="cal" size={13} />
        <span className="rd-sp">{sameDay(day, Date.now()) ? "Heute" : de(day, { weekday: "long", day: "numeric", month: "long" })}</span>
        {evs.length > 0 && <span className="rd-mono">{evs.length}</span>}
      </div>
      {loading && <p className="rd-sc-e">Lädt …</p>}
      {!loading && !evs.length && <p className="rd-sc-e">Keine Termine{sameDay(day, Date.now()) ? " mehr heute" : ""}.</p>}
      <div className="rd-col">
        {evs.map((e) => (
          <button key={e.id} type="button" className="rd-sc-row" onClick={() => onSel(e)}>
            <i className="kal-dot" style={{ background: color(e) }} />
            <span className="rd-mono rd-sc-t">{e.allDay ? "ganztägig" : hm(span(e).s)}</span>
            <span className="rd-tr rd-sp">{e.title}</span>
          </button>
        ))}
      </div>
      {next && !sameDay(span(next).s, day) && (
        <p className="rd-sc-e">
          Als Nächstes: {next.title}, {de(span(next).s, { weekday: "short" }).replace(".", "")} {hm(span(next).s)}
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
