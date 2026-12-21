// The body of an Eingang card, per kind: what Jeff prepared, with the thread it answers.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Button, Icon, JeffStatic, LinkButton, type IconName } from "../ui.tsx";
import { requestDraft } from "../../lib/drafts.ts";
import { writerName, type Item, type Msg } from "./model.ts";
import { revertFact, type LearnedFact } from "../../lib/ops.ts";
import { readNote } from "../../lib/context.ts";
import { info } from "./store.ts";
import { patch, stOf } from "./store.ts";
import { useSessions } from "../../lib/sessions.ts";
import { FILE_KIND, fileSize } from "../../lib/whatsapp.ts";
import { QuickButtons, useQuickAnswer } from "../views/QuickAnswer.tsx";
import { Rich } from "../views/chat/Rich.tsx";
import { FormatBar } from "./Format.tsx";
import { formatsFor, type Format } from "../../lib/richtext.ts";
import "../views/chat/chat.css";

/** A session's question on its Eingang card: Jeff's choices, a short reply, or Erlauben/Ablehnen. */
/** Choices and approvals sit in the body; a plain reply ("Antworten") is the card's primary action
 *  (SessionActions, in the footer). */
function SessionQuick({ id }: { id: string; agent: string }) {
  const s = useSessions().sessions.find((x) => x.id === id);
  const q = useQuickAnswer(s);
  if (!s || (s.state !== "waiting" && s.state !== "replied") || (!q.approval && !q.choices.length)) return null;
  return (
    <div className="rd-row" style={{ gap: 6, flexWrap: "wrap", marginTop: 10 }}>
      <QuickButtons q={q} s={s} noReply />
    </div>
  );
}

/** A session card's footer: Antworten (primary: opens the item with its composer focused), then the card's
 *  own action as secondary, then the quiet icons. The plain footer when the session takes no reply here. */
export function SessionActions({ id, onReply, secondary, fallback, children }: { id: string; onReply: () => void; secondary: ReactNode; fallback: ReactNode; children: ReactNode }) {
  const s = useSessions().sessions.find((x) => x.id === id);
  const q = useQuickAnswer(s);
  if (!s || (s.state !== "waiting" && s.state !== "replied") || q.approval) return <>{fallback}</>;
  return (
    <footer className="rd-card-f">
      <Button size="sm" variant="primary" onClick={onReply}>
        Antworten
      </Button>
      {secondary}
      {children}
    </footer>
  );
}

/** A longer answer: three lines with a soft fade, "Mehr" opens it in place (animated), "Weniger" closes it. */
function Clamp({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 21;
    const closed = Math.round(line * 3);
    const full = el.scrollHeight;
    setLong(full > closed + 2);
    setH(open ? full : Math.min(full, closed));
  }, [text, open]);
  return (
    <div className={"rd-clamp" + (long && !open ? " cut" : "")}>
      <div ref={box} className="rd-clamp-t" style={h == null ? undefined : { maxHeight: h }}>
        <Rich text={text} />
      </div>
      {long && (
        <button type="button" className="rd-clamp-m" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Weniger" : "Mehr"}
        </button>
      )}
    </div>
  );
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textHtml = (t: string) => esc(t).replace(/\n/g, "<br>");

/** Only our own structure survives a stored edit: lists, paragraphs, line breaks, the source refs, and the marks
 *  of the formatting bar (bold, italic, strikethrough, code, links to http(s) and mailto). */
function clean(html: string): string {
  const d = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body.firstElementChild!;
  const ok = new Set(["UL", "OL", "LI", "P", "BR", "DIV", "SPAN", "B", "I", "S", "CODE", "A"]);
  const SAME: Record<string, string> = { STRONG: "b", EM: "i", STRIKE: "s", DEL: "s" };
  const walk = (n: Element) => {
    for (let c of [...n.children]) {
      if (SAME[c.tagName]) {
        const r = document.createElement(SAME[c.tagName]);
        r.append(...c.childNodes);
        c.replaceWith(r);
        c = r;
      }
      if (!ok.has(c.tagName) || (c.tagName === "A" && !/^(https?:|mailto:)/i.test(c.getAttribute("href") ?? ""))) c.replaceWith(document.createTextNode(c.textContent ?? ""));
      else {
        for (const a of [...c.attributes]) if (!(c.tagName === "SPAN" && a.name === "class" && /^(rd-sref|rd-mono)( rd-mono| rd-sref)*$/.test(a.value)) && !(c.tagName === "A" && a.name === "href") && a.name !== "contenteditable") c.removeAttribute(a.name);
        walk(c);
      }
    }
  };
  walk(d);
  return d.innerHTML;
}

