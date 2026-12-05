// A session on the harness-neutral registry (lib/sessions.ts). A Hermes session opens live through the
// page's own gateway connection (lib/hermes.ts): the transcript streams, tool steps fold, questions and
// approvals are answered in place, text mid-turn steers. A T3 session shows its state and last line; T3
// keeps its own transcript, so Jeff only sends, stops and links to it.
import { useState } from "react";
import { answer, sendChat, stopChat, useChat, type ChatMsg, type Part, type Question } from "../../lib/hermes.ts";
import { Md } from "../../lib/md.tsx";
import { closeSession, reopenSession, sendToSession, stopSession, type Session } from "../../lib/sessions.ts";
import { useContextMenu } from "../ContextMenu.tsx";
import { useStickToBottom } from "../../lib/stick.ts";
import type { AreaLook } from "../areas.ts";
import type { Item } from "../eingang/model.ts";
import { Button, Composer, Dot, Icon, IconButton, JeffAvatar, Logo, type JeffMode } from "../ui.tsx";
import { harnessLabel, sessionMenu } from "./Bereich.tsx";

const firstLine = (s: string) => s.trim().split("\n", 1)[0] ?? "";

function State({ s }: { s: Session }) {
  if (s.state === "waiting")
    return (
      <span className="rd-row" style={{ gap: 6, fontSize: 12.5, color: "var(--blue)" }}>
        <Dot kind="b" />
        Braucht dich
      </span>
    );
  if (s.state === "replied")
    return (
      <span className="rd-row" style={{ gap: 6, fontSize: 12.5, color: "var(--blue)" }}>
        <Dot kind="b" />
        Antwort da
      </span>
    );
  if (s.state === "running")
    return (
      <span className="rd-row" style={{ gap: 6, fontSize: 12.5, color: "var(--green)" }}>
        <Dot kind="g" />
        Läuft
      </span>
    );
  return (
    <span className="rd-row rd-i3" style={{ gap: 6, fontSize: 12.5 }}>
      <Dot kind={s.state === "failed" ? "r" : undefined} />
      {s.state === "failed" ? "Fehlgeschlagen" : s.state === "done" ? "Erledigt" : "Neu"}
    </span>
  );
}

function Step({ p }: { p: Exclude<Part, { t: "text" }> }) {
  const [open, setOpen] = useState(false);
  const title = p.t === "tool" ? p.name : "Gedanken";
  const sub = p.t === "tool" ? firstLine(p.ctx ?? "") : "";
  const icon = p.t === "think" ? "talk" : /edit|write|patch/i.test(title) ? "files" : /terminal|bash|run|exec/i.test(title) ? "term" : /browser|web/i.test(title) ? "web" : "doc";
  const running = p.t === "tool" && !p.done;
  const body = p.t === "tool" ? (p.ctx ?? "") : p.text;
  return (
    <div className="rd-col">
      <button type="button" className="rd-rc" onClick={() => body && setOpen(!open)} aria-expanded={open}>
        <Icon name={icon} />
        <span className="rd-col rd-sp">
          <span className="rd-tr" style={{ fontSize: 14, color: p.t === "tool" && p.failed ? "var(--red)" : undefined }}>
            {title}
          </span>
          {sub && (
            <span className="rd-tr rd-mono" style={{ fontSize: 12, color: "var(--ink2)" }}>
              {sub}
            </span>
          )}
        </span>
        {running ? <span className="rd-wdot" /> : body ? <Icon name={open ? "down" : "right"} size={14} /> : null}
      </button>
      {open && <pre className="rd-pre">{body}</pre>}
    </div>
  );
}

