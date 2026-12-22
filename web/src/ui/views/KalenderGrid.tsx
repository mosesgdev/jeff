// Kalender: the time grid (day, week), the month grid, the list and the mini month. Ported from Life OS
// (life-os-v2 web/src/components/CalendarGrid.tsx, which adapts OpenMausBot, Apache-2.0; see server/calendar/NOTICE.md):
// a 24 h column, hour lines, the now line with its time, sweep a free slot to create, drag a card to move (also to another
// day), drag its lower edge to change the length, collision columns, routines as quiet dashed rows, Jeff's suggestions as
// dashed cards. Jeff's changes: the dot is the event's Bereich colour, German copy, Jeff's icons.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { t, tn } from "../../lib/cal/strings.ts";
import * as L from "../../lib/cal/logic.ts";
import type { Draft, Proposal } from "../../lib/cal/data.ts";
import { dateShort, dayNumber, hourLabel, monthYear, timeText, weekdayLong, weekdayShort } from "../../lib/cal/text.ts";
import { Icon, IconButton, cx } from "../ui.tsx";

const cc = (color: string) => ({ "--cc": color }) as CSSProperties;
export type ColorOf = (e: L.CalEvent) => string;

export function useMinute() {
  const [, bump] = useState(0);
  useEffect(() => {
    const i = setInterval(() => bump((x) => x + 1), 30_000);
    return () => clearInterval(i);
  }, []);
}

type Entry =
  | { id: string; kind: "event"; startMin: number; endMin: number; ev: L.CalEvent }
  | { id: string; kind: "routine"; startMin: number; endMin: number; block: L.RoutineBlock; more: L.RoutineBlock[] }
  | { id: string; kind: "proposal"; startMin: number; endMin: number; prop: Proposal };

export interface TimeGridProps {
  days: number[]; events: L.CalEvent[]; blocks: L.RoutineBlock[]; color: ColorOf; selected?: string;
  draft: Draft | null; onOpenEvent: (e: L.CalEvent) => void; onOpenRoutine: (b: L.RoutineBlock) => void;
  onCreate: (r: { start: number; end: number }) => void; onMove: (e: L.CalEvent, r: { start: number; end: number }) => void;
  onOpenDay: (d: number) => void;
  proposals?: Proposal[]; onDecide?: (p: Proposal, d: "approve" | "reject") => void; busy?: string[];
}

