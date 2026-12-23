// Fokus (features.redesign, mockup version B): working on one Eingang item. The card grows to the middle
// of the stage, the list dims behind it; left the prepared draft with its actions, right a margin thread
// with Jeff (why he prepared it like this, then what Alex asks). From here the item can become a proper
// session in an area: title, area, start; the item then shows "In Arbeit" with a link to that session.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AreaLook } from "../areas.ts";
import { startSession } from "../data.ts";
import { useSessions } from "../../lib/sessions.ts";
import { useQuickAnswer } from "../views/QuickAnswer.tsx";
import { CardBody, preparedHtml } from "../eingang/Cards.tsx";
import type { Item } from "../eingang/model.ts";
import { shelfTip } from "../eingang/model.ts";
import { holdReply, info, patch, stOf, useEin } from "../eingang/store.ts";
import { replyTarget } from "../eingang/reply.ts";

/** Quick asks under the margin thread, per kind. They are requests to Jeff (or local edits), not content. */
const SUGGEST: Partial<Record<string, string[]>> = { mail: ["Kürzer", "Förmlicher"], update: ["Kürzer"], chat: ["Kürzer"] };
import { Avatar, Button, Chip, Composer, Icon, IconButton, IconSwap, JeffAvatar, Logo, Menu, Swatch, Tag, useDismiss } from "../ui.tsx";
import { focSay, focUndo, focUse, fxOf, setConf } from "./ops.ts";
import { DraftContext, JumpContext, Rich, type Jump } from "../views/chat/Rich.tsx";
import "../views/chat/chat.css";

export interface FokusProps {
  it: Item;
  areas: AreaLook[];
  user: string;
  agent: string;
  onClose: () => void;
  onAct: (it: Item, kind: "act" | "done" | "later") => void;
  onOpen: (it: Item) => void;
  onSession: (id: string) => void;
  onArea: (id: string) => void;
  /** A session was started for the item. */
  onStarted: (it: Item, session: string, area: string | undefined, title: string) => void;
  /** Where a row in Jeff's answer leads (a Buzz thread, mail, a web page). */
  onJump?: (j: Jump) => void;
}

const LAYER_COL: Record<string, string> = { gmail: "#c0564f", multica: "#6f62c4", t3: "#444444", buzz: "#9a7a45", gcal: "#b0763d", wa: "#3f9b6a", jeff: "#56677f", slack: "#6f4f8f" };
const shortTitle = (t: string) => t.replace(/ ist fällig$/, "").replace(/ wartet auf deine Entscheidung$/, "").replace(/ ist bereit für den Test.*$/, "");