function Ask({ q, sid, onErr }: { q: Question; sid: string; onErr: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const go = (v: string) => {
    setBusy(true);
    answer(sid, q, v)
      .catch((e: Error) => onErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="rd-dec">
      <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--blue)" }}>{q.kind === "approval" ? "Braucht deine Freigabe" : "Braucht deine Antwort"}</span>
      <p style={{ fontSize: 16, fontWeight: 600, marginTop: 4, lineHeight: 1.4, whiteSpace: "pre-wrap" }}>{q.text}</p>
      {q.kind === "approval" ? (
        <div className="rd-row" style={{ gap: 8, marginTop: 14 }}>
          <Button variant="primary" disabled={busy} onClick={() => go("once")}>
            Einmal erlauben
          </Button>
          <Button disabled={busy} onClick={() => go("session")}>
            Für diese Session
          </Button>
          <Button variant="quiet" disabled={busy} onClick={() => go("deny")}>
            Ablehnen
          </Button>
        </div>
      ) : q.choices?.length ? (
        <div className="rd-row" style={{ gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          {q.choices.map((c) => (
            <Button key={c} disabled={busy} onClick={() => go(c)}>
              {c}
            </Button>
          ))}
        </div>
      ) : (
        <p className="rd-i2" style={{ fontSize: 12.5, marginTop: 8 }}>
          Antworte unten im Feld.
        </p>
      )}
    </div>
  );
}

/** `onClose`: the session sits in the thread pane beside its Bereich, so it gets a close instead of the way back. */
export function SessionView({ id, known, areas, menuAreas, agent, origin, onArea, onOrigin, onClose, onBuzz }: { id: string; known?: Session; areas: AreaLook[]; menuAreas?: AreaLook[]; agent: string; origin?: Item; onArea: (id: string) => void; onOrigin: () => void; onClose?: () => void; onBuzz?: (s: Session) => void }) {
  const ctx = useContextMenu();
  const s = known ?? null;
  const hermes = s?.harness === "hermes";
  const chat = useChat(hermes ? s!.native : null, s?.profile);
  const area = areas.find((a) => a.id === s?.area);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const { box, onScroll } = useStickToBottom<HTMLDivElement>({ reset: id });
  const msgs: ChatMsg[] = chat?.msgs ?? [];
  const live = chat ? chat.state : null;
  const waiting = live === "needs-you" || s?.state === "waiting";
  const running = live === "running" || (!chat && s?.state === "running");
  const replied = !waiting && !running && s?.state === "replied";
  const mode: JeffMode = waiting || replied ? "need" : running ? "work" : s?.state === "done" ? "done" : "idle";
  const run = (p: Promise<unknown>) => p.then(() => setErr("")).catch((e: Error) => setErr(e.message));
  const openClarify = chat?.questions.find((q) => q.kind === "clarify" && !q.choices?.length);

  const send = (v: string) => {
    setText("");
    if (!s) return;
    if (hermes && openClarify) return run(answer(s.native, openClarify, v));
    if (hermes) return run(sendChat(s.native, v));
    run(sendToSession(id, v));
  };
  const stop = () => (hermes && s ? run(stopChat(s.native)) : run(stopSession(id)));

  // The newest run of Jeff's messages gets the live avatar, older ones a still one.
  const lastJ = msgs.map((m) => m.role).lastIndexOf("assistant");
  const lines = msgs.map((m, n) => {
    if (m.role === "user") return <div key={n} className="rd-up">{m.text}</div>;
    const head = n === 0 || msgs[n - 1].role !== "assistant";
    const parts = m.parts?.length ? m.parts : [{ t: "text", text: m.text } as Part];
    return (
      <div key={n} className="rd-col" style={{ gap: 6 }}>
        {head && (
          <div className="rd-jwho">
            {n === lastJ ? <JeffAvatar k={"ses" + id} size={28} mode={mode} /> : <JeffAvatar k="frz" size={28} frozen />}
            <span>{agent}</span>
          </div>
        )}
        {parts.map((p, k) =>
          p.t === "text" ? (
            p.text.trim() && (
              <div key={k} className="rd-jt md">
                <Md text={p.text} />
              </div>
            )
          ) : (
            <Step key={k} p={p} />
          ),
        )}
      </div>
    );
  });

  const meta = s ? [waiting ? "wartet" : running ? (chat?.status ?? "läuft") : replied ? "Antwort da" : s.state === "done" ? "erledigt" : s.state === "failed" ? "fehlgeschlagen" : "neu", harnessLabel(s)].filter(Boolean).join(" · ") : "";
  return (
    <>
      <div className="rd-ses-h">
        {!onClose && (
          <>
            <button type="button" className="rd-back" onClick={() => (area ? onArea(area.id) : history.back())}>
              <Icon name="left" size={14} />
              {area && <span className="rd-swq s10" style={{ background: area.color }} />}
              {area?.name ?? "Zurück"}
            </button>
            <span className="rd-i4">/</span>
          </>
        )}
        <span className="rd-tr" style={{ fontSize: 14, fontWeight: 500 }}>
          {s?.title ?? "Session"}
        </span>
        {s && <State s={s} />}
        {origin && (
          <button type="button" className="rd-ochip" onClick={onOrigin} data-tip="Zurück zum Eingang">
            <Icon name="left" size={12} />
            <span>Aus dem Eingang: {origin.title.replace(/ (ist fällig|wartet auf deine Entscheidung|ist bereit.*)$/, "")}</span>
          </button>
        )}
        <span className="rd-sp" />
        {running && (
          <Button variant="quiet" icon="stop" onClick={stop}>
            Stoppen
          </Button>
        )}
        {s && !running && s.state !== "done" && (
          <Button variant="quiet" icon="check" onClick={() => run(closeSession(id))}>
            Erledigt
          </Button>
        )}
        {s && s.state === "done" && (
          <Button variant="quiet" icon="reload" onClick={() => run(reopenSession(id))}>
            Wieder öffnen
          </Button>
        )}
        {s && <IconButton icon="dots" label="Mehr" onClick={(e) => ctx.showAt(e.currentTarget, sessionMenu(s, { areas: menuAreas ?? areas, onOpen: () => {}, onBuzz: onBuzz && (() => onBuzz(s)) }).filter((x) => !("label" in x && x.label === "Öffnen")))} />}
        {onClose && <IconButton icon="x" label="Schließen (Esc)" onClick={onClose} />}
        {ctx.node}
      </div>
      <div className="rd-ses-b">
        <div className="rd-ses-c">
          <div className="rd-scr" ref={box} onScroll={onScroll}>
            <div className="rd-chat">
              {origin && (
                <button type="button" className="rd-rc" onClick={onOrigin} style={{ textAlign: "left" }}>
                  <Logo k={origin.logo} />
                  <span className="rd-col rd-sp">
                    <span className="rd-i3" style={{ fontSize: 11.5 }}>
                      Aus dem Eingang
                    </span>
                    <span className="rd-tr" style={{ fontSize: 14 }}>
                      {origin.title}
                    </span>
                  </span>
                  <Icon name="right" size={14} />
                </button>
              )}
              {!s && <p className="rd-i3">Diese Session kennt Jeff nicht.</p>}
              {hermes && live === "loading" && <p className="rd-i3">Lädt</p>}
              {hermes && live !== "loading" && !msgs.length && <p className="rd-i3">Noch nichts in dieser Session.</p>}
              {!hermes && s && (
                <p className="rd-i2" style={{ fontSize: 13.5 }}>
                  {s.preview || "Die Session läuft in T3 Code. Den ganzen Verlauf zeigt T3."}
                </p>
              )}
              {lines}
              {s && chat?.questions.map((q) => <Ask key={q.id} q={q} sid={s.native} onErr={setErr} />)}
              {(err || chat?.error) && <p className="rd-ses-err">{err || chat?.error}</p>}
            </div>
          </div>
          <Composer placeholder={openClarify ? "Deine Antwort" : running ? `${agent} unterbrechen und lenken` : `Antworte ${agent}`} value={text} onChange={setText} lift multiline onSend={send} meta={meta} className="rd-scomp" />
        </div>
      </div>
    </>
  );
}