/** Text Jeff prepared, editable in place. Plain text only (no pasted markup); kept per item on this device. */
export { clean, esc, textHtml };

/** With `formats` (what the draft's network can carry) the draft takes marks through the formatting bar under it;
 *  pasted text always comes in plain. */
export function Editable({ id, html, as = "div", style, readOnly, formats = [] }: { id: string; html: string; as?: "div" | "ul"; style?: React.CSSProperties; readOnly?: boolean; formats?: Format[] }) {
  const ref = useRef<HTMLElement>(null);
  const saved = stOf(id).text;
  const rich = !readOnly && formats.length > 0;
  // Fokus changes, a steer and their undo replace the draft from outside: re-read it when they change, and let
  // the new text glow once in the draft tint so the eye finds what changed.
  const rev = (stOf(id).fx?.ch ?? []).map((c) => (c.undone ? "u" : "c")).join("");
  const seen = useRef(rev);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = saved != null ? clean(saved) : html;
    if (seen.current !== rev) {
      seen.current = rev;
      el.classList.remove("rd-edflash");
      void el.offsetWidth;
      el.classList.add("rd-edflash");
    }
  }, [id, readOnly, rev]);
  const Tag = as as any;
  const ed = (
    <Tag
      ref={ref}
      className="rd-ed"
      contentEditable={readOnly ? false : rich ? true : ("plaintext-only" as any)}
      suppressContentEditableWarning
      spellCheck={false}
      style={rich ? undefined : style}
      onInput={() => ref.current && patch(id, { text: ref.current.innerHTML })}
      onPaste={
        rich
          ? (e: React.ClipboardEvent) => {
              e.preventDefault();
              document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
            }
          : undefined
      }
      onAnimationEnd={(e: React.AnimationEvent) => e.currentTarget.classList.remove("rd-edflash")}
    />
  );
  if (!rich) return ed;
  return (
    <div className="rd-edw" style={style}>
      {ed}
      <FormatBar ed={ref} formats={formats} />
    </div>
  );
}

export function TopLine({ left, link, onLink }: { left: ReactNode; link?: string; onLink?: () => void }) {
  return (
    <div className="rd-row" style={{ gap: 6, marginBottom: 10 }}>
      {left}
      <span className="rd-sp" />
      {link && onLink && <LinkButton onClick={onLink}>{link} ↗</LinkButton>}
    </div>
  );
}

function HMsg({ m }: { m: Msg }) {
  return (
    <div className="rd-hm">
      <Avatar name={m.mine ? "Du" : m.author} me={m.mine} size={26} />
      <div className="rd-col rd-sp">
        <div className="rd-row" style={{ gap: 7 }}>
          <span style={{ fontWeight: 500 }}>{m.mine ? "Du" : m.author}</span>
          <span className="rd-mono rd-i4" style={{ fontSize: 11 }}>
            {m.at}
          </span>
        </div>
        <div className="rd-i2 rd-hmt">
          <Rich text={m.text} />
        </div>
      </div>
    </div>
  );
}

/** Earlier messages folded behind "N frühere …", the last one shown when `showLast`. */
export function History({ list, one, many, showLast }: { list: Msg[]; one: string; many: string; showLast: boolean }) {
  const [open, setOpen] = useState(false);
  const prev = showLast ? list.slice(0, -1) : list;
  const last = showLast ? list[list.length - 1] : null;
  const n = prev.length;
  return (
    <>
      {n > 0 && (
        <>
          <button type="button" className={"rd-hx" + (open ? " open" : "")} onClick={() => setOpen(!open)} aria-expanded={open}>
            <Icon name="right" size={11} />
            <span>{open ? "Weniger zeigen" : `${n} frühere ${n === 1 ? one : many}`}</span>
          </button>
          {open && (
            <div className="rd-col rd-hwrap" style={{ gap: 12, paddingTop: 12 }}>
              {prev.map((m, i) => (
                <HMsg key={i} m={m} />
              ))}
            </div>
          )}
        </>
      )}
      {last && (
        <div style={{ marginTop: n ? 12 : 0 }}>
          <HMsg m={last} />
        </div>
      )}
    </>
  );
}

