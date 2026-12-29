// Jeff's main view (⌘J, #jeff): one group per Bereich with what needs Alex, what runs and what is new. One card
// per group, rows divided by hairlines (never a card per row: those touched and overlapped, Alex 15 Dec). The
// status logic is lib/homeStatus.ts; the rules are in DESIGN.md "Jeff-Hauptansicht".
import { Fragment, useState } from "react";
import { countParts, ownKind, visibleRows, wordOf, type HomeGroup, type HomeKind, type HomeRow } from "../../lib/homeStatus.ts";
import type { Session } from "../../lib/sessions.ts";
import { Arrive, CallMark, Icon, useSettled } from "../ui.tsx";
import { Clip } from "../Clip.tsx";
import { activeOf, isT3, since } from "./Bereich.tsx";
import { btwTitle } from "../../lib/sessionOrder.ts";
import { deFormat } from "../../lib/dates.ts";

const fullTime = (ms: number) => deFormat(ms, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const MAX = 5;

/** Icon box (14px) + word: an amber dot for "braucht dich", a blue ring for "Läuft", a green check for "Fertig"
 *  (new or already opened: the row's title tells them apart, and an opened one's mark is dimmed). */
export function HomeStatus({ kind }: { kind: HomeKind }) {
  const cls = kind.k === "need" ? "need" : kind.k === "run" ? "run" : "ok";
  const settled = useSettled(kind.k === "run");
  return (
    <span className={"jh-s " + cls}>
      <i aria-hidden>{(kind.k === "neu" || kind.k === "seen") && <Arrive n={settled}><Icon name="test" size={14} stroke={1.8} /></Arrive>}</i>
      {wordOf(kind)}
    </span>
  );
}

/** Read or settled: its status mark is dimmed (views.css .jh-row.dim). */
export const quiet = (k: HomeKind) => k.k === "seen" || k.k === "off" || k.k === "rest";

function Time({ ms }: { ms: number }) {
  return (
    <span className="jh-time" title={fullTime(ms)}>
      {since(ms)}
    </span>
  );
}

function Row({ r, open, onOpen, onMenu }: { r: HomeRow; open?: string | null; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void }) {
  const { s, kind } = r;
  return (
    <Fragment>
      <button type="button" data-id={s.id} className={"jh-row" + (kind.k === "need" ? " w" : kind.k === "seen" ? " seen" : "") + (quiet(kind) ? " dim" : "") + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} onClick={() => onOpen(s.id)} onContextMenu={(e) => onMenu(e, s)}>
        <CallMark s={s} />
        <Clip className="jh-t" title={s.title} text={s.title} />
        <HomeStatus kind={kind} />
        <Time ms={activeOf(s)} />
      </button>
      {r.kids.map((k) => {
        const kk = ownKind(k);
        const meta = k.note ?? "";
        const t = btwTitle(k);
        // Narrow card: only the first part ("PR #1990"); narrower still the meta goes (CSS container query).
        const short = meta.split(" · ")[0];
        return (
          <button key={k.id} type="button" data-id={k.id} className={"jh-row jh-kid" + (quiet(kk) ? " dim" : "") + (k.id === open ? " on" : "")} aria-current={k.id === open || undefined} onClick={() => onOpen(k.id)} onContextMenu={(e) => onMenu(e, k)}>
            <span className="rd-kidline" aria-hidden />
            <span className={"st-run " + (isT3(k) ? "t3" : "hermes")}>{isT3(k) ? "T3" : "Hermes"}</span>
            {t.btw && <span className="rd-btw-tag">btw</span>}
            <CallMark s={k} size={12} />
            <span className="jh-t" title={t.title}>
              {t.title}
            </span>
            {meta && (
              <span className="jh-m" title={meta}>
                <span className="jh-m-full">{meta}</span>
                <span className="jh-m-short">{short}</span>
              </span>
            )}
            <HomeStatus kind={kk} />
            <Time ms={activeOf(k)} />
          </button>
        );
      })}
    </Fragment>
  );
}

/** The groups. `onArea`: "N weitere in …" opens that Bereich's page (sessions without a Bereich unfold in place).
 *  `colorOf`: a Bereich's colour, the dot before its name ("Ohne Bereich" grey). */
export function HomeGroups({ groups, open, onOpen, onMenu, onArea, colorOf }: { groups: HomeGroup[]; open?: string | null; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void; onArea: (id: string) => void; colorOf?: (id: string) => string | undefined }) {
  const [all, setAll] = useState(false);
  if (!groups.length) return <p className="jh-empty">Hier wartet gerade nichts.</p>;
  return (
    <div className="jh-wrap">
      {groups.map((g) => {
        const rows = g.id === "" && all ? g.rows : visibleRows(g, MAX);
        const more = g.rows.length - rows.length;
        return (
          <section key={g.id || "-"} className="jh-g" aria-label={g.name}>
            <div className="jh-h">
              <i className="jh-dot" style={{ background: (g.id && colorOf?.(g.id)) || "var(--st-noarea)" }} aria-hidden />
              <h2>{g.name}</h2>
              <span>
                {countParts(g).map((p, i) => (
                  <Fragment key={i}>
                    {i > 0 && " · "}
                    {p.blue ? <em>{p.text}</em> : p.text}
                  </Fragment>
                ))}
              </span>
            </div>
            <div className="jh-card">
              {rows.map((r) => (
                <Row key={r.s.id} r={r} open={open} onOpen={onOpen} onMenu={onMenu} />
              ))}
              {more > 0 && (
                <button type="button" className="jh-row jh-more" onClick={() => (g.id ? onArea(g.id) : setAll(true))}>
                  <span className="jh-t">
                    {more} weitere in {g.name}
                  </span>
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
