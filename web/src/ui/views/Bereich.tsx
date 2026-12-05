// Bereich (an area page, features.redesign): what runs in this area, what needs Alex there, what finished
// today, and a composer that starts a new session in the area. Sessions come from the Session interface.
// The mockup's context column (meetings, skills, memory, crons per area) has no source yet and is not shown.
import { useState } from "react";
import { cleanPreview } from "../../lib/preview.ts";
import { answerSession, archiveSession, closeSession, deleteSession, harnessLabel as hl, moveSession, reopenSession, sendToSession, type Session } from "../../lib/sessions.ts";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import type { AreaLook } from "../areas.ts";
import { startSession } from "../data.ts";
import { info } from "../eingang/store.ts";
import { Button, Composer, Dot, Icon, IconButton } from "../ui.tsx";

export const harnessLabel = (s: Session) => hl(s.harness);
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const fail = (e: unknown) => info(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);

/** Right-click on a session: everything Alex does with one, in one place (also behind the row's "…"). */
export function sessionMenu(s: Session, o: { areas: AreaLook[]; onOpen: () => void; onBuzz?: () => void }): CtxItem[] {
  const closed = s.state === "done";
  const others = o.areas.filter((a) => a.id !== (s.area ?? ""));
  return [
    { label: "Öffnen", icon: "right", run: o.onOpen },
    ...(s.buzz && o.onBuzz ? [{ label: "Thread in Buzz öffnen", icon: "buzz" as const, run: o.onBuzz }] : []),
    { sep: true },
    closed
      ? { label: "Wieder öffnen", icon: "reload", run: () => void reopenSession(s.id).catch(fail) }
      : { label: "Erledigt", icon: "check", run: () => void closeSession(s.id).then(() => info(`„${s.title}“ ist erledigt.`)).catch(fail) },
    s.archived
      ? { label: "Aus dem Archiv holen", icon: "archive", run: () => void archiveSession(s.id, false).catch(fail) }
      : { label: "Archivieren", icon: "archive", run: () => void archiveSession(s.id).then(() => info(`„${s.title}“ ist archiviert.`)).catch(fail) },
    ...(others.length ? [{ heading: "Verschieben nach" } as CtxItem, ...others.map((a) => ({ label: a.name, run: () => void moveSession(s.id, a.id || null).then(() => info(`Verschoben nach ${a.name}.`)).catch(fail) }))] : []),
    { sep: true },
    { label: "Session-ID kopieren", icon: "clip", run: () => void navigator.clipboard.writeText(s.id).then(() => info("Session-ID kopiert.")).catch(fail) },
    { sep: true },
    { label: "Löschen", icon: "trash", danger: "Wirklich löschen? Jeff vergisst die Session.", run: () => void deleteSession(s.id).then(() => info(`„${s.title}“ ist gelöscht.`)).catch(fail) },
  ];
}

