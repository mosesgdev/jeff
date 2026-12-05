// A session on the harness-neutral registry (lib/sessions.ts). A Hermes session opens live through the
// page's own gateway connection (lib/hermes.ts): the transcript streams, tool steps fold, questions and
// approvals are answered in place, text mid-turn steers. A T3 session shows its state and last line; T3
// keeps its own transcript, so Jeff only sends, stops and links to it.
import { useEffect, useRef, useState } from "react";
import { answer, sendChat, stopChat, useChat, type Attachment, type ChatMsg } from "../../lib/hermes.ts";
import { closeSession, reopenSession, sendToSession, stopSession, type Session } from "../../lib/sessions.ts";
import { useContextMenu } from "../ContextMenu.tsx";
import { useStickToBottom } from "../../lib/stick.ts";
import type { AreaLook } from "../areas.ts";
import type { Item } from "../eingang/model.ts";
import { Button, Composer, Dot, Icon, IconButton, JeffAvatar, Logo, type JeffMode } from "../ui.tsx";
import { Ask } from "./chat/Ask.tsx";
import { JumpContext, ZoomImg, type Jump } from "./chat/Rich.tsx";
import { AgentTurn, SteerTag } from "./chat/Turn.tsx";
import "./chat/chat.css";
import { harnessLabel, sessionMenu } from "./Bereich.tsx";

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

// Unsent text survives a reload (a new build reloads open windows) and switching sessions.
const draftKey = (id: string) => `jeff-draft:${id}`;
const loadDraft = (id: string) => {
  try {
    return localStorage.getItem(draftKey(id)) ?? "";
  } catch {
    return "";
  }
};
const saveDraft = (id: string, v: string) => {
  try {
    if (v) localStorage.setItem(draftKey(id), v);
    else localStorage.removeItem(draftKey(id));
  } catch {
    /* storage blocked: drafts are a convenience */
  }
};

const MAX_FILES = 6;
const MAX_BYTES = 20 * 1024 * 1024; // stays under the 32 MB WebSocket frame once base64-encoded
const readFile = (f: File) =>
  new Promise<Attachment>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok({ name: f.name || "datei", url: String(r.result), image: /^image\//.test(f.type) });
    r.onerror = () => bad(r.error);
    r.readAsDataURL(f);
  });

