// Heute (Alex, 21 Dec; design: Heute-Artefakt Version 3, Variante C2): what today asks of Alex.
// Step 1: the Zusagen (server/zusagen), overdue ones marked, ticked right here, and the card before a meeting (from
// 10 minutes before until 15 minutes in) with the three most binding, their progress and one neutral sentence.
// Step 2: Heute liefern, the three most binding with the capacity in plain words (free time between today's events
// after 1 h buffer, Alex's own time per Zusage 15/45/90), and for overdue ones that no longer fit a draft to agree
// a new date. The draft only opens the WhatsApp chat with the text in the field; Jeff never sends it.
import { useEffect, useMemo, useState } from "react";
import { get } from "../../lib/api.ts";
import { addDays, dayStart, span, useCalendarRange } from "../../lib/calendar.ts";
import { deFormat } from "../../lib/dates.ts";
import { capacity, capacityLine, DELIVER_MAX, firstNames, renegotiation } from "../../lib/heute.ts";
import { usePlan } from "../../lib/plan.ts";
import { setZusage, useZusagen, type Brief, type Zusage } from "../../lib/zusagen.ts";
import { cx } from "../ui.tsx";
import { info } from "../eingang/store.ts";

const MAX = 5;
const day = (t: number) => deFormat(t, { day: "numeric", month: "numeric" });
const names = (to: string[]) => {
  const n = to.map((p) => p.split(/\s+/)[0]);
  return n.length > 2 ? `${n.slice(0, -1).join(", ")} und ${n.at(-1)}` : n.join(" und ");
};
const fail = (e: unknown) => info(String((e as Error)?.message ?? e));

/** The deadline in front: "seit 7.12." (overdue, amber), "bis 23.12.", or nothing. */
function Due({ z }: { z: Pick<Zusage, "due" | "overdue"> }) {
  if (!z.due) return <span className="hz-due none">ohne Frist</span>;
  return <span className={cx("hz-due", z.overdue && "late")}>{z.overdue ? `seit ${day(z.due)}` : `bis ${day(z.due)}`}</span>;
}

function Check({ id, label }: { id: string; label: string }) {
  return <button type="button" className="hz-check" aria-label={`Erledigt: ${label}`} data-tip="Erledigt" onClick={() => setZusage(id, { status: "erledigt" }).catch(fail)} />;
}