/** Where Jeff's reply draft stands on a card that has none yet: one quiet line while he writes it, otherwise
 *  "Entwurf schreiben" (after a failure with the reason). The draft itself replaces this once it is there. */
export function DraftPending({ it, agent }: { it: Item; agent: string }) {
  const r = it.reply;
  const [asked, setAsked] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Asked: the line shows at once and stays until the server's next word on this card.
  useEffect(() => setAsked(false), [r?.state, r?.key]);
  if (!r || r.state === "ready" || preparedHtml(it) != null || stOf(it.id).text != null) return null;
  if (r.state === "working" || asked)
    return (
      <p className="rd-dpend" role="status">
        <JeffStatic size={16} />
        <span className="rd-fbusy">{agent} entwirft eine Antwort …</span>
      </p>
    );
  const write = () => {
    setAsked(true);
    setErr(null);
    requestDraft(r.key).catch((e) => (setAsked(false), setErr(String(e?.message ?? e))));
  };
  const why = err ?? (r.state === "failed" ? r.error : null);
  return (
    <div className="rd-dpend">
      <Button size="sm" icon="edit" onClick={write}>
        Entwurf schreiben
      </Button>
      {why && <span className="rd-i4 rd-dpend-x">Ging nicht: {why}</span>}
    </div>
  );
}

const DraftHead = ({ who, status, jeff }: { who: string; status: string; jeff?: boolean }) => (
  <div className="rd-row" style={{ gap: 9 }}>
    <span className={"rd-av s26" + (jeff ? " j" : "")}>{who[0]}</span>
    <span style={{ fontWeight: 500 }}>{who}</span>
    <span className="rd-i4" style={{ fontSize: 12 }}>
      {status}
    </span>
  </div>
);

const Changes = ({ rows, id }: { rows: [string, string, string][]; id: string }) => {
  const ov = stOf(id).rows ?? {};
  return (
    <div className="rd-tg">
      {rows.map(([l, o, n]) => (
        <FragmentRow key={l} l={l} o={o} n={ov[l] ?? n} chg={l in ov} />
      ))}
    </div>
  );
};
const FragmentRow = ({ l, o, n, chg }: { l: string; o: string; n: string; chg?: boolean }) => (
  <>
    <span className="rd-el">{l}</span>
    <span>
      <s className="rd-i4">{o}</s>
      <span className="rd-i4" style={{ padding: "0 6px" }}>
        →
      </span>
      {chg ? <span className="rd-vtint">{n}</span> : n}
    </span>
  </>
);

const Pic = ({ name, size = 14 }: { name: IconName; size?: number }) => (
  <span className="rd-i3" style={{ display: "flex" }}>
    <Icon name={name} size={size} />
  </span>
);

export interface BodyProps {
  it: Item;
  user: string;
  agent: string;
  /** The draft line under a done card ("Gesendet um 18:02"); undefined while open. */
  status?: string;
  readOnly?: boolean;
  onOpen?: () => void;
  onSession?: () => void;
  opt: number | null;
  onOpt: (i: number) => void;
}