/** `open` = the session shown in the thread pane beside the list: the list is then a narrow column. */
export function Bereich({ area, areas, sessions, agent, fromEingang, onSession, onBuzz, onLooks, looksOpen, open }: { area: AreaLook; areas: AreaLook[]; sessions: Session[]; agent: string; fromEingang: Set<string>; onSession: (id: string) => void; onBuzz?: (s: Session) => void; onLooks: () => void; looksOpen: boolean; open?: string | null }) {
  const narrow = !!open;
  const [doneOpen, setDoneOpen] = useState(false);
  const [archOpen, setArchOpen] = useState(false);
  const [text, setText] = useState("");
  const ctx = useContextMenu();
  const all = sessions.filter((s) => (s.area ?? "") === area.id);
  const mine = all.filter((s) => !s.archived);
  const archived = all.filter((s) => s.archived);
  // A session that answered waits for Alex just like one that asks: it stays up top until he closes it.
  // Jeff's own page is the overview: there everything that waits for Alex shows, from every Bereich.
  const waits = (s: Session) => s.state === "waiting" || s.state === "replied";
  const overview = area.id === "";
  const need = overview ? sessions.filter((s) => !s.archived && waits(s)).sort((a, b) => +!!a.area - +!!b.area || b.updatedAt - a.updatedAt) : mine.filter(waits);
  const areaName = (s: Session) => (overview && s.area ? areas.find((a) => a.id === s.area)?.name : undefined);
  const run = mine.filter((s) => s.state === "running" || s.state === "idle");
  const done = mine.filter((s) => s.state === "done" || s.state === "failed");
  const menu = (s: Session) => sessionMenu(s, { areas, onOpen: () => onSession(s.id), onBuzz: onBuzz && (() => onBuzz(s)) });
  const sub = !mine.length && !need.length ? `${agent} · Hier läuft gerade nichts` : `${agent} · ${run.length} ${run.length === 1 ? "Session läuft" : "Sessions laufen"}${need.length ? `, ${need.length} ${need.length === 1 ? "braucht" : "brauchen"} dich` : ""}`;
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
      {need.length > 0 && !narrow && (
        <div className="rd-need">
          <span className="rd-lbl" style={{ paddingBottom: 4 }}>
            Braucht dich
          </span>
          {need.map((x) => (
            <NeedRow key={x.id} s={x} agent={agent} area={overview && x.area ? areas.find((a) => a.id === x.area) : undefined} onOpen={() => onSession(x.id)} onMenu={(e) => ctx.show(e, menu(x))} />
          ))}
        </div>
      )}
      <div className="rd-col" style={{ marginTop: 32 }}>
        <span className="rd-lbl" style={{ paddingBottom: 4 }}>
          Läuft
        </span>
        {!run.length && !(narrow && need.length) && (
          <p className="rd-i3" style={{ fontSize: 13.5, padding: "8px 0" }}>
            {need.length ? "Sonst läuft gerade nichts." : `Noch keine Sessions. Schreib ${agent}, womit er anfangen soll.`}
          </p>
        )}
        {[...(narrow ? need : []), ...run].map((s) => (
          <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))}>
            <Dot kind={s.state === "waiting" || s.state === "replied" ? "b" : "g"} />
            <span className={"rd-tr" + (narrow ? " rd-sp" : "")} style={narrow ? undefined : { flex: "none", maxWidth: 280 }}>
              {areaName(s) && <span style={{ color: "var(--ink3)" }}>{areaName(s)} · </span>}
              {s.title}
            </span>
            {!narrow && (
              <span className="rd-tr rd-sp" style={{ color: "var(--ink3)" }}>
                {cleanPreview(s.preview)}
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
            <span>{done.length} erledigt</span>
            <Icon name={doneOpen ? "down" : "right"} size={12} />
          </button>
          {doneOpen && (
            <div className="rd-col" style={{ marginTop: 6 }}>
              {done.map((s) => (
                <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} style={{ color: "var(--ink3)", height: 34 }} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))}>
                  <Icon name={s.state === "failed" ? "x" : "check"} size={13} />
                  <span className="rd-tr">{s.title}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {archived.length > 0 && (
        <>
          <button type="button" className="rd-row rd-qlink" style={{ marginTop: 12, gap: 6, fontSize: 12.5, width: "max-content" }} onClick={() => setArchOpen(!archOpen)} aria-expanded={archOpen}>
            <span>{archived.length} archiviert</span>
            <Icon name={archOpen ? "down" : "right"} size={12} />
          </button>
          {archOpen && (
            <div className="rd-col" style={{ marginTop: 6 }}>
              {archived.map((s) => (
                <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} style={{ color: "var(--ink3)", height: 34 }} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))}>
                  <Icon name="archive" size={13} />
                  <span className="rd-tr">{s.title}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {ctx.node}
      <span className="rd-sp" />
      <Composer placeholder={`Schreib ${agent} in ${area.name}`} value={text} onChange={setText} onSend={(t) => void start(t)} attach={() => info("Anhänge kommen später.")} meta={`Neue Session in ${area.name}`} />
    </div>
  );
}

/** One session that waits for Alex, in one dense row: dot, title, what it wants, and the quick actions.
 *  A question is answered right here; an approval is decided here; an answer can be closed here. */
function NeedRow({ s, agent, area, onOpen, onMenu }: { s: Session; agent: string; area?: AreaLook; onOpen: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approval = s.state === "waiting" && (s.preview ?? "").startsWith("Freigabe:");
  const text = cleanPreview(s.preview) || (s.state === "replied" ? `${agent} hat geantwortet.` : "Wartet auf deine Antwort.");
  const go = (p: Promise<unknown>, done?: string) => {
    setBusy(true);
    p.then(() => (setReply(null), done && info(done)))
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const send = (t: string) => {
    if (!t.trim()) return;
    go(s.state === "waiting" ? answerSession(s.id, { text: t }) : sendToSession(s.id, t), "Gesendet.");
  };
  return (
    <div className={"rd-nrow" + (reply != null ? " open" : "")} onContextMenu={onMenu}>
      <div className="rd-nline">
        <span className="rd-ndot" style={{ background: area?.color ?? "var(--blue)" }} title={area?.name} />
        <button type="button" className="rd-nmain" onClick={onOpen}>
          <span className="rd-tr rd-ntitle">{s.title}</span>
          <span className="rd-tr rd-ntext">
            {area && <span className="rd-narea">{area.name} · </span>}
            {text}
          </span>
        </button>
        <span className="rd-nact">
          {approval ? (
            <>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => go(answerSession(s.id, { choice: "once" }), "Erlaubt.")}>
                Erlauben
              </Button>
              <Button size="sm" disabled={busy} onClick={() => go(answerSession(s.id, { choice: "deny" }), "Abgelehnt.")}>
                Ablehnen
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => setReply(reply == null ? "" : null)}>
              Antworten
            </Button>
          )}
          {s.state === "replied" && <IconButton icon="check" size={13} label="Erledigt" onClick={() => go(closeSession(s.id), `„${s.title}“ ist erledigt.`)} />}
          <IconButton icon="right" size={13} label="Session öffnen" onClick={onOpen} />
        </span>
      </div>
      {reply != null && (
        <form
          className="rd-nreply"
          onSubmit={(e) => {
            e.preventDefault();
            send(reply);
          }}
        >
          <input autoFocus className="rd-nin" value={reply} placeholder={`Antwort an ${agent}`} disabled={busy} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setReply(null)} />
          <Button size="sm" variant="primary" disabled={busy || !reply.trim()}>
            Senden
          </Button>
        </form>
      )}
    </div>
  );
}
