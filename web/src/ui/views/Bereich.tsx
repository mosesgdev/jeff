// Bereich (an area page, features.redesign): what runs in this area, what needs Alex there, what finished
// today, and a composer that starts a new session in the area. Sessions come from the Session interface.
// The mockup's context column (meetings, skills, memory, crons per area) has no source yet and is not shown.
import { useState } from "react";
import { harnessLabel as hl, type Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import { startSession } from "../data.ts";
import { info } from "../eingang/store.ts";
import { Button, Composer, Dot, Icon, IconButton } from "../ui.tsx";

export const harnessLabel = (s: Session) => hl(s.harness);
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const today = (ms: number) => new Date(ms).toDateString() === new Date().toDateString();

/** `open` = the session shown in the thread pane beside the list: the list is then a narrow column. */
export function Bereich({ area, sessions, agent, fromEingang, onSession, onLooks, looksOpen, open }: { area: AreaLook; sessions: Session[]; agent: string; fromEingang: Set<string>; onSession: (id: string) => void; onLooks: () => void; looksOpen: boolean; open?: string | null }) {
  const narrow = !!open;
  const [doneOpen, setDoneOpen] = useState(false);
  const [text, setText] = useState("");
  const mine = sessions.filter((s) => (s.area ?? "") === area.id);
  const need = mine.filter((s) => s.state === "waiting");
  const run = mine.filter((s) => s.state === "running");
  const done = mine.filter((s) => (s.state === "done" || s.state === "failed") && today(s.updatedAt));
  const sub = !mine.length ? `${agent} · Hier läuft gerade nichts` : `${agent} · ${run.length} ${run.length === 1 ? "Session läuft" : "Sessions laufen"}${need.length ? `, ${need.length} braucht dich` : ""}`;
  const start = async (t: string) => {
    setText("");
    try {
      const r = await startSession({ title: t.split(/\s+/).slice(0, 8).join(" "), area: area.id || null, prompt: t });
      onSession(r.id);
    } catch (e) {
      setText(t);
      info(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className={"rd-pad" + (narrow ? " rd-narrow" : "")}>
      <div className="rd-row" style={{ gap: 12 }}>
        <span className="rd-swq" style={{ background: area.color, width: 14, height: 14 }} />
        <h1 className="rd-h1">{area.name}</h1>
        <span className="rd-sp" />
        {narrow ? (
          <IconButton icon="palette" label="Aussehen" onClick={onLooks} aria-expanded={looksOpen} data-looks-open />
        ) : (
          <Button icon="palette" onClick={onLooks} aria-expanded={looksOpen} data-looks-open>
            Aussehen
          </Button>
        )}
      </div>
      <p style={{ fontSize: 13, color: "var(--ink3)", marginTop: 8 }}>{sub}</p>
      {need[0] && !narrow && (
        <div className="rd-hero">
          <div className="rd-col rd-sp" style={{ gap: 2 }}>
            <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--blue)" }}>Braucht dich</span>
            <span className="rd-tr" style={{ fontSize: 18, fontWeight: 600 }}>
              {need[0].title}
            </span>
            <span className="rd-tr" style={{ fontSize: 13.5, color: "var(--blue)" }}>
              {need[0].preview || "Wartet auf deine Antwort"}
            </span>
          </div>
          <Button variant="primary" onClick={() => onSession(need[0].id)}>
            Öffnen
          </Button>
        </div>
      )}
      <div className="rd-col" style={{ marginTop: 32 }}>
        <span className="rd-lbl" style={{ paddingBottom: 4 }}>
          Läuft
        </span>
        {!run.length && !(narrow && need.length) && (
          <p className="rd-i3" style={{ fontSize: 13.5, padding: "8px 0" }}>
            Noch keine Sessions. Schreib {agent}, womit er anfangen soll.
          </p>
        )}
        {[...(narrow ? need : need.slice(1)), ...run].map((s) => (
          <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} onClick={() => onSession(s.id)}>
            <Dot kind={s.state === "waiting" ? "b" : "g"} />
            <span className={"rd-tr" + (narrow ? " rd-sp" : "")} style={narrow ? undefined : { flex: "none", maxWidth: 280 }}>
              {s.title}
            </span>
            {!narrow && (
              <span className="rd-tr rd-sp" style={{ color: "var(--ink3)" }}>
                {s.preview}
              </span>
            )}
            {!narrow && fromEingang.has(s.id) && (
              <span className="rd-omark">
                <Icon name="inbox" size={12} />
                Aus dem Eingang
              </span>
            )}
            {!narrow && (
              <span className="rd-mono rd-i4" style={{ fontSize: 11.5, flex: "none" }}>
                {harnessLabel(s)}
              </span>
            )}
            <span className="rd-mono rd-i4" style={{ fontSize: 11.5, flex: "none", width: 42, textAlign: "right" }}>
              {hhmm(s.updatedAt)}
            </span>
          </button>
        ))}
      </div>
      {done.length > 0 && (
        <>
          <button type="button" className="rd-row rd-qlink" style={{ marginTop: 20, gap: 6, fontSize: 12.5, width: "max-content" }} onClick={() => setDoneOpen(!doneOpen)} aria-expanded={doneOpen}>
            <span>{done.length} heute fertig</span>
            <Icon name={doneOpen ? "down" : "right"} size={12} />
          </button>
          {doneOpen && (
            <div className="rd-col" style={{ marginTop: 6 }}>
              {done.map((s) => (
                <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} style={{ color: "var(--ink3)", height: 34 }} onClick={() => onSession(s.id)}>
                  <Icon name="check" size={13} />
                  <span className="rd-tr">{s.title}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <span className="rd-sp" />
      <Composer placeholder={`Schreib ${agent} in ${area.name}`} value={text} onChange={setText} onSend={(t) => void start(t)} attach={() => info("Anhänge kommen später.")} meta={`Neue Session in ${area.name}`} />
    </div>
  );
}