export function TimeGrid(p: TimeGridProps) {
  useMinute();
  const now = Date.now();
  const n = p.days.length;
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ key: string; start: number; end: number } | null>(null);
  const [sweep, setSweep] = useState<{ day: number; a: number; b: number } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const today = p.days.some((d) => L.sameDay(d, now));
    const nowH = Math.floor(L.minutesOfDay(now) / 60);
    el.scrollTop = Math.max(0, (today && nowH >= 8 && nowH <= 19 ? nowH - 2 : 7) * L.HOUR - 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.days[0], n]);

  const events = useMemo(() => p.events.map((e) => (drag && drag.key === e.key ? { ...e, start: drag.start, end: drag.end } : e)), [p.events, drag]);
  const allDay = (d: number) => L.allDayOnDay(events, d);

  const beginMove = (e: RPointerEvent, ev: L.CalEvent, mode: "move" | "resize") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!ev.canEdit || ev.id.startsWith("tmp-")) return;
    const [x0, y0] = [e.clientX, e.clientY];
    const colW = (cols.current?.getBoundingClientRect().width ?? 1) / n;
    let went = false, last = { start: ev.start, end: ev.end };
    const move = (m: PointerEvent) => {
      const [dx, dy] = [m.clientX - x0, m.clientY - y0];
      if (!went && Math.hypot(dx, dy) < 4) return;
      went = true;
      last = L.moved(ev, mode, (dy / L.HOUR) * 60, mode === "move" ? Math.round(dx / colW) : 0);
      setDrag({ key: ev.key, ...last });
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setDrag(null);
      if (!went) return void (mode === "move" && p.onOpenEvent(ev));
      if (last.start !== ev.start || last.end !== ev.end) p.onMove(ev, last);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

  const beginSweep = (e: RPointerEvent<HTMLDivElement>, day: number, di: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-cal-card]")) return;
    const top = e.currentTarget.getBoundingClientRect().top;
    const minAt = (y: number) => L.clamp(Math.floor((((y - top) / L.HOUR) * 60) / L.SNAP) * L.SNAP, 0, 24 * 60 - L.SNAP);
    const a = minAt(e.clientY);
    let b = a, went = false;
    const y0 = e.clientY;
    const move = (m: PointerEvent) => {
      if (!went && Math.abs(m.clientY - y0) < 4) return;
      went = true;
      b = minAt(m.clientY);
      setSweep({ day: di, a: Math.min(a, b), b: Math.max(a, b) + L.SNAP });
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setSweep(null);
      const [lo, hi] = went ? [Math.min(a, b), Math.max(a, b) + L.SNAP] : [a, a + 60];
      const at = (m: number) => L.zonedToEpoch({ ...L.wallOf(day + 12 * 3_600_000), h: Math.floor(Math.min(m, 24 * 60 - 1) / 60), mi: Math.min(m, 24 * 60 - 1) % 60 });
      p.onCreate({ start: at(lo), end: hi >= 24 * 60 ? L.addDays(day, 1) : at(hi) });
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

  const hasAllDay = p.days.some((d) => allDay(d).length);
  const todayShown = p.days.some((d) => L.sameDay(d, now));
  const gridCols = `56px repeat(${n}, minmax(0, 1fr))`;

  return (
    <div className="cal-tg" data-cal-grid={n === 1 ? "day" : "week"}>
      <div className="cal-hd" style={{ gridTemplateColumns: gridCols }}>
        <div />
        {p.days.map((d) => {
          const today = L.sameDay(d, now);
          return (
            <button type="button" key={d} className="cal-dh" onClick={() => p.onOpenDay(d)} data-tip={t("openDay")} disabled={n === 1}>
              <span data-today={today || undefined} className={cx("cal-dn", today && "today")}>
                {dayNumber(d)}
              </span>
              <span>{weekdayShort(d)}</span>
            </button>
          );
        })}
      </div>
      {hasAllDay && (
        <div className="cal-ad" style={{ gridTemplateColumns: gridCols }}>
          <div className="cal-adl">{t("allDay")}</div>
          {p.days.map((d) => (
            <div key={d} className="cal-adc">
              {allDay(d).map((e) => (
                <button key={e.key} type="button" data-cal-card data-item={`event:${e.key}`} onClick={() => p.onOpenEvent(e)} title={e.title} className={cx("cal-chip", p.selected === `event:${e.key}` && "sel")} style={cc(p.color(e))}>
                  <i />
                  <span>{e.title || t("noTitle")}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div ref={scroller} className="cal-scroll" data-cal-scroll>
        <div className="cal-body" style={{ height: L.HOUR * 24 }}>
          <div className="cal-gut">
            {Array.from({ length: 23 }, (_, i) => i + 1)
              .filter((h) => !todayShown || Math.abs(L.minutesOfDay(now) - h * 60) > 12)
              .map((h) => (
                <div key={h} className="cal-hl" style={{ top: h * L.HOUR }}>
                  {hourLabel(h)}
                </div>
              ))}
            {todayShown && (
              <div data-now-label className="cal-hl now" style={{ top: (L.minutesOfDay(now) / 60) * L.HOUR }}>
                {timeText(now)}
              </div>
            )}
          </div>
          <div ref={cols} className="cal-cols" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {p.days.map((day, di) => {
              const today = L.sameDay(day, now);
              const evEntries: Entry[] = L.timedOnDay(events, day).map((x) => ({ id: x.item.key, kind: "event" as const, startMin: x.startMin, endMin: x.endMin, ev: x.item }));
              // Routines are quiet background: runs that touch in time fold into one row ("first name +2").
              const rtEntries: Entry[] = [];
              for (const x of L.slicesForDay(p.blocks, day, 15).sort((a, b) => a.startMin - b.startMin)) {
                const prev = rtEntries[rtEntries.length - 1];
                if (prev && prev.kind === "routine" && x.startMin < prev.endMin) {
                  prev.more.push(x.item as L.RoutineBlock);
                  prev.endMin = Math.max(prev.endMin, x.startMin + 30);
                  continue;
                }
                rtEntries.push({ id: `r:${x.item.key}`, kind: "routine" as const, startMin: x.startMin, endMin: x.startMin + 30, block: x.item as L.RoutineBlock, more: [] });
              }
              const prEntries: Entry[] = (p.proposals ?? []).flatMap((pr): Entry[] => {
                const { start, end, allDay: ad } = pr.input;
                if (start === undefined || end === undefined || ad || !L.sameDay(start, day)) return [];
                const sm = L.minutesOfDay(start);
                return [{ id: `p:${pr.id}`, kind: "proposal", startMin: sm, endMin: Math.max(sm + Math.round((end - start) / 60_000), sm + 90), prop: pr }];
              });
              const entries = [...evEntries, ...rtEntries, ...prEntries];
              const pack = L.packCollisions(entries);
              return (
                <div key={day} data-cal-day={L.dateStr(day)} onPointerDown={(e) => beginSweep(e, day, di)} className={cx("cal-col", today && "today")}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="cal-line" style={{ top: h * L.HOUR }} />
                  ))}
                  {sweep?.day === di && <div className="cal-sweep" style={{ top: (sweep.a / 60) * L.HOUR, height: ((sweep.b - sweep.a) / 60) * L.HOUR }} />}
                  {p.draft && L.sameDay(p.draft.start, day) && !p.draft.allDay && (
                    <div className="cal-draft" style={{ top: (L.minutesOfDay(p.draft.start) / 60) * L.HOUR, height: Math.max(24, ((p.draft.end - p.draft.start) / 3_600_000) * L.HOUR - 2) }}>
                      {t("newEvent")} · {timeText(p.draft.start)}–{timeText(p.draft.end)}
                    </div>
                  )}
                  {entries.map((en) => {
                    const lay = pack.get(en.id) ?? { column: 0, columns: 1 };
                    const height = Math.max(24, ((en.endMin - en.startMin) / 60) * L.HOUR - 4);
                    const style: CSSProperties = { top: (en.startMin / 60) * L.HOUR + 2, height, left: `calc(${(lay.column / lay.columns) * 100}% + 4px)`, width: `calc(${100 / lay.columns}% - 8px)` };
                    const single = en.endMin - en.startMin <= 30;
                    if (en.kind === "proposal") {
                      const pr = en.prop;
                      const busy = p.busy?.includes(`proposal:${pr.id}`);
                      return (
                        <div key={en.id} data-cal-card data-proposal={pr.id} onPointerDown={(x) => x.stopPropagation()} className="cal-prop" style={style}>
                          <span className="cal-propfrom">{t("proposalFrom", { agent: pr.agent })}</span>
                          <span className="cal-evt">
                            <span>{pr.input.title}</span>
                          </span>
                          <span className="cal-evm">
                            {timeText(pr.input.start!)}–{timeText(pr.input.end!)}
                          </span>
                          <span className="cal-propact">
                            <button type="button" className="rd-btn p sm" disabled={busy} onClick={() => p.onDecide?.(pr, "approve")}>
                              {t("proposalApprove")}
                            </button>
                            <button type="button" className="rd-btn sm" disabled={busy} onClick={() => p.onDecide?.(pr, "reject")}>
                              {t("proposalReject")}
                            </button>
                          </span>
                        </div>
                      );
                    }
                    if (en.kind === "routine") {
                      const b = en.block, more = en.more.length;
                      return (
                        <button
                          key={en.id}
                          type="button"
                          data-cal-card
                          data-cal-routine={b.routineKey}
                          data-routine-status={b.status}
                          onClick={() => p.onOpenRoutine(b)}
                          onPointerDown={(x) => x.stopPropagation()}
                          title={more ? [b, ...en.more].map((x) => `${x.name} · ${timeText(x.start)}`).join("\n") : `${b.name} · ${timeText(b.start)}${b.count > 1 ? ` · ${tn("runs", b.count)}` : ""}`}
                          className={cx("cal-rt", b.status === "paused" && "paused", b.status === "failed" && "failed", p.selected === `routine:${b.routineKey}` && "sel")}
                          style={style}
                        >
                          <i />
                          <span>{b.name}</span>
                          {more > 0 ? <em>+{more}</em> : b.count > 1 && <em>×{b.count}</em>}
                        </button>
                      );
                    }
                    const e = en.ev, live = p.selected === `event:${e.key}`, temp = e.id.startsWith("tmp-");
                    return (
                      <div
                        key={en.id}
                        data-cal-card
                        data-item={`event:${e.key}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={live}
                        title={`${e.title || t("noTitle")} · ${timeText(e.start)}–${timeText(e.end)}${e.location ? ` · ${e.location}` : ""}`}
                        onPointerDown={(x) => beginMove(x, e, "move")}
                        onClick={() => !e.canEdit && p.onOpenEvent(e)}
                        onKeyDown={(k) => k.key === "Enter" && p.onOpenEvent(e)}
                        className={cx("cal-ev", live && "sel", temp && "temp", e.canEdit && !temp && "edit", drag?.key === e.key && "drag", e.end < now && "past", e.jeff && "focus")}
                        style={{ ...style, ...cc(p.color(e)) }}
                      >
                        {single || height < 44 ? (
                          <div className="cal-evs">
                            <i />
                            <span>{e.title || t("noTitle")}</span>
                            <em>{timeText(e.start)}</em>
                          </div>
                        ) : (
                          <div className="cal-evl">
                            <div className="cal-evt">
                              <i />
                              <span>{e.title || t("noTitle")}</span>
                            </div>
                            <div className="cal-evm">
                              {temp ? t("creating") : `${timeText(e.start)}–${timeText(e.end)}`}
                              {e.location && height >= 64 ? ` · ${e.location}` : ""}
                            </div>
                          </div>
                        )}
                        {e.canEdit && !temp && <div onPointerDown={(x) => beginMove(x, e, "resize")} aria-label={t("resize")} className="cal-rs" />}
                      </div>
                    );
                  })}
                  {today && (
                    <div data-now-line className="cal-nowline" style={{ top: (L.minutesOfDay(now) / 60) * L.HOUR - 1 }}>
                      <i />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---- month ----
export interface MonthGridProps {
  anchor: number; events: L.CalEvent[]; blocks: L.RoutineBlock[]; color: ColorOf; selected?: string;
  onOpenEvent: (e: L.CalEvent) => void; onOpenDay: (day: number) => void; onNew: (day: number) => void;
}
const MAX_CHIPS = 3;

export function MonthGrid(p: MonthGridProps) {
  useMinute();
  const now = Date.now();
  const weeks = L.monthGrid(p.anchor);
  return (
    <div className="cal-mg" data-cal-grid="month">
      <div className="cal-mgh">
        {weeks[0].map((d) => (
          <div key={d}>{weekdayShort(d)}</div>
        ))}
      </div>
      <div className="cal-mgb">
        {weeks.map((week) => (
          <div key={week[0]} className="cal-mgw">
            {week.map((day) => {
              const today = L.sameDay(day, now), inMonth = L.inMonth(day, p.anchor);
              const evs = p.events.filter((e) => (e.allDay ? L.allDayOnDay([e], day).length > 0 : L.timedOnDay([e], day).length > 0)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
              const routines = new Set(p.blocks.filter((b) => L.sameDay(b.start, day)).map((b) => b.routineKey)).size;
              return (
                <div key={day} data-cal-day={L.dateStr(day)} className={cx("cal-mc", !inMonth && "out")}>
                  <div className="cal-mct">
                    <button type="button" onClick={() => p.onOpenDay(day)} title={t("openDay")} className={cx("cal-md", today && "today")}>
                      {dayNumber(day)}
                    </button>
                    <button type="button" onClick={() => p.onNew(day)} title={t("newOnDay")} aria-label={t("newOnDay")} className="cal-mnew">
                      <Icon name="plus" size={13} />
                    </button>
                  </div>
                  {evs.slice(0, MAX_CHIPS).map((e) => (
                    <button key={e.key} type="button" data-cal-card data-item={`event:${e.key}`} onClick={() => p.onOpenEvent(e)} title={e.title} className={cx("cal-mev", p.selected === `event:${e.key}` && "sel")} style={cc(p.color(e))}>
                      <i />
                      {!e.allDay && <em>{timeText(e.start)}</em>}
                      <span>{e.title || t("noTitle")}</span>
                    </button>
                  ))}
                  {evs.length > MAX_CHIPS && (
                    <button type="button" onClick={() => p.onOpenDay(day)} className="cal-more">
                      {tn("moreEvents", evs.length - MAX_CHIPS)}
                    </button>
                  )}
                  {routines > 0 && (
                    <button type="button" onClick={() => p.onOpenDay(day)} data-cal-routines className="cal-mrt">
                      <Icon name="clock" size={11} />
                      {tn("routineCount", routines)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- list (the range as an agenda, one block per day) ----
export function ListView({ days, events, color, selected, onOpen }: { days: number[]; events: L.CalEvent[]; color: ColorOf; selected?: string; onOpen: (e: L.CalEvent) => void }) {
  const now = Date.now();
  const groups = days.map((d) => ({ d, all: L.allDayOnDay(events, d), timed: L.timedOnDay(events, d) })).filter((g) => g.all.length + g.timed.length > 0);
  if (!groups.length) return <div className="cal-empty">{t("listEmpty")}</div>;
  const row = (e: L.CalEvent, tm: string) => (
    <button key={e.key + tm} type="button" data-cal-card data-item={`event:${e.key}`} aria-pressed={selected === `event:${e.key}`} onClick={() => onOpen(e)} className={cx("cal-lr", selected === `event:${e.key}` && "sel", e.end < now && "past")} style={cc(color(e))}>
      <span className="cal-lt">{tm}</span>
      <i />
      <span className="cal-ln">{e.title || t("noTitle")}</span>
      {e.location && <span className="cal-ll">{e.location}</span>}
    </button>
  );
  return (
    <div className="cal-list" data-cal-list>
      {groups.map((g) => (
        <section key={g.d} data-cal-list-day={L.dateStr(g.d)}>
          <h3 className={cx(L.sameDay(g.d, now) && "today")}>
            <span>
              {weekdayLong(g.d)}, {dateShort(g.d)}
            </span>
          </h3>
          {g.all.map((e) => row(e, t("allDay")))}
          {g.timed.map((x) => row(x.item, `${timeText(x.item.start)}–${timeText(x.item.end)}`))}
        </section>
      ))}
    </div>
  );
}

// ---- mini month (side column) ----
export function MiniMonth({ shown, band, onPick, onShift }: { shown: number; band: number[]; onPick: (day: number) => void; onShift: (dir: -1 | 1) => void }) {
  const weeks = L.monthGrid(shown);
  const now = Date.now();
  return (
    <div className="cal-mini" data-cal-mini>
      <div className="cal-minih">
        <b>{monthYear(shown)}</b>
        <IconButton icon="left" label={t("prevMonth")} onClick={() => onShift(-1)} />
        <IconButton icon="right" label={t("nextMonth")} onClick={() => onShift(1)} />
      </div>
      <div className="cal-minig">
        {weeks[0].map((d) => (
          <span key={d} className="wd">
            {weekdayShort(d).slice(0, 2)}
          </span>
        ))}
        {weeks.flat().map((d) => {
          const today = L.sameDay(d, now), inMonth = L.inMonth(d, shown);
          const i = band.findIndex((x) => L.sameDay(x, d));
          const inBand = i >= 0 && !today;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-label={L.dateStr(d)}
              aria-current={today ? "date" : undefined}
              className={cx(today ? "today" : inBand ? "band" : !inMonth && "out", inBand && i === 0 && "first", inBand && i === band.length - 1 && "last")}
            >
              {dayNumber(d)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
