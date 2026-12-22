// A meeting, opened in its Bereich where a session would open (Alex, 8 Dec): the narrow list stays on the left
// (the meeting under its project), the middle reads like legacy-app's Reading/SummaryPane, the composer below starts
// a session with the meeting as context, and the right column holds the recording, the project, what came out
// of it and the series. A coming meeting shows its prep instead of a summary. A conversation with Jeff (a session
// Alex mostly spoke, or saved as one) reads the same way; its column links back to the session, the sessions
// started from it, and lets Alex put it in another Bereich.
// Colour exactly as in legacy-app: only what waits for Alex. Blue = his own open promises (dot, name, ring), orange =
// a deadline "bis …", green = the ticked-off check. Everything else is neutral, with grey icons in the heads.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { meetingContext, dayLabel, generic, hm, isTalk, kindLabel, minutes, setMeetingProject, setPromiseDone, shortDay, startMs, summarize, titleOf, useMeeting, useMeetings, type MeetingDetail, type MeetingLine, type MeetingRow } from "../../lib/meetings.ts";
import { pickable, useProjects, type Project } from "../../lib/projects.ts";
import { setConversation, startSession, type Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import { info } from "../eingang/store.ts";
import { useSplit } from "../Split.tsx";
import { Button, Composer, Dot, Icon, IconButton, Spinner, StatusLabel, Swatch, cx, type IconName } from "../ui.tsx";
import { activeOf, since } from "./Bereich.tsx";
import { Md } from "../../lib/md.tsx";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const secs = (ts: string) => ts.split(":").reduce((a, p) => a * 60 + Number(p), 0);
type Me = (who: string) => boolean;
/** Alex's names come from the server (config user.name and meetings.me), never from here. */
const meOf = (d: MeetingDetail | undefined): Me => {
  const names = new Set((d?.me ?? []).map((n) => n.toLowerCase()));
  return (w) => names.has(w.trim().toLowerCase()) || /^(ich|du)$/i.test(w.trim());
};
const BY: Record<string, string> = { manuell: "von dir gesetzt", titel: "aus dem Titel", einladung: "aus der Einladung", teilnehmer: "über die Teilnehmer", bereich: "", inhalt: "aus dem Inhalt" };
/** A session's title from a few words. */
const titleFrom = (t: string) => t.replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" ");

