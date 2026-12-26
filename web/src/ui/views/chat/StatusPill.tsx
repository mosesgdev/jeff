// The status pill above the composer (DESIGN.md "Status-Pille"): the one place that says what goes on in this session.
// lib/statusPill.ts decides what stands on it; here it only shows. It lies over a strip the chat always keeps free
// (chat.css .rd-dock, .rd-scr), so it comes and goes without moving a line and without covering the last message. A
// click opens the details as a card over it, in place; Esc, a click elsewhere or the pill close it.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { clockAt, pillSince, pillStates, pillWord, type PillInput, type PillState, type PillTask } from "../../../lib/statusPill.ts";
import { Button, Icon, cx, useDismiss, type IconName } from "../../ui.tsx";
import { Shimmer, dur, toolInfo, useNow } from "./Turn.tsx";

/** What was shown last, for as long as it fades out. */
function useLeaving<T>(now: T | null, ms = 150): { value: T | null; out: boolean } {
  const [held, setHeld] = useState(now);
  const last = useRef(now);
  if (now !== null) last.current = now;
  useEffect(() => {
    if (now !== null) return setHeld(now);
    const t = setTimeout(() => setHeld(null), ms);
    return () => clearTimeout(t);
  }, [now === null, ms]);
  return now !== null ? { value: now, out: false } : { value: held === null ? null : last.current, out: true };
}

const iconOf = (s: PillState, status?: string | null): IconName => {
  switch (s.k) {
    case "limit":
      return "alert";
    case "work":
      return /^(denkt nach|schreibt)?$/i.test(status ?? "") ? "brain" : toolInfo((status ?? "").split(" · ")[0])[0];
    case "queue":
      return "clock";
    case "background":
      return "gear";
    case "branch":
      return "info";
    default:
      return "branch";
  }
};

export type PillActions = { onSession?: (id: string) => void; onUnqueue?: (run: string) => void; onBranchSeen?: () => void };

export function StatusPill({ input, onSession, onUnqueue, onBranchSeen }: { input: PillInput } & PillActions) {
  const states = pillStates(input);
  const shown = useLeaving(states.length ? { states, status: input.status } : null);
  const [open, setOpen] = useState(false);
  const card = useLeaving(open && states.length ? states : null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), box);
  // Nothing left to tell: the card goes with its pill and does not come back open with the next state.
  useEffect(() => void (!states.length && setOpen(false)), [!states.length]);
  const lead = shown.value?.states[0];
  const since = lead ? pillSince(lead) : null;
  const now = useNow(!!lead && (since != null || open));
  if (!shown.value || !lead) return null;
  const word = pillWord(lead, now);
  const rest = shown.value.states.length - 1;
  return (
    <div ref={box} className={cx("rd-spill", shown.out && "out")} inert={shown.out}>
      {card.value && (
        <div id={id} className={cx("rd-spill-card", card.out && "out")} role="group" aria-label="Was gerade läuft" inert={card.out}>
          {card.value.map((s) => (
            <section key={s.k} className="rd-spill-s" aria-label={pillWord(s, now)}>
              <Details s={s} now={now} onSession={onSession && ((sid) => (setOpen(false), onSession(sid)))} onUnqueue={onUnqueue} onBranchSeen={onBranchSeen} />
            </section>
          ))}
        </div>
      )}
      <button type="button" className={cx("rd-spill-b", lead.k)} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span key={lead.k} className="rd-spill-i">
          <Icon name={iconOf(lead, shown.value.status)} size={14} />
        </span>
        <span className="rd-spill-w" aria-live="polite">
          {lead.k === "work" ? <Shimmer key={word} text={word} /> : <span key={lead.k}>{word}</span>}
        </span>
        {since != null && <span className="rd-spill-t">{dur((now - since) / 1000)}</span>}
        {rest > 0 && (
          <span className="rd-spill-n" aria-label={rest === 1 ? "und 1 weiterer Zustand" : `und ${rest} weitere Zustände`}>
            +{rest}
          </span>
        )}
        <span className="rd-spill-c" aria-hidden>
          <Icon name="down" size={12} />
        </span>
      </button>
    </div>
  );
}

function Details({ s, now, onSession, onUnqueue, onBranchSeen }: { s: PillState; now: number } & PillActions) {
  const age = (since: number | null) => (since != null ? dur((now - since) / 1000) : "");
  if (s.k === "need" || s.k === "wait")
    return (
      <>
        <Head>{pillWord(s, now)}</Head>
        {s.tasks.map((t) => (
          <TaskRow key={t.key} t={t} time={age(t.since)} onSession={onSession} />
        ))}
      </>
    );
  if (s.k === "queue")
    return (
      <>
        <Head>{pillWord(s, now)}</Head>
        {s.messages.map((q) => (
          <div key={q.id} className="rd-spill-r">
            <span className="rd-spill-rt" data-tip={q.text}>{q.text}</span>
            {onUnqueue && (
              <Button size="sm" variant="quiet" onClick={() => onUnqueue(q.run)}>
                Zurückziehen
              </Button>
            )}
          </div>
        ))}
      </>
    );
  if (s.k === "background")
    return (
      <>
        <Head>Arbeitet im Hintergrund</Head>
        {s.workers.map((w) => (
          <div key={w.id} className="rd-spill-r">
            <span className="rd-spill-rt mono" data-tip={w.label}>{w.label}</span>
            <span className="rd-spill-rd">{age(w.startedAt || null)}</span>
          </div>
        ))}
        {!s.workers.length && <p className="rd-spill-p">T3 meldet sich, sobald die Hintergrundarbeit fertig ist.</p>}
      </>
    );
  if (s.k === "work")
    return (
      <>
        <Head>{s.word}</Head>
        {s.on && <p className="rd-spill-p mono">{s.on}</p>}
        <p className="rd-spill-p">{s.since != null ? `Seit ${clockAt(s.since, now)}` : "Beginn nicht bekannt."}</p>
      </>
    );
  if (s.k === "limit")
    return (
      <>
        <Head>{pillWord(s, now)}</Head>
        {s.text && <p className="rd-spill-p">{s.text}</p>}
        <p className="rd-spill-p">{s.reset != null && s.reset <= now ? "Mit einer Nachricht geht es weiter." : "Die Session wartet. Nach dem Reset geht es mit einer Nachricht weiter."}</p>
      </>
    );
  return (
    <>
      <Head>Branch gewechselt</Head>
      <p className="rd-spill-p mono">
        {s.from} → {s.to}
      </p>
      {onBranchSeen && (
        <div className="rd-spill-r end">
          <Button size="sm" onClick={onBranchSeen}>
            Ausblenden
          </Button>
        </div>
      )}
    </>
  );
}

const Head = ({ children }: { children: ReactNode }) => <p className="rd-spill-h">{children}</p>;

function TaskRow({ t, time, onSession }: { t: PillTask; time: string; onSession?: (id: string) => void }) {
  const row = (
    <Fragment>
      <span className="rd-spill-rt">{t.title}</span>
      {t.need && (
        <span className="rd-spill-need">
          <i aria-hidden />
          {t.need}
        </span>
      )}
      <span className="rd-spill-rd">{time}</span>
    </Fragment>
  );
  return t.id && onSession ? (
    <button type="button" className="rd-spill-r" onClick={() => onSession(t.id!)} data-tip="Session öffnen">
      {row}
    </button>
  ) : (
    <div className="rd-spill-r">{row}</div>
  );
}