function MeetingCard({ b, now }: { b: Brief; now: number }) {
  const min = Math.round((b.meeting.start - now) / 60_000);
  const when = min > 0 ? `In ${min} Min` : min === 0 ? "Jetzt" : `Seit ${-min} Min`;
  return (
    <section className="hz-card hz-meet" aria-label={`Vor dem Meeting: ${b.meeting.title}`}>
      <span className="hz-lbl">
        {when} · {b.meeting.title}
      </span>
      <h2 className="hz-title">
        {b.count} offene {b.count === 1 ? "Punkt" : "Punkte"} mit {b.with}
      </h2>
      {b.count > b.items.length && <span className="hz-foot">Die drei wichtigsten zuerst</span>}
      <div className="hz-mt">
        {b.items.map((i) => (
          <div key={i.id} className="hz-mt-r">
            <Check id={i.id} label={i.text} />
            <div className="hz-mt-l">
              <span className="hz-mt-t">{i.text}</span>
              <span className="hz-mt-m">
                <b className={cx("hz-prog", i.progress === "hängt" && "late")}>{i.progress}</b>
                {i.due ? (
                  <>
                    {" · "}
                    <span className={cx(i.overdue && "hz-late")}>{i.overdue ? `seit ${day(i.due)}` : `bis ${day(i.due)}`}</span>
                  </>
                ) : null}
                {" · "}
                {i.source}
              </span>
              <span className="hz-mt-say">Sagen: {i.say}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const NEXT_EFFORT = { 15: 45, 45: 90, 90: 15 } as const;

/** One of the three to deliver today: deadline in front, Alex's own time (tap: 15 → 45 → 90), fits or not. */
function Deliver({ z, fits }: { z: Zusage; fits: boolean }) {
  return (
    <div className="hz-row" role="listitem">
      <Check id={z.id} label={z.text} />
      <Due z={z} />
      <div className="hz-row-l">
        <span className="hz-row-t" title={z.text}>
          {z.text}
        </span>
        <span className="hz-row-m">
          an {firstNames(z.to)} · {z.source.title} {day(z.source.at)}
        </span>
      </div>
      {!fits && <span className="hz-nofit">{z.overdue ? "passt heute nicht" : "morgen"}</span>}
      <button type="button" className="hz-eff" data-tip={z.effortBy === "alex" ? "Dein Aufwand, tippen zum Ändern" : "Von Jeff geschätzt, tippen zum Ändern"} aria-label={`Aufwand ${z.effort} Minuten, ändern`} onClick={() => setZusage(z.id, { effort: NEXT_EFFORT[z.effort] }).catch(fail)}>
        {z.effortBy === "jeff" ? "ca. " : ""}
        {z.effort} Min
      </button>
    </div>
  );
}

type WaChat = { id: string; name: string };

/** The draft to agree a new date for overdue promises that no longer fit. Opening it puts it into the chat's field. */
function Renegotiate({ items, now, onWhatsApp }: { items: Zusage[]; now: number; onWhatsApp?: (chat: string, text: string) => void }) {
  const [text, setText] = useState(() => renegotiation(items, now));
  const [edit, setEdit] = useState(false);
  const [chat, setChat] = useState<WaChat | null>(null);
  const key = items.map((z) => z.id).join();
  useEffect(() => setText(renegotiation(items, now)), [key]);
  useEffect(() => {
    let live = true;
    const firsts = items[0]?.to.map((p) => p.split(/\s+/)[0].toLowerCase()) ?? [];
    get<WaChat[] | { chats: WaChat[] }>("/api/wa/chats").then(
      (r) => {
        const list = Array.isArray(r) ? r : r.chats;
        const hit = firsts.map((f) => list.find((c) => !c.id.endsWith("@g.us") && c.name?.toLowerCase().split(/\s+/)[0] === f)).find(Boolean) ?? null;
        if (live) setChat(hit);
      },
      () => {},
    );
    return () => void (live = false);
  }, [key]);
  const copy = () => navigator.clipboard?.writeText(text).then(() => info("Entwurf kopiert."), fail);
  return (
    <div className="hz-draft">
      <span className="hz-lbl">
        Entwurf an {firstNames(items[0].to)} · wird nie automatisch gesendet
      </span>
      {edit ? <textarea className="hz-draft-t" value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-label="Entwurf bearbeiten" /> : <p className="hz-draft-p">{text}</p>}
      <div className="hz-draft-f">
        <button type="button" className="hz-btn" onClick={() => setEdit(!edit)}>
          {edit ? "Fertig" : "Bearbeiten"}
        </button>
        {chat && onWhatsApp ? (
          <button type="button" className="hz-btn" onClick={() => onWhatsApp(chat.id, text)} data-tip="Öffnet den Chat, der Text steht im Feld. Senden machst du.">
            Im Chat mit {chat.name.split(/\s+/)[0]} öffnen
          </button>
        ) : (
          <button type="button" className="hz-btn" onClick={copy}>
            Kopieren
          </button>
        )}
      </div>
    </div>
  );
}

function Liefern({ open, now, onWhatsApp }: { open: Zusage[]; now: number; onWhatsApp?: (chat: string, text: string) => void }) {
  const today = dayStart(now);
  const { events } = useCalendarRange(today, addDays(today, 1));
  const plan = usePlan();
  const top = open.slice(0, DELIVER_MAX);
  const cap = useMemo(() => {
    const busy = (events ?? []).filter((e) => !e.allDay).map(span);
    return capacity(now, today, plan?.work ?? [8, 19], busy, top.map((z) => ({ id: z.id, effort: z.effort })));
  }, [events, plan?.work, now, top.map((z) => `${z.id}:${z.effort}`).join()]);
  const line = capacityLine(cap, top.length);
  const fits = new Set(cap.fits);
  const late = top.filter((z) => z.overdue && !fits.has(z.id));
  // one draft per person group: the people of the first overdue one that does not fit
  const group = late.filter((z) => z.to.join() === late[0]?.to.join());
  return (
    <section className="hz-sec" aria-label="Heute liefern">
      <div className="hz-sh">
        <h2>Heute liefern</h2>
      </div>
      {top.length === 0 ? (
        <p className="hz-empty">Heute ist keine Zusage fällig.</p>
      ) : (
        <>
          <p className="hz-cap">
            {events === null ? (
              "Rechne mit dem Kalender …"
            ) : (
              <>
                <b>{line.free}</b> {line.rest}
                <span className="hz-cap-m">
                  Dein Aufwand: {top.map((z) => z.effort).join(" + ")} Min
                  {top.some((z) => z.effortBy === "jeff") ? ", von Jeff geschätzt" : ""}
                </span>
              </>
            )}
          </p>
          <div className="hz-list" role="list">
            {top.map((z) => (
              <Deliver key={z.id} z={z} fits={events === null || fits.has(z.id)} />
            ))}
          </div>
          {events !== null && group.length > 0 && <Renegotiate items={group} now={now} onWhatsApp={onWhatsApp} />}
        </>
      )}
    </section>
  );
}

function Row({ z }: { z: Zusage }) {
  return (
    <div className="hz-row" role="listitem">
      <Check id={z.id} label={z.text} />
      <Due z={z} />
      <div className="hz-row-l">
        <span className="hz-row-t" title={z.text}>
          {z.text}
        </span>
        <span className="hz-row-m">
          an {names(z.to)} · {z.source.title} {day(z.source.at)}
          {z.firstDue && z.due !== z.firstDue ? ` · zuerst bis ${day(z.firstDue)}` : ""}
        </span>
      </div>
    </div>
  );
}

export function HeutePage({ onWhatsApp }: { onWhatsApp?: (chat: string, text: string) => void }) {
  const v = useZusagen();
  const [all, setAll] = useState(false);
  const now = v?.now ?? Date.now();
  const open = v?.list.filter((z) => z.status === "offen") ?? [];
  const late = open.filter((z) => z.overdue).length;
  const doneToday = v?.list.filter((z) => z.status === "erledigt" && z.updatedAt >= new Date(now).setHours(0, 0, 0, 0) && z.log.at(-1)?.by !== "import") ?? [];
  const rest = open.slice(DELIVER_MAX);
  const shown = all ? rest : rest.slice(0, MAX);
  return (
    <section className="hz" aria-label="Heute">
      <header className="rd-phead hz-h">
        <h1 className="rd-h1">Heute</h1>
        <span className="rd-phead-sub rd-tr">{deFormat(now, { weekday: "long", day: "numeric", month: "long" })}</span>
      </header>
      <div className="hz-body">
        {v?.brief && <MeetingCard b={v.brief} now={now} />}
        {v ? <Liefern open={open} now={now} onWhatsApp={onWhatsApp} /> : <p className="hz-empty">Lädt …</p>}
        <section className="hz-sec" aria-label="Weitere Zusagen">
          <div className="hz-sh">
            <h2>Weitere Zusagen</h2>
            {v && open.length > 0 && <span>{rest.length ? `${rest.length}` : "keine"} · insgesamt {open.length} offen{late ? `, ${late} überfällig` : ""}</span>}
          </div>
          {v && rest.length > 0 && (
            <div className="hz-list" role="list">
              {shown.map((z) => (
                <Row key={z.id} z={z} />
              ))}
              {rest.length > MAX && (
                <button type="button" className="hz-more" onClick={() => setAll(!all)}>
                  {all ? "Weniger anzeigen" : `Alle anzeigen · ${rest.length}`}
                </button>
              )}
            </div>
          )}
          {v && open.length === 0 && <p className="hz-empty">Keine offenen Zusagen. Neue kommen aus den Meetings von selbst dazu.</p>}
          {doneToday.length > 0 && (
            <p className="hz-done">
              Heute erledigt: {doneToday.map((z) => z.text).join(", ")}{" "}
              <button type="button" className="hz-undo" onClick={() => setZusage(doneToday[0].id, { status: "offen" }).catch(fail)}>
                Letzte zurücknehmen
              </button>
            </p>
          )}
        </section>
      </div>
    </section>
  );
}