export function CardBody({ it, user, agent, status, readOnly, onOpen, onSession, opt, onOpt }: BodyProps) {
  const b = it.body;
  const ro = readOnly;
  // A mail without a prepared reply: no empty form, only the mail itself. The card's actions open the
  // original, put it on later or away, or start working on it with the agent.
  if (b.k === "mail" && !b.text && stOf(it.id).text == null)
    return (
      <>
        <TopLine left={<span className="rd-el">Mail</span>} link="Original" onLink={onOpen} />
        {b.history.length > 0 && <History list={b.history} one="Mail" many="Mails" showLast />}
        {!ro && <DraftPending it={it} agent={agent} />}
        {status && <p className="rd-i4" style={{ fontSize: 12, marginTop: 10 }}>{status}</p>}
      </>
    );
  if (b.k === "mail")
    return (
      <>
        <TopLine left={<span className="rd-el">Antwort</span>} link="Original" onLink={onOpen} />
        {b.history.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <History list={b.history} one="Mail" many="Mails" showLast={false} />
          </div>
        )}
        <div className="rd-el">An</div>
        <div className="rd-row" style={{ gap: 8, margin: "5px 0 12px" }}>
          <span className="rd-addr">{b.to}</span>
          <span className="rd-sp" />
          <span className="rd-el">Cc, Bcc</span>
        </div>
        <div className="rd-el">Betreff</div>
        <div style={{ margin: "3px 0 16px" }}>{b.subject}</div>
        <Editable id={it.id} html={textHtml(b.text)} readOnly={ro} formats={formatsFor("mail")} />
        {status && <p className="rd-i4" style={{ fontSize: 12, marginTop: 10 }}>{status}</p>}
      </>
    );
  if (b.k === "update") {
    const jeff = !!b.channel;
    const html = b.groups.map(([h, l]) => `<p style="margin-top:10px">${esc(h)}</p><ul>${l.map(([x, r]) => `<li>${esc(x)}<span class="rd-mono rd-sref" contenteditable="false">${esc(r)}</span></li>`).join("")}</ul>`).join("");
    return (
      <>
        <TopLine
          left={
            <>
              <Pic name="up" size={13} />
              <span className="rd-el">Update · {b.top}</span>
            </>
          }
          link={`In ${b.network} öffnen`}
          onLink={onOpen}
        />
        <div style={{ marginTop: 4 }}>
          <DraftHead who={jeff ? agent : user} jeff={jeff} status={status ?? (jeff ? "Entwurf, nicht gepostet" : "Entwurf, nicht gesendet")} />
        </div>
        <Editable id={it.id} html={html} style={{ margin: "0 0 0 35px" }} readOnly={ro} formats={formatsFor(b.network)} />
      </>
    );
  }
  if (b.k === "ticket")
    return (
      <>
        <TopLine
          left={
            <>
              {b.key && (
                <span className="rd-mono rd-i3" style={{ fontSize: 12 }}>
                  {b.key}
                </span>
              )}
              <span style={{ fontWeight: 500 }}>{b.name}</span>
            </>
          }
          link={it.session ? "Session öffnen" : "Ticket öffnen"}
          onLink={it.session ? onSession : onOpen}
        />
        {b.rows.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <Changes rows={b.rows} id={it.id} />
          </div>
        )}
        {b.note && <p className="rd-i2" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{b.note}</p>}
        {b.comment != null && (
          <>
            <div className="rd-el" style={{ marginTop: 16 }}>
              Neuer Kommentar
            </div>
            <Editable id={it.id} html={textHtml(b.comment)} style={{ marginTop: 4 }} readOnly={ro} formats={formatsFor("ticket")} />
          </>
        )}
      </>
    );
  if (b.k === "decision" && b.answer === "wa-send")
    return (
      <>
        <TopLine left={<span className="rd-el">{b.context}</span>} link="Chat öffnen" onLink={onOpen} />
        {b.question ? <p className="rd-wasend-text">{b.question}</p> : <p className="rd-i3">Ohne Text.</p>}
        {b.file && (
          <p className="rd-wasend-file" title={b.file.name}>
            <Icon name="doc" size={14} />
            <span className="rd-tr">{b.file.name}</span>
            <span className="rd-i3">
              {FILE_KIND[b.file.kind] ?? "Datei"} · {fileSize(b.file.size)}
            </span>
          </p>
        )}
        {b.note && <p className="rd-i3" style={{ marginTop: 6 }}>{b.note}</p>}
        <p className="rd-i3" style={{ marginTop: 10, fontSize: 12.5 }}>
          Geht erst raus, wenn du auf Senden tippst (8 s Rückgängig).
        </p>
      </>
    );
  if (b.k === "decision")
    return (
      <>
        <TopLine left={<span className="rd-el">{b.context}</span>} link={it.opens ? undefined : "Session öffnen"} onLink={onSession} />
        {b.answer === "question" && !b.options.length ? (
          <Clamp text={b.question} />
        ) : (
          <p style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.4, whiteSpace: "pre-wrap" }}>{b.question}</p>
        )}
        {b.note && <p className="rd-i3" style={{ marginTop: 4 }}>{b.note}</p>}
        {b.options.length > 0 ? (
          <div className="rd-col" style={{ gap: 8, marginTop: 14 }} role="radiogroup" aria-label="Optionen">
            {b.options.map((o, i) => (
              <button key={i} type="button" role="radio" aria-checked={opt === i} className={"rd-eopt" + (opt === i ? " on" : "")} onClick={() => !ro && onOpt(i)} disabled={ro && opt !== i}>
                <span className="rad" />
                <span className="rd-col rd-sp">
                  <span style={{ fontWeight: 500 }}>
                    {o.label}
                    {o.recommended && <span className="rd-i4" style={{ fontWeight: 400, fontSize: 12 }}> · {agent} empfiehlt das</span>}
                  </span>
                  {o.detail && (
                    <span className="rd-i2" style={{ fontSize: 12.5 }}>
                      {o.detail}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        ) : it.session && !ro ? (
          <SessionQuick id={it.session} agent={agent} />
        ) : (
          <p className="rd-i3" style={{ marginTop: 8, fontSize: 12.5 }}>
            Die Antwort gibst du in der Session.
          </p>
        )}
      </>
    );
  if (b.k === "chat" || b.k === "thread") {
    const chan = b.k === "chat" && (b.network === "WhatsApp" || b.dm) ? (
      <>
        <span style={{ fontWeight: 500 }}>{b.channel}</span>
        <span className="rd-i4" style={{ fontSize: 12 }}>
          {b.dm ? `${b.network} · Direktnachricht` : b.network}
        </span>
      </>
    ) : (
      <button type="button" className="rd-chl" onClick={onOpen}>
        <span className="rd-i4">#</span>
        {b.channel.replace(/^#/, "")}
      </button>
    );
    // A draft taken over from Jeff in Fokus counts too, also when the source had none.
    const draft = b.k === "chat" ? (b.bullets?.length ? b.bullets : (b.draft ?? (stOf(it.id).text != null ? "" : undefined))) : undefined;
    return (
      <>
        <TopLine left={chan} link={`In ${b.network} öffnen`} onLink={onOpen} />
        <History list={b.history} one="Nachricht" many="Nachrichten" showLast />
        {draft == null && !ro && <DraftPending it={it} agent={agent} />}
        {draft != null && (
          <div className="rd-dsep">
            <DraftHead who={user} status={status ?? (b.k === "chat" && b.draft && stOf(it.id).text == null ? `Entwurf von ${agent}, nicht gesendet` : "Entwurf, nicht gesendet")} />
            {Array.isArray(draft) ? (
              <Editable id={it.id} as="ul" html={draft.map((x) => `<li>${esc(x)}</li>`).join("")} style={{ margin: "6px 0 0 35px" }} readOnly={ro} formats={formatsFor(b.network)} />
            ) : (
              <Editable id={it.id} html={textHtml(draft)} style={{ margin: "4px 0 0 35px" }} readOnly={ro} formats={formatsFor(b.network)} />
            )}
          </div>
        )}
      </>
    );
  }
  if (b.k === "meeting")
    return (
      <>
        <TopLine
          left={
            <>
              <Pic name="cal" />
              <span className="rd-el">Kalender · {b.when}</span>
            </>
          }
          link="Im Kalender öffnen"
          onLink={onOpen}
        />
        <div className="rd-row" style={{ gap: 10, flexWrap: "wrap", margin: "2px 0 16px" }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{b.event}</span>
          {b.people.map((n) => (
            <span key={n} className="rd-row" style={{ gap: 5, fontSize: 12, color: "var(--ink2)" }}>
              <Avatar name={n} size={20} />
              {n}
            </span>
          ))}
          {b.via && (
            <span className="rd-i3" style={{ fontSize: 12 }}>
              · {b.via}
            </span>
          )}
        </div>
        <div className="rd-el">{agent}s Vorbereitung</div>
        {b.from && (
          <p className="rd-i4" style={{ fontSize: 12, marginTop: 1 }}>
            {b.from}
          </p>
        )}
        <Editable id={it.id} html={b.groups.map(([h, l]) => `<p style="margin-top:12px">${esc(h)}</p><ul>${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("")} style={{ marginTop: 2 }} readOnly={ro} formats={formatsFor("meeting")} />
      </>
    );
  if (b.k === "event")
    return (
      <>
        <TopLine
          left={
            <>
              <Pic name="cal" />
              <span className="rd-el">Kalender · {b.when}</span>
            </>
          }
          link="Im Kalender öffnen"
          onLink={onOpen}
        />
        <p style={{ fontWeight: 600, fontSize: 14, margin: "2px 0 14px" }}>{b.event}</p>
        {b.rows.length > 0 && <Changes rows={b.rows} id={it.id} />}
        {b.note && <p className="rd-i2" style={{ marginTop: 14, whiteSpace: "pre-wrap" }}>{b.note}</p>}
      </>
    );
  if (b.k === "learned")
    return (
      <>
        <TopLine left={<span className="rd-el">Neu im Gedächtnis · /ops</span>} />
        <div className="rd-col" style={{ gap: 12, marginTop: 4 }}>
          {b.facts.map((f) => (
            <LearnedRow key={f.path} f={f} readOnly={ro} />
          ))}
        </div>
      </>
    );
  return <p style={{ whiteSpace: "pre-wrap" }}>{b.text}</p>;
}

/** One new fact: what it says, who wrote it and from where; its text on click; "Zurücknehmen" takes it back. */
function LearnedRow({ f, readOnly }: { f: LearnedFact; readOnly?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState<"busy" | "done" | null>(null);
  const toggle = () => {
    setOpen(!open);
    if (text == null) readNote(f.path).then((n) => setText(n.text.trim()), () => setText("Notiz nicht lesbar."));
  };
  const back = () => {
    setGone("busy");
    revertFact(f).then(() => setGone("done"), (e) => (setGone(null), info(`Hat nicht geklappt: ${e?.message ?? e}`)));
  };
  return (
    <div className="rd-col" style={{ gap: 2, opacity: gone === "done" ? 0.5 : 1 }}>
      <div className="rd-row" style={{ gap: 8, alignItems: "baseline" }}>
        <button type="button" className="rd-link rd-sp" style={{ textAlign: "left", fontWeight: 500, textDecoration: gone === "done" ? "line-through" : undefined }} aria-expanded={open} onClick={toggle}>
          {f.title}
        </button>
        {gone === "done" ? (
          <span className="rd-i4" style={{ fontSize: 12 }}>Zurückgenommen</span>
        ) : (
          !readOnly && (
            <LinkButton disabled={gone === "busy"} onClick={back}>
              {gone === "busy" ? "…" : "Zurücknehmen"}
            </LinkButton>
          )
        )}
      </div>
      {f.description && <span className="rd-i2" style={{ fontSize: 12.5 }}>{f.description}</span>}
      <span className="rd-i4" style={{ fontSize: 12 }}>
        {[f.bereich, `${writerName(f.writer)}${f.update ? " (geändert)" : ""}`, f.source].filter(Boolean).join(" · ")}
      </span>
      {open && <p className="rd-i2" style={{ whiteSpace: "pre-wrap", fontSize: 12.5, marginTop: 6 }}>{text ?? "Lädt …"}</p>}
    </div>
  );
}

/** The editable draft of an item as Jeff prepared it (html), or null when it has none. Same as CardBody shows. */
export function preparedHtml(it: Item): string | null {
  const b = it.body;
  if (b.k === "mail") return b.text ? textHtml(b.text) : null;
  if (b.k === "update") return b.groups.map(([h, l]) => `<p style="margin-top:10px">${esc(h)}</p><ul>${l.map(([x, r]) => `<li>${esc(x)}<span class="rd-mono rd-sref" contenteditable="false">${esc(r)}</span></li>`).join("")}</ul>`).join("");
  if (b.k === "chat") return b.bullets?.length ? b.bullets.map((x) => `<li>${esc(x)}</li>`).join("") : b.draft ? textHtml(b.draft) : null;
  if (b.k === "ticket") return b.comment != null ? textHtml(b.comment) : null;
  if (b.k === "meeting") return b.groups.map(([h, l]) => `<p style="margin-top:12px">${esc(h)}</p><ul>${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("");
  return null;
}