export function Fokus({ it, areas, user, agent, onClose, onAct, onOpen, onSession, onArea, onStarted, onJump }: FokusProps) {
  useEin(); // re-render on every change to this item
  const s = stOf(it.id);
  const f = fxOf(it.id);
  const [pre, setPre] = useState(true);
  const [out, setOut] = useState(false);
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), menuRef);
  const area = it.area ? areas.find((a) => a.id === it.area) : undefined;
  const opt = s.opt ?? null;

  useLayoutEffect(() => {
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setPre(false)));
    return () => cancelAnimationFrame(r);
  }, []);
  const close = () => {
    setOut(true);
    setTimeout(onClose, 150);
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !menu) (e.preventDefault(), close());
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  // New lines glide into view. A long answer is scrolled to its start, not to its end, so it reads from the
  // top; the first paint jumps straight to the bottom.
  const seen = useRef(false);
  useEffect(() => {
    const t = thread.current;
    if (!t) return;
    if (!seen.current) {
      seen.current = true;
      t.scrollTop = t.scrollHeight;
      return;
    }
    const last = [...t.querySelectorAll<HTMLElement>(".rd-fmsg")].pop();
    const top = last ? Math.min(last.offsetTop - 16, t.scrollHeight - t.clientHeight) : t.scrollHeight;
    t.scrollTo({ top, behavior: "smooth" });
  }, [f.msgs.length, f.busy, !!f.conf]);

  const ctx = { it, user, agent, draft: () => preparedHtml(it) };
  // A session's answer: the composer replies to that session (Jeff or T3), then the item closes.
  const ses = useSessions().sessions.find((x) => x.id === it.session);
  const q = useQuickAnswer(ses);
  const toSes = !!ses && (ses.state === "replied" || ses.state === "waiting") && !q.approval;
  const sesWho = ses?.harness.startsWith("t3") ? "T3" : agent;
  // A Buzz message or a mail: the composer answers it right there (Buzz as Alex's own account, mail from
  // his mailbox), held 8 s with undo. Asking Jeff about it stays one click away ("Mit Jeff").
  const direct = toSes ? null : replyTarget(it);
  const [askJeff, setAskJeff] = useState(false);
  const toPlace = !!direct && !askJeff;
  const send = (t: string) => {
    setText("");
    if (toSes) return (q.send(t), close());
    if (toPlace && direct) return (close(), setTimeout(() => holdReply(it, direct.label, () => direct.send(t)), 160));
    void focSay(ctx, t);
  };
  const act = (kind: "act" | "done" | "later") => {
    if (kind === "act" && it.body.k === "thread") return openConf();
    close();
    setTimeout(() => onAct(it, kind), 160);
  };
  const openConf = () => setConf(it.id, { title: shortTitle(it.title), area: it.area ?? areas[0]?.id });
  const start = async () => {
    const c = f.conf;
    if (!c) return;
    const title = c.title.trim().replace(/\s+/g, " ") || shortTitle(it.title);
    setStarting("…");
    const prompt = [
      `Aus dem Eingang: ${it.title}`,
      it.body.k === "chat" || it.body.k === "thread" ? it.body.history.map((m) => `${m.author}: ${m.text}`).join("\n") : "",
      it.body.k === "mail" ? it.body.history.map((m) => `${m.author}: ${m.text}`).join("\n") : "",
      ...f.msgs.map((m) => `${m.r === "u" ? user : agent}: ${m.t}`),
    ]
      .filter(Boolean)
      .join("\n\n");
    let r;
    try {
      r = await startSession({ title, titleSource: "user", area: c.area ?? null, prompt, item: it.id });
    } catch (e) {
      return setStarting(e instanceof Error ? e.message : String(e));
    }
    setStarting(null);
    setConf(it.id, null);
    close();
    setTimeout(() => onStarted(it, r.id, c.area, title), 160);
  };

  // Margin thread: why Jeff prepared it (only what the source says, the inbox hint), then the conversation.
  // Only the newest Jeff group animates.
  type L = { j: boolean; node: React.ReactNode; key: string };
  const hint = "";
  const L: L[] = hint
    ? [
        {
          j: true,
          key: "r",
          node: (
            <div className="rd-frs">
              <p>{/[.?!…]$/.test(hint) ? hint : `${hint}.`}</p>
            </div>
          ),
        },
      ]
    : [];
  f.msgs.forEach((m, i) => {
    const c = m.chg != null ? f.ch[m.chg] : null;
    L.push({
      j: m.r === "j",
      key: "m" + i,
      node: (
        <>
          {m.r === "j" && !m.err ? (
            <div className="rd-fmd">
              <Rich text={m.t} />
            </div>
          ) : (
            <p className={"rd-fmt" + (m.err ? " rd-i3" : "")}>{m.t}</p>
          )}
          {c &&
            (c.undone ? (
              <span className="rd-i4 rd-fsub" style={{ fontSize: 12 }}>
                Rückgängig gemacht
              </span>
            ) : (
              <button type="button" className="rd-link rd-fsub" style={{ alignSelf: "flex-start" }} onClick={() => focUndo(it, m.chg!)}>
                Rückgängig
              </button>
            ))}
          {m.offer && !f.conf && (
            <div className="rd-fsub">
              <button type="button" className="rd-fsbtn" onClick={openConf}>
                <Icon name="play" size={11} />
                Als Session weiterführen
              </button>
            </div>
          )}
        </>
      ),
    });
  });
  // The "looking" line has the key of the answer that will replace it: the row stays put and only its
  // content changes, so nothing jumps when Jeff answers.
  if (f.busy) L.push({ j: true, key: "m" + f.msgs.length, node: <p className="rd-fmt rd-i3 rd-fbusy">{preparedHtml(it) != null ? `${agent} schreibt um` : `${agent} schaut nach`}</p> });
  let lj = L.length - 1;
  while (lj > 0 && !L[lj].j) lj--;
  let gs = lj;
  while (gs > 0 && L[gs - 1].j) gs--;
  const who = (j: boolean, live: boolean) =>
    j ? (
      <div className="rd-who">
        {live ? <JeffAvatar k="foc" size={28} mode={f.busy ? "work" : "idle"} /> : <JeffAvatar k="frz" size={28} frozen />}
        {agent}
      </div>
    ) : (
      <div className="rd-who">
        <Avatar name={user} me />
        {user}
      </div>
    );
  const sugg = toPlace ? [] : (SUGGEST[it.body.k] ?? []).filter((t) => !f.msgs.some((m) => m.t === t)).slice(0, 2);
  const dis = it.body.k === "decision" && it.body.options.length > 0 && opt == null;
  const confArea = f.conf?.area ? areas.find((a) => a.id === f.conf!.area) : undefined;

  const bottom = f.conf ? (
    <div className="rd-fconf">
      <p className="rd-fch">Als Session weiterführen</p>
      <label className="rd-fcl">
        <span>Titel</span>
        <textarea className="rd-fld" rows={2} value={f.conf.title} onChange={(e) => setConf(it.id, { ...f.conf!, title: e.target.value })} />
      </label>
      <div className="rd-fcl">
        <span>Bereich</span>
        <div style={{ position: "relative" }} ref={menuRef}>
          <button type="button" className="rd-bsel" aria-haspopup="listbox" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {confArea && <Swatch color={confArea.color} logo={confArea.logo} logoFull={confArea.logoFull} size={12} />}
            <span className="rd-sp">{confArea?.name ?? "Kein Bereich"}</span>
            <IconSwap on={menu} a={<span style={{ display: "flex", transform: "rotate(180deg)" }}><Icon name="down" size={12} /></span>} b={<Icon name="down" size={12} />} />
          </button>
          {menu && (
            <Menu className="rd-bmenu" label="Bereich">
              {areas.map((a) => (
                <button key={a.id} type="button" role="option" aria-selected={a.id === f.conf!.area} className="rd-mi" onClick={() => (setConf(it.id, { ...f.conf!, area: a.id }), setMenu(false))}>
                  <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={12} />
                  <span className="rd-sp">{a.name}</span>
                  {a.id === f.conf!.area && <Icon name="check" size={13} />}
                </button>
              ))}
            </Menu>
          )}
        </div>
      </div>
      <p className="rd-fnote">{starting && starting !== "…" ? starting : `${agent} nimmt den Verlauf und dieses Ding mit.`}</p>
      <div className="rd-row" style={{ justifyContent: "flex-end", gap: "var(--gap)" }}>
        <Button variant="quiet" onClick={() => (setConf(it.id, null), setStarting(null))}>
          Abbrechen
        </Button>
        <Button variant="primary" onClick={() => void start()} disabled={starting === "…"}>
          Session starten
        </Button>
      </div>
    </div>
  ) : (
    <div className="rd-fsub rd-fnext">
      {sugg.length > 0 && (
        <div className="rd-fsug">
          {sugg.map((c) => (
            <Chip key={c} onClick={() => send(c)}>
              {c}
            </Chip>
          ))}
        </div>
      )}
      <button type="button" className="rd-fsbtn" onClick={openConf}>
        <Icon name="play" size={11} />
        Als Session weiterführen
      </button>
    </div>
  );

  return (
    <>
      <div className="rd-fdim" onClick={close} aria-hidden="true" />
      <div className="rd-fwrap">
        <article ref={card} className={"rd-card rd-fcard" + (pre ? " pre" : "") + (out ? " out" : "")} role="dialog" aria-modal="true" aria-label={it.title}>
          <header className="rd-card-h" style={{ background: `color-mix(in srgb, ${LAYER_COL[it.logo] ?? "#888888"} 8%, var(--stage))` }}>
            <Logo k={it.logo} />
            <span className="rd-tr rd-sp">{it.title}</span>
            {area && (
              <Tag color={area.color} logo={area.logo} logoFull={area.logoFull} onClick={() => (close(), onArea(area.id))} title={area.name}>
                {area.name}
              </Tag>
            )}
            <IconButton icon="x" label="Schließen · Esc" onClick={close} />
          </header>
          <div className="rd-fgrid">
            <div className="rd-fcol">
              <div className="rd-card-b rd-fdraft">
                {s.wdone && <p className="rd-fdone">{agent} hat geantwortet · Antwort in der Session</p>}
                <CardBody it={it} user={user} agent={agent} opt={opt} onOpt={(i) => patch(it.id, { opt: i })} onOpen={() => onOpen(it)} onSession={it.session ? () => (close(), onSession(it.session!)) : undefined} />
              </div>
              <footer className="rd-card-f rd-fpin">
                <Button size="sm" onClick={() => act("act")} disabled={dis}>
                  {it.action}
                </Button>
                <IconButton icon="bell" size={13} label="Später" onClick={() => act("later")} />
                <IconButton icon="check" size={13} label={shelfTip(it, opt)} onClick={() => act("done")} />
              </footer>
            </div>
            <div className="rd-fcol rd-fth">
              <DraftContext.Provider value={(t) => focUse(it, t)}>
              <JumpContext.Provider value={onJump ? (j) => (close(), setTimeout(() => onJump(j), 160)) : null}>
              <div className="rd-fthl" ref={thread}>
                {!L.length && !f.conf && <p className="rd-i4 rd-fempty">{toPlace ? `Was du schreibst, geht als Antwort an ${direct!.who} (${direct!.network}). Über den Schalter fragst du stattdessen ${agent}.` : `Frag ${agent} etwas zu diesem Ding.`}</p>}
                {L.map((x, i) => {
                  const hd = i === 0 || L[i - 1].j !== x.j;
                  return (
                    <div key={x.key} className={"rd-fmsg" + (hd ? "" : " fcont")}>
                      {hd && who(x.j, x.j && i === gs)}
                      {x.node}
                    </div>
                  );
                })}
                {!f.conf && bottom}
              </div>
              </JumpContext.Provider>
              </DraftContext.Provider>
              <div className={"rd-fpin" + (f.conf ? "" : " rd-ffloat")}>{f.conf ? bottom : <Composer placeholder={toSes ? `Antwort an ${sesWho}` : toPlace ? direct!.placeholder : `Antworte, um ${agent} zu steuern …`} value={text} onChange={setText} onSend={send} multiline autoFocus className="rd-fcomp" label={toSes ? `Antwort an ${sesWho}` : toPlace ? direct!.placeholder : `Nachricht an ${agent}`} disabled={f.busy || q.busy} tool={direct ? <button type="button" className={"rd-hpick" + (askJeff ? "" : " t3")} onClick={() => setAskJeff(!askJeff)} aria-pressed={!askJeff} data-tip={askJeff ? `Zurück zur Antwort an ${direct.who}` : `Stattdessen ${agent} fragen`}>{askJeff ? agent : direct.network}</button> : undefined} />}</div>
            </div>
          </div>
        </article>
      </div>
    </>
  );
}

/** Opening Fokus on an item is not possible when it is done or already in a session. */
export const canFocus = (id: string) => {
  const s = stOf(id);
  return !s.done && !(s.work && !s.work.need && !s.work.finished);
};
export { info };