/** `onClose`: the session sits in the thread pane beside its Bereich, so it gets a close instead of the way back. */
export function SessionView({ id, known, areas, menuAreas, agent, origin, onArea, onOrigin, onClose, onBuzz, onJump }: { id: string; known?: Session; areas: AreaLook[]; menuAreas?: AreaLook[]; agent: string; origin?: Item; onArea: (id: string) => void; onOrigin: () => void; onClose?: () => void; onBuzz?: (s: Session) => void; onJump?: (j: Jump) => void }) {
  const ctx = useContextMenu();
  const s = known ?? null;
  const hermes = s?.harness === "hermes";
  const chat = useChat(hermes ? s!.native : null, s?.profile);
  const area = areas.find((a) => a.id === s?.area);
  const [text, setTextState] = useState(() => loadDraft(id));
  const setText = (v: string) => (setTextState(v), saveDraft(id, v));
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [err, setErr] = useState("");
  const { box, onScroll: stickScroll, stuck } = useStickToBottom<HTMLDivElement>({ reset: id });
  const file = useRef<HTMLInputElement>(null);
  // Jump-to-latest: shows once the reader is well above the newest message.
  const [away, setAway] = useState(false);
  useEffect(() => setAway(false), [id]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    stickScroll(e);
    const el = e.currentTarget;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > 240;
    if (far !== away) setAway(far);
  };
  const addFiles = (files: File[]) => {
    const big = files.filter((f) => f.size > MAX_BYTES);
    setErr(big.length ? `Zu groß (höchstens 20 MB): ${big.map((f) => f.name).join(", ")}` : "");
    Promise.all(files.filter((f) => f.size <= MAX_BYTES).map(readFile))
      .then((got) => setAtts((a) => [...a, ...got].slice(0, MAX_FILES)))
      .catch((e: Error) => setErr(e.message));
  };
  const msgs: ChatMsg[] = chat?.msgs ?? [];
  const live = chat ? chat.state : null;
  const waiting = live === "needs-you" || s?.state === "waiting";
  const running = live === "running" || (!chat && s?.state === "running");
  const replied = !waiting && !running && s?.state === "replied";
  const mode: JeffMode = waiting || replied ? "need" : running ? "work" : s?.state === "done" ? "done" : "idle";
  const run = (p: Promise<unknown>) => p.then(() => setErr("")).catch((e: Error) => setErr(e.message));
  const openClarify = chat?.questions.find((q) => q.kind === "clarify" && !q.choices?.length);

  const send = (v: string) => {
    if (!s) return;
    const files = atts;
    setText("");
    setAtts([]);
    if (hermes && openClarify && !files.length) return run(answer(s.native, openClarify, v));
    if (hermes) return run(sendChat(s.native, v, files));
    run(sendToSession(id, v));
  };
  const stop = () => (hermes && s ? run(stopChat(s.native)) : run(stopSession(id)));

  // The newest run of Jeff's messages gets the live avatar, older ones a still one.
  const lastJ = msgs.map((m) => m.role).lastIndexOf("assistant");
  const lines = msgs.map((m, n) => {
    if (m.role === "note") return <div key={n} className={"rd-note" + (m.bad ? " bad" : "")}>{m.text}</div>;
    if (m.role === "user")
      return (
        <div key={n} className="rd-col" style={{ gap: 4, alignItems: "flex-end" }}>
          {(m.images?.length || m.files?.length) ? (
            <div className="rd-uatt">
              {m.images?.map((src, k) => <ZoomImg key={k} src={src} className="rd-uimg" />)}
              {m.files?.map((f, k) => (
                <span key={"f" + k} className="rd-fchip">
                  <Icon name="doc" size={13} />
                  {f}
                </span>
              ))}
            </div>
          ) : null}
          {m.text && <div className="rd-up">{m.text}</div>}
          {m.steer && <SteerTag state={m.steer} />}
        </div>
      );
    const head = n === 0 || msgs[n - 1].role !== "assistant";
    return (
      <div key={n} className="rd-col" style={{ gap: 8 }}>
        {head && (
          <div className="rd-jwho">
            {n === lastJ ? <JeffAvatar k={"ses" + id} size={28} mode={mode} /> : <JeffAvatar k="frz" size={28} frozen />}
            <span>{agent}</span>
          </div>
        )}
        <AgentTurn m={m} live={running && n === lastJ} status={chat?.status ?? null} since={chat?.startedAt ?? null} />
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
            <JumpContext.Provider value={onJump ?? null}>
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
              {s && chat?.questions.map((q) => <Ask key={q.id} q={q} sid={s.native} agent={agent} onErr={setErr} />)}
              {(err || chat?.error) && <p className="rd-ses-err">{err || chat?.error}</p>}
            </div>
            </JumpContext.Provider>
          </div>
          {away && (
            <div className="rd-jump-a">
              <IconButton icon="down" label="Zur neuesten Nachricht" round onClick={() => { stuck.current = true; setAway(false); box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" }); }} />
            </div>
          )}
          <input ref={file} type="file" multiple hidden onChange={(e) => (e.target.files && addFiles(Array.from(e.target.files)), (e.target.value = ""))} />
          <Composer
            placeholder={openClarify ? "Deine Antwort" : running ? `${agent} unterbrechen und lenken` : `Antworte ${agent}`}
            value={text}
            onChange={setText}
            lift
            multiline
            onSend={send}
            meta={meta}
            className="rd-scomp"
            attach={hermes ? () => file.current?.click() : undefined}
            onFiles={hermes ? addFiles : undefined}
            canSend={atts.length > 0}
            stop={running ? stop : undefined}
            above={
              atts.length > 0 && (
                <div className="rd-achips">
                  {atts.map((a, k) => (
                    <span key={k} className={"rd-achip" + (a.image ? " img" : "")} title={a.name}>
                      {a.image ? <img src={a.url} alt="" /> : <><Icon name="doc" size={13} /><span className="rd-tr">{a.name}</span></>}
                      <button type="button" aria-label="Entfernen" onClick={() => setAtts(atts.filter((_, j) => j !== k))}>
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )
            }
          />
        </div>
      </div>
    </>
  );
}
