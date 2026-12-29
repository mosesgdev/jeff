// The Nebenbereich's first section (SessionPane.tsx; Alex, 21 Dec, "wie T3"): the session's Unter-Sessions, the one
// place on the session page where they show (the chat has no cards for them any more, the side column no rows). A
// quiet list; the chosen one shows its last answer, "Ganz öffnen" and a field to write to it without leaving the
// session. The Bereich list on the left keeps them as navigation (the tree's rule: a child under its parent).
import { useEffect, useState } from "react";
import { dragProps, sessionRef } from "../../lib/drag.ts";
import { cleanPreview } from "../../lib/preview.ts";
import { activeOf, btwTitle } from "../../lib/sessionOrder.ts";
import { ownKind } from "../../lib/homeStatus.ts";
import { answerSession, sendToSession, type Session } from "../../lib/sessions.ts";
import { CallMark, Icon, cx } from "../ui.tsx";
import { Glyph } from "./SessionTree.tsx";
import { since } from "./Bereich.tsx";

/** The children shown here: every live one except a full copy (/branch), which stands on its own, and the voice calls
 *  started from this session (their own sessions, linked by `voiceFrom`). Oldest first, as in the tree on the left. */
export const kidsOf = (id: string, all: Session[]) => all.filter((x) => ((x.parent === id && !x.branch) || x.voiceFrom === id) && (!x.archived || (!!x.ghost && !!x.side))).sort((a, b) => a.createdAt - b.createdAt);
/** The ones that run or wait for Alex: the count on the switch and the dot on the header button. */
export const busyOf = (kids: Session[]) => kids.filter((k) => ["need", "run"].includes(ownKind(k).k)).length;

const WORD: Record<Session["state"], string> = { idle: "bereit", running: "läuft", waiting: "wartet auf dich", replied: "hat geantwortet", done: "fertig", failed: "hängt fest" };
const runner = (s: Session) => (s.harness.startsWith("t3") ? "T3" : s.voiceFrom && !s.call ? "Sprachgespräch" : "Hermes");

export function UnterSessions({ kids, onSession, onBtw }: { kids: Session[]; onSession: (id: string) => void; onBtw: (id: string) => void }) {
  // The one that needs Alex or runs comes first into view, else the newest.
  const [sel, setSel] = useState<string | null>(() => (kids.find((k) => ownKind(k).k === "need") ?? kids.find((k) => ownKind(k).k === "run") ?? kids.at(-1))?.id ?? null);
  const picked = kids.find((k) => k.id === sel) ?? null;
  useEffect(() => {
    if (!picked && kids.length) setSel(kids.at(-1)!.id);
  }, [picked, kids]);
  if (!kids.length)
    return (
      <div className="nb-body">
        <p className="nb-e">Keine Unter-Sessions. Startet Jeff eine, steht sie hier.</p>
      </div>
    );
  return (
    <div className="nb-body nb-unter">
      <div className="nb-list" role="listbox" aria-label="Unter-Sessions">
        {kids.map((k) => (
          <button key={k.id} type="button" role="option" aria-selected={k.id === sel} data-unter data-id={k.id} className={cx("nb-kid", k.id === sel && "on")} {...dragProps(sessionRef(k, btwTitle(k).title))} onClick={() => setSel(k.id)} onDoubleClick={() => (k.side ? onBtw(k.id) : onSession(k.id))}>
            <Glyph kind={ownKind(k)} />
            <span className={"st-run " + (runner(k) === "T3" ? "t3" : "hermes")}>{k.side ? "btw" : runner(k)}</span>
            <CallMark s={k} size={12} />
            <span className="nb-t">{btwTitle(k).title}</span>
            <span className="nb-time">{since(activeOf(k))}</span>
          </button>
        ))}
      </div>
      {picked && <Peek key={picked.id} k={picked} onOpen={() => (picked.side ? onBtw(picked.id) : onSession(picked.id))} />}
    </div>
  );
}

/** The chosen one: what it is doing, its last answer, the way in and a line to it. */
function Peek({ k, onOpen }: { k: Session; onOpen: () => void }) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState<"" | "sending" | "ok" | string>("");
  const title = btwTitle(k).title;
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || sent === "sending") return;
    setSent("sending");
    (k.state === "waiting" ? answerSession(k.id, { text: t }) : sendToSession(k.id, t)).then(
      () => (setText(""), setSent("ok")),
      (err: Error) => setSent(err.message || "Nicht gesendet."),
    );
  };
  const preview = cleanPreview(k.preview);
  return (
    <section className="nb-peek" aria-label={title}>
      <p className="nb-meta">
        <span className="st-word">{WORD[k.state]}</span>
        {k.note ? ` · ${k.note}` : ""} · zuletzt {since(activeOf(k))}
      </p>
      <p className={cx("nb-text", !preview && "none")}>{preview || "Keine Antwort."}</p>
      <form className="nb-acts" onSubmit={send}>
        <button type="button" className="nb-btn" onClick={onOpen}>
          Ganz öffnen
        </button>
        <label className="nb-ask">
          <input value={text} onChange={(e) => (setText(e.target.value), sent && sent !== "sending" && setSent(""))} placeholder={k.state === "waiting" ? "Antworten" : "Nachricht an diese Unter-Session"} aria-label={`An die Unter-Session „${title}“ schreiben`} enterKeyHint="send" />
          <button type="submit" className="nb-send" aria-label="Senden" disabled={!text.trim() || sent === "sending"}>
            <Icon name="up" size={14} />
          </button>
        </label>
      </form>
      {sent === "ok" && <p className="nb-note" role="status">Gesendet. Die Antwort kommt hierher.</p>}
      {sent && sent !== "ok" && sent !== "sending" && <p className="nb-note err" role="alert">{sent}</p>}
    </section>
  );
}
