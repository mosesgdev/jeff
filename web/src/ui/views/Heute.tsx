// Heute (Alex, 21 Dec; design: Heute-Artefakt Version 3, Variante C2): what today asks of Alex.
// Step 1: the Zusagen (server/zusagen), overdue ones marked, ticked right here, and the card before a meeting (from
// 10 minutes before until 15 minutes in) with the three most binding, their progress and one neutral sentence.
// Step 2: Heute liefern, the three most binding with the capacity in plain words (free time between today's events
// after 1 h buffer, Alex's own time per Zusage 15/45/90), and for overdue ones that no longer fit a draft to agree
// a new date. The draft only opens the WhatsApp chat with the text in the field; Jeff never sends it.
// Step 3: Jetzt (Alex's own step for the most binding Zusage, fitting the free stretch he is in, one black button,
// Später brings the next, Sprechen starts GPT Live on Jeff's page) and the day line from now (events, focus blocks,
// buffers; a side project without focus time today gets a free hour offered, written into Google only on a click).
// Step 4: Braucht dich, only sessions that wait for Alex's decision (a question or an approval), answered right here
// (QuickAnswer: the offered choices as buttons, Erlauben/Ablehnen, a reply), the longest waiting first. "X Sessions
// warten darauf" only once a session names what blocks it (none does yet; a sub-session proves nothing). Hidden at 0.
// Step 5: the rituals, voice first. Until 11 the Jetzt slot is the morning briefing (what Jeff planned, what came in
// overnight, one question only when something does not fit; "Anhören" reads it aloud with the system's voice, on
// the device). From 90 minutes before the end of the working day it is the evening dump: Alex speaks (dictation),
// the text goes into Persönlich's daily note in the vault and a Jeff session sorts it (Zusagen never moved, only a
// proposal to agree a new date; ticks only after Alex says yes).
import { useEffect, useMemo, useState } from "react";
import { get, post } from "../../lib/api.ts";
import { record } from "../../lib/gptlive.ts";
import { addDays, dayStart, span, useCalendarRange } from "../../lib/calendar.ts";
import { atHour, type Span } from "../../lib/planTime.ts";
import { useSessions, startSession, type Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import { deFormat } from "../../lib/dates.ts";
import { busyNow, capacity, capacityLine, DELIVER_MAX, buffers, firstNames, focusSlot, gapEnd, renegotiation, STEP_MIN, stepOf, type Capacity } from "../../lib/heute.ts";
import { addBlock, usePlan } from "../../lib/plan.ts";
import { setZusage, useZusagen, type Brief, type Zusage } from "../../lib/zusagen.ts";
import { cx, Icon } from "../ui.tsx";
import { QuickButtons, QuickReply, useQuickAnswer } from "./QuickAnswer.tsx";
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

/** One session that waits for Alex: its question in one sentence, the answer right here. */
function Ask({ s, areas, agent, onSession }: { s: Session; areas: AreaLook[]; agent: string; onSession?: (id: string) => void }) {
  const q = useQuickAnswer(s);
  const area = areas.find((a) => a.id === s.area);
  const text = (s.preview ?? "").replace(/^Freigabe:\s*/, "").split(/(?<=[.?!])\s/)[0] || "Wartet auf deine Antwort.";
  return (
    <div className="hz-ask">
      <div className="hz-ask-h">
        <span className="hz-ask-k">{q.approval ? "Freigabe" : "Frage"}</span>
        <button type="button" className="hz-ask-t" onClick={() => onSession?.(s.id)} title="Session öffnen">
          {s.title}
        </button>
      </div>
      <p className="hz-ask-s">{text}</p>
      <div className="hz-ask-f">
        <span className="hz-ask-m">
          {area?.name ?? "Ohne Bereich"}
          {" · wartet seit "}
          {hm(s.stateAt ?? s.updatedAt)}
        </span>
        <span className="rd-sp" />
        <QuickButtons q={q} s={s} />
      </div>
      <QuickReply q={q} agent={agent} className="hz-ask-r" />
    </div>
  );
}

const ASK_MAX = 3;
/** Braucht dich: what waits for Alex's decision. Nothing waiting: nothing shown. */
function BrauchtDich({ sessions, areas, agent, onSession, onAll }: { sessions: Session[]; areas: AreaLook[]; agent: string; onSession?: (id: string) => void; onAll?: () => void }) {
  const waiting = sessions.filter((s) => s.state === "waiting" && !s.archived && !s.side).sort((a, b) => (a.stateAt ?? a.updatedAt) - (b.stateAt ?? b.updatedAt));
  if (!waiting.length) return null;
  const more = waiting.length - ASK_MAX;
  return (
    <section className="hz-sec" aria-label="Braucht dich">
      <div className="hz-sh">
        <h2>Braucht dich</h2>
      </div>
      <div className="hz-list hz-asks">
        {waiting.slice(0, ASK_MAX).map((s) => (
          <Ask key={s.id} s={s} areas={areas} agent={agent} onSession={onSession} />
        ))}
        {more > 0 && (
          <button type="button" className="hz-more" onClick={onAll}>
            {more} weitere im Eingang
          </button>
        )}
      </div>
    </section>
  );
}

function MeetingCard({ b, now, fits }: { b: Brief; now: number; fits: Set<string> }) {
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
              <span className="hz-mt-say">Sagen: {i.overdue && fits.has(i.id) ? "Kommt heute." : i.say}</span>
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
  const chat = useChatFor(items[0]?.to ?? []);
  const key = items.map((z) => z.id).join();
  useEffect(() => setText(renegotiation(items, now)), [key]);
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

function Liefern({ open, now, cap, ready, onWhatsApp }: { open: Zusage[]; now: number; cap: Capacity; ready: boolean; onWhatsApp?: (chat: string, text: string) => void }) {
  const top = open.slice(0, DELIVER_MAX);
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
            {!ready ? (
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
              <Deliver key={z.id} z={z} fits={!ready || fits.has(z.id)} />
            ))}
          </div>
          {ready && group.length > 0 && <Renegotiate items={group} now={now} onWhatsApp={onWhatsApp} />}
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

const SKIP_KEY = "jeff.heute.skip";
const hm = (t: number) => deFormat(t, { hour: "2-digit", minute: "2-digit" });
const skipped = (): { day: string; ids: string[] } => {
  try {
    const v = JSON.parse(localStorage.getItem(SKIP_KEY) ?? "null");
    return v && v.day === new Date().toLocaleDateString("sv-SE") ? v : { day: new Date().toLocaleDateString("sv-SE"), ids: [] };
  } catch {
    return { day: "", ids: [] };
  }
};

/** Jetzt: one step of Alex's own that fits the free stretch he is in, one black button, Später, Sprechen. */
function Jetzt({ open, fits, now, busy, end, areas, sessions, onSession, onWhatsApp, onSpeak }: { open: Zusage[]; fits: Set<string>; now: number; busy: Span[]; end: number; areas: AreaLook[]; sessions: Session[]; onSession?: (id: string) => void; onWhatsApp?: (chat: string, text: string) => void; onSpeak?: () => void }) {
  const [skip, setSkip] = useState(skipped);
  const [busyBtn, setBusyBtn] = useState(false);
  // what fits today first (most binding first), then the rest: Jetzt never asks for what Heute liefern says won't fit
  const ordered = [...open.filter((z) => fits.has(z.id)), ...open.filter((z) => !fits.has(z.id) && !z.overdue)];
  const left = ordered.filter((z) => !skip.ids.includes(z.id));
  const list = left.length ? left : ordered;
  const z = list[0] ?? null;
  const next = list[1] ?? null;
  const until = gapEnd(now, busy, end);
  const inMeeting = busyNow(now, busy);
  const room = until - now;
  const chat = useChatFor(z?.to ?? []);
  const step = z ? stepOf(z) : null;
  const linked = z ? sessions.find((s) => z.sessions.includes(s.id) && !s.archived) : undefined;
  const later = () => {
    if (!z) return;
    const v = { day: new Date().toLocaleDateString("sv-SE"), ids: left.length > 1 ? [...skip.ids, z.id] : [] };
    try {
      localStorage.setItem(SKIP_KEY, JSON.stringify(v));
    } catch {
      /* per device only */
    }
    setSkip(v);
  };
  const delegate = async () => {
    if (!z || busyBtn) return;
    setBusyBtn(true);
    try {
      const prompt = `Zusage an ${z.to.join(", ")} aus „${z.source.title}“ (${day(z.source.at)})${z.due ? `, Frist ${day(z.due)}` : ""}: ${z.text}\n\nBitte umsetzen. Sag mir, was ich testen oder entscheiden muss.`;
      const s = await startSession({ area: z.area, title: z.text.replace(/^(Den|Die|Das|Der) /, "").slice(0, 80), titleSource: "derived", prompt });
      await setZusage(z.id, { sessions: [...z.sessions, s.id] });
      onSession?.(s.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusyBtn(false);
    }
  };
  const act = !z || !step ? null : linked ? { label: "Session öffnen", run: () => onSession?.(linked.id) } : (step.kind === "schreiben" || step.kind === "besprechen") && chat && onWhatsApp ? { label: `Chat mit ${chat.name.split(/\s+/)[0]} öffnen`, run: () => onWhatsApp(chat.id, "") } : { label: "An Jeff geben", run: delegate };
  const area = z ? areas.find((a) => a.id === z.area) : undefined;
  return (
    <section className="hz-card hz-now" aria-label="Jetzt">
      <span className="hz-lbl">Jetzt{step ? ` · ${step.kind}` : ""}</span>
      {!z || !step ? (
        <>
          <h2 className="hz-title">{open.length ? "Heute passt keine Zusage mehr" : "Nichts Verbindliches offen"}</h2>
          {open.length > 0 && <p className="hz-why">Für das Überfällige liegt rechts ein Entwurf, um einen neuen Termin zu vereinbaren.</p>}
        </>
      ) : (
        <>
          <h2 className="hz-title">{step.label}</h2>
          <p className="hz-why">
            Zusage an {firstNames(z.to)}
            {z.overdue && z.due ? `, überfällig seit ${day(z.due)}` : z.due ? `, bis ${day(z.due)}` : ""}
            {area ? ` · ${area.name}` : ""}
            {" · "}
            {inMeeting ? "nach dem laufenden Termin" : room >= step.min * 60_000 ? `${step.min} Min, passt bis ${hm(until)}` : `nur ${Math.max(0, Math.round(room / 60_000))} Min bis ${hm(until)}`}
          </p>
        </>
      )}
      <div className="hz-acts">
        {act && (
          <button type="button" className="hz-prim" onClick={act.run} disabled={busyBtn}>
            {busyBtn ? "Startet …" : act.label}
          </button>
        )}
        {z && open.length > 1 && (
          <button type="button" className="hz-btn" onClick={later}>
            Später
          </button>
        )}
        <span className="rd-sp" />
        {onSpeak && (
          <button type="button" className="hz-btn hz-voice" onClick={onSpeak} data-tip="GPT Live mit Jeff">
            <Icon name="wave" size={14} />
            Sprechen
          </button>
        )}
      </div>
      {next && z && next.id !== z.id && <span className="hz-foot">Bei „Später“ rückt nach: {stepOf(next).label}</span>}
    </section>
  );
}

/** The WhatsApp chat of the first person (of `to`) that has one. */
function useChatFor(to: string[]) {
  const [chat, setChat] = useState<WaChat | null>(null);
  const key = to.join();
  useEffect(() => {
    let live = true;
    const firsts = to.map((p) => p.split(/\s+/)[0].toLowerCase());
    if (!firsts.length) return setChat(null);
    get<WaChat[] | { chats: WaChat[] }>("/api/wa/chats").then(
      (r) => {
        const list = Array.isArray(r) ? r : r.chats;
        const hit = firsts.map((f) => list.find((c) => !c.id.endsWith("@g.us") && c.name?.toLowerCase().split(/\s+/)[0] === f)).find(Boolean) ?? null;
        if (live) setChat(hit);
      },
      () => live && setChat(null),
    );
    return () => void (live = false);
  }, [key]);
  return chat;
}

const todayKey = () => new Date().toLocaleDateString("sv-SE");
const seenToday = (k: string) => {
  try {
    return localStorage.getItem(k) === todayKey();
  } catch {
    return false;
  }
};
const markToday = (k: string) => {
  try {
    localStorage.setItem(k, todayKey());
  } catch {
    /* per device only */
  }
};

/** Reads a text aloud with the system's German voice (on the device, nothing leaves it). Again = stop. */
function useSpeak() {
  const [on, setOn] = useState(false);
  useEffect(() => () => void window.speechSynthesis?.cancel(), []);
  const speak = (text: string) => {
    const s = window.speechSynthesis;
    if (!s) return info("Vorlesen geht auf diesem Gerät nicht.");
    if (on) return s.cancel(), setOn(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "de-DE";
    u.rate = 1.05;
    u.onend = u.onerror = () => setOn(false);
    s.cancel();
    s.speak(u);
    setOn(true);
  };
  return { on, speak };
}

/** The morning: what Jeff has planned and what came in, a question only when something does not fit. */
function Morning({ lines, question, onDone, onSpeak }: { lines: string[]; question: string | null; onDone: () => void; onSpeak?: () => void }) {
  const say = useSpeak();
  const text = `Guten Morgen. ${lines.join(" ")} ${question ?? "Kein Konflikt, du musst nichts bestätigen."}`;
  return (
    <section className="hz-card hz-now" aria-label="Morgenbriefing">
      <span className="hz-lbl">Morgenbriefing · etwa 60 Sekunden</span>
      <h2 className="hz-title">Dein Tag in einer Minute</h2>
      <ul className="hz-brief">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="hz-why">{question ?? "Kein Konflikt, du musst nichts bestätigen."}</p>
      <div className="hz-acts">
        <button type="button" className="hz-prim" onClick={() => say.speak(text)}>
          {say.on ? "Anhalten" : "Anhören"}
        </button>
        <button type="button" className="hz-btn" onClick={onDone}>
          Zum Tag
        </button>
        <span className="rd-sp" />
        {onSpeak && (
          <button type="button" className="hz-btn hz-voice" onClick={onSpeak} data-tip="GPT Live mit Jeff">
            <Icon name="wave" size={14} />
            Sprechen
          </button>
        )}
      </div>
    </section>
  );
}

/** The evening dump: speak, the note goes into the vault, a Jeff session sorts it. */
function Evening({ open, onDone, onSession }: { open: Zusage[]; onDone: () => void; onSession?: (id: string) => void }) {
  const [rec, setRec] = useState<{ stop: (keep: boolean) => Promise<string>; t0: number } | null>(null);
  const [phase, setPhase] = useState<"idle" | "rec" | "save" | "done">("idle");
  const [typed, setTyped] = useState<string | null>(null);
  const [result, setResult] = useState<{ path: string; session: string | null } | null>(null);
  const finish = async (text: string) => {
    if (!text.trim()) return setPhase("idle"), info("Nichts verstanden. Nochmal?");
    setPhase("save");
    try {
      const { path } = await post<{ path: string }>("/api/heute/abend", { text });
      const list = open.map((z) => `- ${z.text} · an ${z.to.join(", ")}${z.due ? ` · Frist ${day(z.due)}${z.overdue ? " (überfällig)" : ""}` : ""} · aus „${z.source.title}“`).join("\n");
      const prompt = `Abend-Dump von Alex (${deFormat(Date.now(), { weekday: "long", day: "numeric", month: "long" })}), gesprochen:\n\n"""\n${text}\n"""\n\nDie Notiz liegt schon im Vault: ${path}\n\nOffene Zusagen (Heute):\n${list || "- keine"}\n\nBitte sortieren, nach diesen Regeln:\n1. Zusagen an andere verschiebst du nie still. Ist eine nicht zu schaffen, schreib einen Vorschlag zur Neuverhandlung als Entwurf (nicht senden).\n2. Meine eigenen Aufgaben ohne Empfänger darfst du auf morgen legen.\n3. Was laut Dump erledigt ist: frag mich einmal gesammelt, bevor es abgehakt wird.\n4. Neue Zusagen aus dem Dump: nenne sie mit Empfänger und Frist.\nKurz, ohne Rückfragen zu Kleinigkeiten.`;
      const s = await startSession({ area: "personal", title: `Abend-Dump ${day(Date.now())}`, titleSource: "user", prompt }).catch(() => null);
      setResult({ path, session: s?.id ?? null });
      setPhase("done");
    } catch (e) {
      fail(e);
      setPhase("idle");
    }
  };
  const toggle = async () => {
    if (phase === "rec" && rec) {
      setPhase("save");
      const t = await rec.stop(true).catch((e) => (fail(e), ""));
      setRec(null);
      return finish(t);
    }
    try {
      const r = await record();
      setRec({ ...r, t0: Date.now() });
      setPhase("rec");
    } catch {
      setTyped(""); // no microphone: write it instead
    }
  };
  if (phase === "done" && result)
    return (
      <section className="hz-card hz-now" aria-label="Abend-Dump">
        <span className="hz-lbl">Abend-Dump</span>
        <h2 className="hz-title">Gespeichert, Jeff sortiert</h2>
        <p className="hz-why">Tagesnotiz im Vault: {result.path.replace(/^mosesgdev\//, "")}. Zusagen verschiebt Jeff nicht, er schlägt höchstens eine Neuverhandlung vor; abgehakt wird erst nach deinem Ja.</p>
        <div className="hz-acts">
          {result.session && (
            <button type="button" className="hz-prim" onClick={() => onSession?.(result.session!)}>
              Session öffnen
            </button>
          )}
          <button type="button" className="hz-btn" onClick={onDone}>
            Fertig
          </button>
        </div>
      </section>
    );
  return (
    <section className="hz-card hz-now" aria-label="Abend-Dump">
      <span className="hz-lbl">Abend-Dump</span>
      <h2 className="hz-title">Erzähl in 60 Sekunden, was heute war</h2>
      <p className="hz-why">Was fertig ist, was hängt, was morgen dran ist. Kein Formular, Jeff sortiert danach.</p>
      {typed !== null && <textarea className="hz-draft-t" rows={4} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Kein Mikrofon: hier schreiben" aria-label="Abend-Dump schreiben" />}
      <div className="hz-acts">
        {typed !== null ? (
          <button type="button" className="hz-prim" disabled={phase === "save"} onClick={() => finish(typed)}>
            {phase === "save" ? "Speichert …" : "Speichern"}
          </button>
        ) : (
          <button type="button" className="hz-prim" disabled={phase === "save"} onClick={toggle}>
            {phase === "rec" ? "Fertig" : phase === "save" ? "Speichert …" : "Sprechen"}
          </button>
        )}
        {phase === "rec" && rec && <RecSince t0={rec.t0} />}
        <button type="button" className="hz-btn" onClick={() => (rec?.stop(false), onDone())}>
          Heute nicht
        </button>
      </div>
    </section>
  );
}

function RecSince({ t0 }: { t0: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.floor((Date.now() - t0) / 1000);
  return <span className="hz-rec">● {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

type Item = { s: number; e: number; title: string; kind: "their" | "focus"; area: string | null };

/** The day from now: what is over in one line, events and focus blocks, buffers, Alex's step now; side projects
 *  without focus time today get a free hour offered (written into Google only on "Schützen"). */
function Tagesstrahl({ now, items, end, work, areas, side, stepNow }: { now: number; items: Item[]; end: number; work: [number, number]; areas: AreaLook[]; side: string[]; stepNow: Span | null }) {
  const today = dayStart(now);
  const from = Math.max(work[0], new Date(now).getHours());
  const top = atHour(today, from);
  const hours = Math.max(1, work[1] - from);
  const hp = hours > 8 ? 30 : 38;
  const y = (t: number) => ((t - top) / 3_600_000) * hp;
  const past = items.filter((i) => i.e <= top);
  const shown = items.filter((i) => i.e > top && i.s < end);
  const focus = items.filter((i) => i.kind === "focus").map((i) => ({ s: i.s, e: i.e }));
  const buf = buffers(now, focus, end);
  const covered = new Set(items.filter((i) => i.kind === "focus" && i.area).map((i) => i.area!));
  const want = side.find((a) => !covered.has(a));
  const slot = want ? focusSlot(now, [...items, ...(stepNow ? [stepNow] : [])], end) : null;
  const wantName = areas.find((a) => a.id === want)?.name ?? "";
  const [saving, setSaving] = useState(false);
  const protect = () => {
    if (!slot || !want || saving) return;
    setSaving(true);
    addBlock({ title: `${wantName} – Fokusblock`, area: want, kind: null, ref: null, s: slot.s, e: slot.e, remind: true })
      .then(() => info(`Fokuszeit für ${wantName} ${hm(slot.s)}–${hm(slot.e)} steht im Kalender.`), fail)
      .finally(() => setSaving(false));
  };
  const color = (a: string | null) => areas.find((x) => x.id === a)?.color ?? "var(--ink3)";
  return (
    <section className="hz-sec" aria-label="Tagesstrahl">
      <div className="hz-sh">
        <h2>Tagesstrahl</h2>
        <span>Nebenprojekte zuerst geschützt</span>
      </div>
      <p className="hz-past">{past.length ? `${String(work[0]).padStart(2, "0")}:00–${String(from).padStart(2, "0")}:00 · ${past.map((p) => p.title).join(", ")} vorbei` : `Seit ${String(work[0]).padStart(2, "0")}:00 nichts verpasst`}</p>
      <div className="hz-tl" style={{ height: hours * hp }}>
        <div className="hz-gut" aria-hidden>
          {Array.from({ length: hours + 1 }, (_, i) => (
            <span key={i} style={{ top: i * hp }}>
              {String(from + i).padStart(2, "0")}:00
            </span>
          ))}
        </div>
        <div className="hz-col">
          {Array.from({ length: hours + 1 }, (_, i) => (
            <i key={i} className="hz-hl" style={{ top: i * hp }} />
          ))}
          {buf.map((b) => (
            <span key={b.s} className="hz-buf" style={{ top: y(b.s) + 1, height: Math.max(6, y(b.e) - y(b.s) - 2) }}>
              <span>Puffer</span>
            </span>
          ))}
          {shown.map((i) => {
            const h = Math.max(20, y(Math.min(i.e, end)) - y(Math.max(i.s, top)) - 2);
            return (
              <div key={`${i.s}${i.title}`} className={cx("hz-ev", i.kind === "focus" ? "focus" : "their", h < 44 && "short", i.e < now && "past")} style={{ top: y(Math.max(i.s, top)), height: h, ["--c" as string]: color(i.area) }} title={`${i.title} · ${hm(i.s)}–${hm(i.e)}`}>
                <span className="hz-ev-t">{i.title}</span>
                <span className="hz-ev-m">
                  {hm(i.s)}–{hm(i.e)}
                  {i.kind === "focus" && i.area && side.includes(i.area) ? " · geschützt" : ""}
                </span>
              </div>
            );
          })}
          {stepNow && (
            <div className="hz-ev step short" style={{ top: y(stepNow.s), height: Math.max(20, y(stepNow.e) - y(stepNow.s) - 1) }}>
              <span className="hz-ev-t">Jetzt</span>
              <span className="hz-ev-m">{Math.round((stepNow.e - stepNow.s) / 60_000)} Min</span>
            </div>
          )}
          {now >= top && now < end && <div className="hz-nowline" style={{ top: y(now) }} />}
        </div>
      </div>
      {slot && want && (
        <div className="hz-offer">
          <span>
            Noch keine Fokuszeit für <b>{wantName}</b> heute. {hm(slot.s)}–{hm(slot.e)} ist frei.
          </span>
          <button type="button" className="hz-btn" onClick={protect} disabled={saving}>
            {saving ? "Schützt …" : "Schützen"}
          </button>
        </div>
      )}
    </section>
  );
}

export function HeutePage({ areas = [], agent = "Jeff", onWhatsApp, onSession, onSpeak, onEingang }: { areas?: AreaLook[]; agent?: string; onWhatsApp?: (chat: string, text: string) => void; onSession?: (id: string) => void; onSpeak?: () => void; onEingang?: () => void }) {
  const v = useZusagen();
  const [all, setAll] = useState(false);
  const now = v?.now ?? Date.now();
  const today = dayStart(now);
  const { events } = useCalendarRange(today, addDays(today, 1));
  const plan = usePlan();
  const { sessions } = useSessions();
  const work = plan?.work ?? [8, 19];
  const end = atHour(today, work[1]);
  const open = v?.list.filter((z) => z.status === "offen") ?? [];
  const late = open.filter((z) => z.overdue).length;
  const doneToday = v?.list.filter((z) => z.status === "erledigt" && z.updatedAt >= today && z.log.at(-1)?.by !== "import") ?? [];
  const rest = open.slice(DELIVER_MAX);
  const shown = all ? rest : rest.slice(0, MAX);
  // side projects: the Bereiche with "Fokuszeit täglich schützen" in their settings
  const side = areas.filter((a) => a.focus).map((a) => a.id);
  const items: Item[] = (events ?? [])
    .filter((e) => !e.allDay)
    .map((e) => {
      const sp = span(e);
      const focus = !!e.jeff || /fokus/i.test(e.title);
      const named = areas.find((a) => e.title.toLowerCase().startsWith(a.name.toLowerCase()));
      return { s: sp.s, e: sp.e, title: e.title, kind: focus ? ("focus" as const) : ("their" as const), area: e.jeff?.area ?? (focus ? (named?.id ?? e.area) : e.area) };
    })
    .sort((a, b) => a.s - b.s);
  const busy = items.map((i) => ({ s: i.s, e: i.e }));
  const top = open.slice(0, DELIVER_MAX);
  const cap = useMemo(() => capacity(now, today, work, busy, top.map((z) => ({ id: z.id, effort: z.effort }))), [events, work[0], work[1], now, top.map((z) => `${z.id}:${z.effort}`).join()]);
  // the rituals (per device and day): the morning briefing until 11, the evening dump from 90 min before the end
  const [ritualDone, setRitualDone] = useState(0);
  const morning = new Date(now).getHours() < 11 && !seenToday("jeff.heute.morgen");
  const evening = now >= end - 90 * 60_000 && now < end + 4 * 3_600_000 && !seenToday("jeff.heute.abend");
  void ritualDone;
  const overnight = sessions.filter((s) => !s.archived && !s.side && (s.state === "replied" || s.state === "done") && (s.stateAt ?? 0) > today - 6 * 3_600_000 && (s.stateAt ?? 0) < now).length;
  const waitingN = sessions.filter((s) => s.state === "waiting" && !s.archived && !s.side).length;
  const focusToday = items.filter((i) => i.kind === "focus" && i.e > now).map((i) => `${i.title.replace(/ – Fokusblock$/, "")} ${deFormat(i.s, { hour: "2-digit", minute: "2-digit" })}`);
  const lateNoFit = top.filter((z) => z.overdue && !cap.fits.includes(z.id));
  const briefLines = [
    focusToday.length ? `Fokuszeit: ${focusToday.join(", ")}.` : side.length ? "Noch keine Fokuszeit für die Nebenprojekte, unten liegt ein Vorschlag." : "",
    top.length ? `${capacityLine(cap, top.length).free} nach Puffer, ${cap.fits.length === top.length ? `alle ${top.length} Zusagen für heute passen` : `${cap.fits.length} von ${top.length} Zusagen für heute passen`}.` : "Heute ist keine Zusage fällig.",
    `${overnight} ${overnight === 1 ? "Session ist" : "Sessions sind"} seit gestern Abend fertig, ${waitingN ? `${waitingN} ${waitingN === 1 ? "wartet" : "warten"} auf dich` : "keine wartet auf dich"}.`,
  ].filter(Boolean);
  const question = lateNoFit.length ? `Eine Frage: ${lateNoFit.length === 1 ? "eine überfällige Zusage passt" : `${lateNoFit.length} überfällige Zusagen passen`} heute nicht. Neu vereinbaren? Der Entwurf liegt rechts.` : null;
  const stepStart = Math.ceil(now / 300_000) * 300_000;
  const stepNow = open.length && !busyNow(now, busy) && gapEnd(now, busy, end) - stepStart >= STEP_MIN * 60_000 ? { s: stepStart, e: stepStart + STEP_MIN * 60_000 } : null;
  return (
    <section className="hz" aria-label="Heute">
      <header className="rd-phead hz-h">
        <h1 className="rd-h1">Heute</h1>
        <span className="rd-phead-sub rd-tr">{deFormat(now, { weekday: "long", day: "numeric", month: "long" })}</span>
      </header>
      <div className="hz-body">
        <div className="hz-left">
          {v?.brief ? (
            <MeetingCard b={v.brief} now={now} fits={new Set(cap.fits)} />
          ) : v && morning && events !== null ? (
            <Morning lines={briefLines} question={question} onSpeak={onSpeak} onDone={() => (markToday("jeff.heute.morgen"), setRitualDone((x) => x + 1))} />
          ) : v && evening ? (
            <Evening open={open} onSession={onSession} onDone={() => (markToday("jeff.heute.abend"), setRitualDone((x) => x + 1))} />
          ) : v ? <Jetzt open={open} fits={new Set(cap.fits)} now={now} busy={busy} end={end} areas={areas} sessions={sessions} onSession={onSession} onWhatsApp={onWhatsApp} onSpeak={onSpeak} /> : null}
          {events !== null && <Tagesstrahl now={now} items={items} end={end} work={work} areas={areas} side={side} stepNow={v?.brief ? null : stepNow} />}
        </div>
        <div className="hz-right">
          <BrauchtDich sessions={sessions} areas={areas} agent={agent} onSession={onSession} onAll={onEingang} />
          {v ? <Liefern open={open} now={now} cap={cap} ready={events !== null} onWhatsApp={onWhatsApp} /> : <p className="hz-empty">Lädt …</p>}
          <section className="hz-sec" aria-label="Weitere Zusagen">
            <div className="hz-sh">
              <h2>Weitere Zusagen</h2>
              {v && open.length > 0 && (
                <span>
                  {rest.length ? `${rest.length}` : "keine"} · insgesamt {open.length} offen{late ? `, ${late} überfällig` : ""}
                </span>
              )}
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
      </div>
    </section>
  );
}
