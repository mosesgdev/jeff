// Heute (Alex, 21 Dec; design: Heute-Artefakt Version 3, Variante C2): what today asks of Alex. Step 1 of the build
// list: the Zusagen (server/zusagen), overdue ones marked, ticked right here, and the card before a meeting (from
// 10 minutes before until 15 minutes in): how many points are open with its people and the three most binding,
// with their progress and one neutral sentence to say. Later steps add capacity, Jetzt and the day line.
import { useState } from "react";
import { deFormat } from "../../lib/dates.ts";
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

export function HeutePage() {
  const v = useZusagen();
  const [all, setAll] = useState(false);
  const now = v?.now ?? Date.now();
  const open = v?.list.filter((z) => z.status === "offen") ?? [];
  const late = open.filter((z) => z.overdue).length;
  const doneToday = v?.list.filter((z) => z.status === "erledigt" && z.updatedAt >= new Date(now).setHours(0, 0, 0, 0) && z.log.at(-1)?.by !== "import") ?? [];
  const shown = all ? open : open.slice(0, MAX);
  return (
    <section className="hz" aria-label="Heute">
      <header className="rd-phead hz-h">
        <h1 className="rd-h1">Heute</h1>
        <span className="rd-phead-sub rd-tr">{deFormat(now, { weekday: "long", day: "numeric", month: "long" })}</span>
      </header>
      <div className="hz-body">
        {v?.brief && <MeetingCard b={v.brief} now={now} />}
        <section className="hz-sec" aria-label="Zusagen">
          <div className="hz-sh">
            <h2>Zusagen</h2>
            {v && <span>{open.length ? `${open.length} offen${late ? `, ${late} überfällig` : ""}` : "nichts offen"}</span>}
          </div>
          {!v ? (
            <p className="hz-empty">Lädt …</p>
          ) : open.length ? (
            <div className="hz-list" role="list">
              {shown.map((z) => (
                <Row key={z.id} z={z} />
              ))}
              {open.length > MAX && (
                <button type="button" className="hz-more" onClick={() => setAll(!all)}>
                  {all ? "Weniger anzeigen" : `Alle anzeigen · ${open.length}`}
                </button>
              )}
            </div>
          ) : (
            <p className="hz-empty">Keine offenen Zusagen. Neue kommen aus den Meetings von selbst dazu.</p>
          )}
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