export function MeetingView({ id, area, areas, sessions, agent, onClose, onSession, onMeeting, onProject, onArea }: { id: string; area: AreaLook; areas?: AreaLook[]; sessions: Session[]; agent: string; onClose: () => void; onSession: (id: string) => void; onMeeting: (id: string) => void; onProject: (p: string | null) => void; onArea?: (area: string) => void }) {
  const { data, error, set } = useMeeting(id);
  const me = meOf(data);
  const list = useMeetings(area.id)?.list ?? [];
  const projects = useProjects(area.id)?.projects ?? [];
  const split = useSplit();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [trOpen, setTrOpen] = useState(false);
  const [jump, setJump] = useState<{ ts: string; n: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Braces: Chrome's scrollTo now returns a Promise, which React would take for a clean-up and crash on.
  useEffect(() => {
    setTrOpen(false), setJump(null), setErr(null), setBusy(false), void scroller.current?.scrollTo({ top: 0 });
  }, [id]);
  const m = data?.meeting;
  const project = m?.project ? projects.find((p) => p.id === m.project) : undefined;
  const talk = !!m && isTalk(m);
  // A conversation: the sessions started from it (parent), with their state as this window knows it now, and
  // those started from the meeting view (meeting) as for every meeting.
  const live = (x: { id: string }) => sessions.find((s) => s.id === x.id);
  const kids = (data?.talk?.children ?? []).map((c) => live(c) ?? ({ ...c, native: "", createdAt: 0, updatedAt: 0 } as Session)).filter((s) => !s.archived);
  const born = [...kids, ...sessions.filter((s) => s.meeting === id && !s.archived && !kids.some((k) => k.id === s.id)).sort((a, b) => b.createdAt - a.createdAt)];
  const own = data?.talk ? (live(data.talk.session) ?? data.talk.session) : null;
  const series = m?.series ? list.filter((x) => x.series === m.series).sort((a, b) => startMs(b.start) - startMs(a.start)) : [];

  const toTs = (ts: string) => (setTrOpen(true), setJump((j) => ({ ts, n: (j?.n ?? 0) + 1 })));
  const run = () => {
    if (!data || !m) return;
    setBusy(true);
    setErr(null);
    summarize(m.id)
      .then((summary) => set({ ...data, summary, done: [], meeting: { ...m, summary: { ...m.summary, ready: true } } }))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  const tick = (meeting: string, i: number, done: boolean) => {
    if (data && meeting === id) set({ ...data, done: done ? [...data.done, i] : data.done.filter((x) => x !== i) });
    if (data?.prep && meeting !== id) set({ ...data, prep: { ...data.prep, open: data.prep.open.filter((z) => z.index !== i || !done) } });
    setPromiseDone(meeting, i, done).catch((e: Error) => info(`Hat nicht geklappt: ${e.message}`));
  };
  // A session in the same project, with the meeting as context: from the composer, or from one promise.
  const begin = async (prompt: string, title: string) => {
    if (!data || !m) return;
    const r = await startSession({ area: area.id, project: m.project, meeting: m.id, title: titleFrom(title), titleSource: "derived", prompt: `${prompt}\n\n[Meeting als Kontext]\n${meetingContext(data, project?.name)}` });
    onSession(r.id);
  };
  const send = (t: string) => {
    setText("");
    begin(t, t).catch((e: Error) => (setText(t), info(e.message)));
  };
  const fromPromise = (z: { wer: string; text: string; bis: string | null }) =>
    begin(`Kümmere dich um diese Zusage aus dem Meeting „${m?.title}“ (${m ? shortDay(m.start) : ""}): ${z.wer ? `${z.wer}: ` : ""}${z.text}${z.bis ? ` (bis ${z.bis})` : ""}. Sag mir zuerst kurz, wie du vorgehst.`, z.text).catch((e: Error) => info(e.message));

  const canSummarize = !!m && !m.empty && !m.upcoming && data?.summary?.origin !== "vault";
  const back = (
    <button type="button" className="rd-back" onClick={onClose} aria-label={`Zurück zu ${area.name}`} data-tip={`Zurück zu ${area.name} (⌘[)`}>
      <Icon name="left" size={14} />
      {area.logo ? <Swatch color={area.color} logo={area.logo} logoFull={area.logoFull} size={16} /> : <span className="rd-swq" style={{ background: area.color, width: 10, height: 10 }} />}
      <span className="rd-tr">{area.name}</span>
    </button>
  );
  return (
    <div className="rd-ses-row">
      <div className="rd-ses-col">
        <div className="rd-ses-b">
          <div className="rd-ses-c">
            <div className="rd-ses-h">
              <div className="rd-ses-hi">
                {split?.folded && <IconButton icon="rail" className="rd-list-btn" label="Liste zeigen" onClick={split.unfold} />}
                {back}
                <span className="rd-i4">/</span>
                <Icon name={talk ? "talk" : "cal"} size={14} />
                <span className="rd-tr" style={{ fontSize: 14, fontWeight: 500 }}>
                  {m ? titleOf(m) : "Meeting"}
                </span>
                <span className="rd-sp" />
                {canSummarize && (
                  <Button variant="quiet" icon={busy ? undefined : "spark"} onClick={run} disabled={busy}>
                    {busy ? (
                      <>
                        <Spinner /> Fasst zusammen
                      </>
                    ) : data?.summary ? (
                      "Neu zusammenfassen"
                    ) : (
                      "Zusammenfassen"
                    )}
                  </Button>
                )}
              </div>
            </div>
            <div className="rd-scr" ref={scroller}>
              <div className="rd-mt">
                {!data && !error && <p className="rd-i3">Lädt</p>}
                {!data && error && <p className="rd-ses-err">Meeting nicht lesbar: {error}</p>}
                {data && m && (
                  <>
                    <h2 className="rd-mt-title">{titleOf(m)}</h2>
                    <Meta m={m} />
                    <div className="rd-mt-tags">
                      <span className="rd-mt-tag">{m.upcoming ? "Kommt" : kindLabel(m.category)}</span>
                      {project && <span className="rd-mt-tag">{project.name}</span>}
                    </div>
                    {err && <p className="rd-ses-err">Zusammenfassung fehlgeschlagen: {err}</p>}
                    {m.upcoming ? <Prep d={data} sessions={sessions} projectName={project?.name} onMeeting={onMeeting} me={me} onSession={onSession} onTick={tick} /> : <Summary d={data} agent={agent} me={me} talk={talk} onTs={toTs} onTick={(i, v) => tick(m.id, i, v)} onStart={fromPromise} />}
                    {!m.empty && !m.upcoming && <Transcript lines={data.transcript} open={trOpen} setOpen={setTrOpen} jump={jump} me={me} unit={talk ? ["Nachricht", "Nachrichten"] : undefined} md={talk} />}
                  </>
                )}
              </div>
            </div>
            <Composer placeholder={m?.upcoming ? `Mit ${agent} das Meeting vorbereiten` : `Schreib ${agent} zu diesem ${talk ? "Gespräch" : "Meeting"}`} value={text} onChange={setText} lift multiline onSend={send} className="rd-scomp" disabled={!data} />
          </div>
          {m && (
            <aside className="rd-side" aria-label={talk ? "Gespräch" : "Meeting"}>
              {talk && own && data?.talk ? (
                <>
                  <section className="rd-sc">
                    <div className="rd-sc-h static">
                      <Icon name="talk" size={13} />
                      <span className="rd-sp">Session</span>
                    </div>
                    <button type="button" className="rd-sc-row" onClick={() => onSession(own.id)} data-tip="Session öffnen">
                      <span className="rd-tr rd-sp">{own.title}</span>
                      <StatusLabel state={own.state} compact />
                    </button>
                    <p className="rd-sc-e">
                      {plural(m.lines, "Nachricht", "Nachrichten")} · {data.talk.saved ? "von dir gespeichert" : "überwiegend gesprochen"}
                    </p>
                    <button type="button" className="rd-sc-more" onClick={() => void setConversation(own.id, false).then(() => (info("Nicht mehr unter Meetings."), onClose()), (e: Error) => info(`Hat nicht geklappt: ${e.message}`))}>
                      Kein Gespräch
                    </button>
                  </section>
                  <AreaCard m={m} areas={areas ?? [area]} onArea={onArea} />
                </>
              ) : (
              <section className="rd-sc">
                <div className="rd-sc-h static">
                  <Icon name={m.empty ? "micOff" : "wave"} size={13} />
                  <span className="rd-sp">Aufnahme</span>
                </div>
                <p className="rd-sc-e" style={{ color: "var(--ink2)" }}>
                  {m.upcoming ? "Noch nicht aufgenommen" : m.empty ? "Keine Aufnahme" : `Recall · ${plural(m.lines, "Zeile", "Zeilen")}`}
                </p>
                {m.link && (
                  <a className="rd-sc-more" href={m.link} target="_blank" rel="noreferrer">
                    Beitreten ↗
                  </a>
                )}
              </section>
              )}
              <ProjectCard m={m} projects={projects} area={area.id} onProject={onProject} />
              <section className="rd-sc">
                <div className="rd-sc-h static">
                  <Icon name="branch" size={13} />
                  <span className="rd-sp">{talk ? "Daraus gestartet" : "Daraus entstanden"}</span>
                  {born.length > 0 && <span className="rd-mono">{born.length}</span>}
                </div>
                {born.map((s) => (
                  <button key={s.id} type="button" className="rd-sc-row" onClick={() => onSession(s.id)}>
                    <span className="rd-tr rd-sp">{s.title}</span>
                    <StatusLabel state={s.state} compact />
                  </button>
                ))}
                {!born.length && <p className="rd-sc-e">{talk ? `${agent} hat aus diesem Gespräch keine Session gestartet.` : "Noch keine Session. Schreib unten oder starte eine aus einer Zusage."}</p>}
              </section>
              {series.length > 1 && (
                <section className="rd-sc">
                  <div className="rd-sc-h static">
                    <Icon name="reload" size={13} />
                    <span className="rd-sp">Serie</span>
                    <span className="rd-mono">{series.length}</span>
                  </div>
                  {series.slice(0, 10).map((o) => (
                    <button key={o.id} type="button" className={cx("rd-sc-row", o.id === m.id && "on")} aria-current={o.id === m.id || undefined} onClick={() => o.id !== m.id && onMeeting(o.id)}>
                      <span className="rd-mono rd-sc-t" style={{ minWidth: 64 }}>
                        {shortDay(o.start)}
                      </span>
                      <span className="rd-tr rd-sp rd-i3">{o.upcoming ? "kommt" : o.empty ? "Keine Aufnahme" : plural(o.lines, "Zeile", "Zeilen")}</span>
                      {o.summary.mineOpen > 0 && <Dot kind="b" />}
                    </button>
                  ))}
                </section>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

function Meta({ m }: { m: MeetingRow }) {
  const mins = minutes(m);
  const time = hm(m.start) ? ` · ${hm(m.start)}${m.end && hm(m.end) ? `–${hm(m.end)}` : ""}` : "";
  return (
    <p className="rd-mt-meta">
      <span className="rd-mono">
        {dayLabel(m.start)}
        {time}
        {mins > 0 ? ` · ${mins} Min` : ""}
      </span>
      {generic(m) && m.people.length > 0 && <span> · {m.title}</span>}
      {m.people.length > 0 && <span className="rd-i3"> · {[...m.people, ...(m.mine ? ["Du"] : [])].join(", ")}</span>}
    </p>
  );
}

function Head({ icon, label, count, aside }: { icon: IconName; label: string; count?: number; aside?: ReactNode }) {
  return (
    <div className="rd-mt-sh">
      <span className="rd-mt-shi">
        <Icon name={icon} size={13} />
      </span>
      <h3>{label}</h3>
      {count != null && count > 1 && <span className="rd-mt-shn">{count}</span>}
      <span className="rd-sp" />
      {aside}
    </div>
  );
}

/** A time stamp: jumps into the transcript. Neutral (not Alex's). */
function Ts({ ts, onTs }: { ts: string | null; onTs: (ts: string) => void }) {
  return ts ? (
    <button type="button" className="rd-mt-ts" onClick={() => onTs(ts)} data-tip="Im Transkript zeigen" aria-label={`${ts}, im Transkript zeigen`}>
      {ts}
    </button>
  ) : null;
}

/** One promise: the ring (blue when it is Alex's), who, what, the deadline (orange), the time stamp; ticked = green. */
function PromiseRow({ z, me, done, onTick, onTs, onStart }: { z: { wer: string; text: string; bis: string | null; ts?: string | null }; me: Me; done: boolean; onTick: (v: boolean) => void; onTs?: (ts: string) => void; onStart?: () => void }) {
  const parts = z.wer.split(/,\s*/).filter(Boolean);
  const mine = parts.some(me);
  const who = parts.map((w) => (me(w) ? "Du" : w)).join(", ");
  return (
    <div className={cx("rd-mt-pr", done && "ok", mine && "mine")}>
      <button type="button" role="checkbox" aria-checked={done} aria-label={z.text} className="rd-mt-check" onClick={() => onTick(!done)} data-tip={done ? "Wieder offen" : "Erledigt"}>
        {done && <Icon name="check" size={11} stroke={2.4} />}
      </button>
      <div className="rd-mt-prb">
        {who && <span className="rd-mt-who">{who}</span>}
        <span className="rd-mt-prt">{z.text}</span>
        {(z.bis || z.ts) && (
          <span className="rd-mt-prm">
            {z.bis && (
              <span className="rd-mt-due">
                <Icon name="clock" size={11} />
                bis {z.bis}
              </span>
            )}
            {onTs && <Ts ts={z.ts ?? null} onTs={onTs} />}
          </span>
        )}
      </div>
      {onStart && !done && (
        <span className="rd-mt-pract">
          <Button size="sm" variant="quiet" icon="play" onClick={onStart}>
            Session starten
          </Button>
        </span>
      )}
    </div>
  );
}

function Summary({ d, agent, me, talk, onTs, onTick, onStart }: { d: MeetingDetail; agent: string; me: Me; talk?: boolean; onTs: (ts: string) => void; onTick: (i: number, v: boolean) => void; onStart: (z: { wer: string; text: string; bis: string | null }) => void }) {
  const m = d.meeting;
  const s = d.summary;
  if (m.empty) return <p className="rd-i3 rd-mt-note">Keine Aufnahme, nichts zusammenzufassen.</p>;
  if (!s)
    return (
      <p className="rd-i3 rd-mt-note">
        {talk ? `Noch keine Zusammenfassung. ${agent} schreibt sie von selbst, sobald das Gespräch ruht; „Zusammenfassen“ oben macht es sofort.` : `Noch keine Zusammenfassung. „Zusammenfassen“ oben lässt ${agent} sie schreiben (etwa eine halbe Minute).`}
      </p>
    );
  const done = new Set(d.done);
  const left = s.zusagen.filter((_, i) => !done.has(i)).length;
  return (
    <div className="rd-mt-sum">
      <p className="rd-mt-attr">
        <Icon name={s.origin === "vault" ? "doc" : "spark"} size={13} />
        {s.origin === "vault" ? "Aus der Notiz" : `Von ${agent} zusammengefasst`}
        {s.generatedAt && s.origin !== "vault" ? ` · ${shortDay(s.generatedAt)}` : ""}
        {d.talk?.stale ? " · seitdem weitergeredet" : ""}
      </p>
      {s.kernpunkte.length > 0 && (
        <section>
          <Head icon="bulb" label="Kernpunkte" />
          <ul className="rd-mt-points">
            {s.kernpunkte.map((k, i) => (
              <li key={i}>{k}</li>
            ))}
          </ul>
        </section>
      )}
      {s.entscheidungen.length > 0 && (
        <section>
          <Head icon="checks" label="Entscheidungen" count={s.entscheidungen.length} />
          <ul className="rd-mt-list">
            {s.entscheidungen.map((k, i) => (
              <li key={i}>
                <Icon name="check" size={13} />
                <span>{k}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.zusagen.length > 0 && (
        <section>
          <Head icon="tasks" label={talk ? "Offene Punkte" : "Zusagen"} aside={left > 0 ? <span className="rd-mt-shn">{left} offen</span> : <span className="rd-mt-shn">alle erledigt</span>} />
          <div className="rd-mt-prs">
            {s.zusagen.map((z, i) => (
              <PromiseRow key={i} z={z} me={me} done={done.has(i)} onTick={(v) => onTick(i, v)} onTs={onTs} onStart={() => onStart(z)} />
            ))}
          </div>
        </section>
      )}
      {s.fragen.length > 0 && (
        <section>
          <Head icon="help" label="Offene Fragen" count={s.fragen.length} />
          <ul className="rd-mt-list">
            {s.fragen.map((q, i) => (
              <li key={i}>
                <Icon name="help" size={13} />
                <span>{q.text}</span>
                <Ts ts={q.ts} onTs={onTs} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.momente.length > 0 && (
        <section>
          <Head icon="wave" label="Momente" count={s.momente.length} />
          <div className="rd-mt-moments">
            {s.momente.map((x, i) => (
              <button key={i} type="button" onClick={() => onTs(x.ts)}>
                <span className="rd-mt-ts">{x.ts}</span>
                <span className="rd-sp">{x.text}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** A coming meeting: the open promises of the last one (of its series, else its project) and what the sessions of
 *  the project did since then. */
function Prep({ d, sessions, projectName, me, onMeeting, onSession, onTick }: { d: MeetingDetail; sessions: Session[]; projectName?: string; me: Me; onMeeting: (id: string) => void; onSession: (id: string) => void; onTick: (meeting: string, i: number, v: boolean) => void }) {
  const m = d.meeting;
  const last = d.prep?.last ?? null;
  const from = last ? startMs(last.start) : Date.now() - 7 * 864e5;
  const since_ = m.project ? sessions.filter((s) => s.area === m.area && s.project === m.project && !s.archived && activeOf(s) > from).sort((a, b) => activeOf(b) - activeOf(a)) : [];
  const desc = (d.desc ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return (
    <div className="rd-mt-sum">
      <p className="rd-mt-attr">
        <Icon name="clock" size={13} />
        Vorbereitung
      </p>
      <section>
        <Head icon="cal" label="Letzter Termin" />
        {last ? (
          <button type="button" className="rd-run rd-mrow" onClick={() => onMeeting(last.id)}>
            <Icon name="cal" size={13} />
            <span className="rd-tr rd-sp">{titleOf(last)}</span>
            <span className="rd-ntime rd-mrow-t">{shortDay(last.start)}</span>
          </button>
        ) : (
          <p className="rd-i3 rd-mt-note">Kein früherer Termin {m.project ? "dieser Serie oder dieses Projekts" : "dieser Serie"}.</p>
        )}
      </section>
      {last && (
        <section>
          <Head icon="tasks" label="Offene Zusagen von damals" aside={<span className="rd-mt-shn">{d.prep!.open.length || "keine"}</span>} />
          {d.prep!.open.length ? (
            <div className="rd-mt-prs">
              {d.prep!.open.map((z) => (
                <PromiseRow key={z.index} z={z} me={me} done={false} onTick={(v) => onTick(last.id, z.index, v)} />
              ))}
            </div>
          ) : (
            <p className="rd-i3 rd-mt-note">{last.summary.ready ? "Alles erledigt." : "Der letzte Termin ist noch nicht zusammengefasst."}</p>
          )}
        </section>
      )}
      <section>
        <Head icon="talk" label={`Seitdem in ${projectName ?? "diesem Projekt"}`} count={since_.length} />
        {since_.length ? (
          <div className="rd-col">
            {since_.slice(0, 8).map((s) => (
              <button key={s.id} type="button" className="rd-run" style={{ height: 36 }} onClick={() => onSession(s.id)}>
                <span className="rd-tr rd-sp">{s.title}</span>
                <StatusLabel state={s.state} compact />
                <span className="rd-ntime">{since(activeOf(s))}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="rd-i3 rd-mt-note">{m.project ? "Keine Session seitdem." : "Ohne Projekt gibt es keine Sessions dazu."}</p>
        )}
      </section>
      {desc && (
        <section>
          <Head icon="doc" label="Einladung" />
          <p className="rd-mt-desc">{desc.slice(0, 600)}</p>
        </section>
      )}
    </div>
  );
}

/** The transcript, folded; searchable; a time stamp elsewhere opens it at that line. */
function Transcript({ lines, open, setOpen, jump, me, unit = ["Zeile", "Zeilen"], md }: { lines: MeetingLine[]; open: boolean; setOpen: (v: boolean) => void; jump: { ts: string; n: number } | null; me: Me; unit?: [string, string]; md?: boolean }) {
  const [q, setQ] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !jump) return;
    const all = [...(root.current?.querySelectorAll<HTMLElement>("[data-ts]") ?? [])];
    const el = all.find((e) => e.dataset.ts === jump.ts) ?? all.find((e) => secs(e.dataset.ts ?? "0") >= secs(jump.ts));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("hl");
    const t = setTimeout(() => el.classList.remove("hl"), 1600);
    return () => clearTimeout(t);
  }, [open, jump]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? lines.filter((l) => `${l.who} ${l.text}`.toLowerCase().includes(needle)) : lines;
  const timed = lines.some((l) => l.ts);
  return (
    <section className="rd-mt-tr">
      <button type="button" className="rd-mt-trh" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="rd-mt-shi">
          <Icon name="doc" size={13} />
        </span>
        <h3>Transkript</h3>
        <span className="rd-mt-shn">{plural(lines.length, unit[0], unit[1])}</span>
        <span className="rd-sp" />
        <Icon name={open ? "down" : "right"} size={13} />
      </button>
      {open && (
        <div ref={root} role="region" aria-label="Transkript" className="rd-mt-trb">
          <label className="rd-mt-find">
            <Icon name="search" size={13} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Im Transkript suchen" aria-label="Im Transkript suchen" />
          </label>
          {shown.length ? (
            shown.map((l, i) => {
              const cont = !needle && i > 0 && shown[i - 1].who === l.who;
              return (
                <div key={`${l.ts}-${i}`} data-ts={l.ts || undefined} className={cx("rd-mt-line", timed && "timed", cont && "run")}>
                  {timed && <span className="rd-mt-lts">{l.ts}</span>}
                  <div>
                    {!cont && l.who && <div className="rd-mt-lwho">{me(l.who) ? "Du" : l.who}</div>}
                    {md ? (
                      <div className="rd-mt-md">
                        <Md text={l.text} />
                      </div>
                    ) : (
                      <p>{l.text}</p>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="rd-i3 rd-mt-note">Keine Treffer im Transkript.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** A conversation's Bereich and how Jeff found it (what it is about; several Bereiche: Persönlich). "Ändern" moves
 *  it (kept, like a meeting's project). */
function AreaCard({ m, areas, onArea }: { m: MeetingRow; areas: AreaLook[]; onArea?: (area: string) => void }) {
  const [open, setOpen] = useState(false);
  const cur = areas.find((a) => a.id === m.area);
  const pick = (a: AreaLook) => {
    setOpen(false);
    if (a.id === m.area) return;
    setMeetingProject(m.id, a.id, null)
      .then(() => (info(`Gespräch in ${a.name}.`), onArea?.(a.id)))
      .catch((e: Error) => info(`Hat nicht geklappt: ${e.message}`));
  };
  return (
    <section className={cx("rd-sc", open && "open")}>
      <div className="rd-sc-h static">
        <Icon name="grid" size={13} />
        <span className="rd-sp">Bereich</span>
      </div>
      <p className="rd-sc-e" style={{ color: "var(--ink2)" }}>
        {cur?.name ?? "Ohne Bereich"}
      </p>
      {m.by && BY[m.by] && <p className="rd-sc-e">{BY[m.by]}</p>}
      {areas.length > 1 && (
        <button type="button" className="rd-sc-more" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Abbrechen" : "Ändern"}
        </button>
      )}
      {open && (
        <div className="rd-col">
          {areas.map((a) => (
            <button key={a.id} type="button" className={cx("rd-sc-row", a.id === m.area && "on")} onClick={() => pick(a)} aria-current={a.id === m.area || undefined}>
              <span className="rd-mt-swq">{a.id === m.area ? <Icon name="check" size={13} /> : <span className="rd-swq" style={{ background: a.color, width: 10, height: 10 }} />}</span>
              <span className="rd-tr rd-sp">{a.name}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The meeting's project and how Jeff found it; "Ändern" lists the Bereich's open projects (Alex's choice is kept;
 *  a closed one shows only when the meeting is already in it). */
function ProjectCard({ m, projects, area, onProject }: { m: MeetingRow; projects: Project[]; area: string; onProject: (p: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const cur = projects.find((p) => p.id === m.project);
  const pick = (p: string | null) => {
    setOpen(false);
    setMeetingProject(m.id, area, p)
      .then(() => info(p ? `Meeting in ${projects.find((x) => x.id === p)?.name}.` : "Meeting ohne Projekt."))
      .catch((e: Error) => info(`Hat nicht geklappt: ${e.message}`));
  };
  return (
    <section className={cx("rd-sc", open && "open")}>
      <div className="rd-sc-h static">
        <Icon name="folder" size={13} />
        <span className="rd-sp">Projekt</span>
      </div>
      {cur ? (
        <button type="button" className="rd-sc-row" onClick={() => onProject(cur.id)} data-tip={`Nur ${cur.name} zeigen`}>
          <span className="rd-tr rd-sp">{cur.name}</span>
        </button>
      ) : (
        <p className="rd-sc-e" style={{ color: "var(--ink2)" }}>
          Ohne Projekt
        </p>
      )}
      {m.by && BY[m.by] && !isTalk(m) && <p className="rd-sc-e">{BY[m.by]}</p>}
      {projects.length > 0 && (
        <button type="button" className="rd-sc-more" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Abbrechen" : "Ändern"}
        </button>
      )}
      {!projects.length && <p className="rd-sc-e">In diesem Bereich gibt es noch keine Projekte.</p>}
      {open && (
        <div className="rd-col">
          {pickable(projects, m.project).map((p) => (
            <button key={p.id} type="button" className={cx("rd-sc-row", p.id === m.project && "on")} onClick={() => pick(p.id)} aria-current={p.id === m.project || undefined}>
              <Icon name={p.id === m.project ? "check" : "folder"} size={13} />
              <span className="rd-tr rd-sp">{p.name}</span>
              {!!p.closed && <span className="rd-i3">abgeschlossen</span>}
            </button>
          ))}
          <button type="button" className={cx("rd-sc-row", !m.project && "on")} onClick={() => pick(null)}>
            <Icon name={!m.project ? "check" : "x"} size={13} />
            <span className="rd-tr rd-sp">Ohne Projekt</span>
          </button>
        </div>
      )}
    </section>
  );
}
