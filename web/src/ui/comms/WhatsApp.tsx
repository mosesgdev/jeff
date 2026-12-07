// WhatsApp as a Jeff surface (DESIGN.md section 9): the chat list and one chat with bubbles (Alex's own
// on the right in ink). Data from the Jeff server's WhatsApp link (lib/whatsapp.ts), live through the
// one stream. A send is held 8 s with Rückgängig, then it goes out. A message can carry a reminder,
// which brings it back into the Eingang when it falls due.
import { useEffect, useMemo, useRef, useState } from "react";
import { inAnHour, remind, tomorrowNine, useReminders } from "../../lib/reminders.ts";
import { useStickToBottom } from "../../lib/stick.ts";
import { isOpen, refreshWa, useWa, useWaMessages, waApi, waAvatar, waMedia, type WaChat, type WaMsg } from "../../lib/whatsapp.ts";
import type { WaFocus } from "../nav.ts";
import { Composer, Field, Icon, IconButton, LinkButton, Menu, MenuItem, cx, useDismiss } from "../ui.tsx";
import { CommsToast, Quiet, byDay, dayLabel, hhmm, shortTime, useHeldSend, type Held } from "./shared.tsx";

const SEL_KEY = "jeff.wa.sel";

function Face({ c, size = 28 }: { c: { id: string; name: string }; size?: number }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="mo-av" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {!bad ? <img src={waAvatar(c.id)} alt="" loading="lazy" onError={() => setBad(true)} /> : (c.name.replace(/^\+/, "").trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

const KIND: Record<string, string> = { image: "Bild", video: "Video", ptt: "Sprachnachricht", audio: "Audio", document: "Datei", sticker: "Sticker" };
const lastLine = (c: WaChat) => {
  const l = c.last;
  if (!l) return "";
  return (l.fromMe ? "Du: " : c.group && l.author ? `${l.author}: ` : "") + (l.body?.trim() || KIND[l.type] || "");
};

export function WhatsAppPage({ focus }: { focus: WaFocus | null }) {
  const st = useWa();
  const [sel, setSelState] = useState<string | null>(() => localStorage.getItem(SEL_KEY));
  const setSel = (id: string) => (setSelState(id), localStorage.setItem(SEL_KEY, id));
  const [jump, setJump] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<WaChat[] | null>(null);
  const [all, setAll] = useState(false);
  const { held, hold, undo, note, setNote } = useHeldSend((_t, err) => setNote(`Nicht gesendet: ${err}`));
  const applied = useRef(0);
  useEffect(() => {
    if (!focus || focus.n === applied.current) return;
    applied.current = focus.n;
    setSel(focus.chat);
    setJump(focus.id ?? null);
  }, [focus?.n]);
  // Search asks the service, so older chats that are not in the list are found too.
  useEffect(() => {
    const v = q.trim();
    if (!v) return setFound(null);
    const t = setTimeout(() => waApi.search(v).then(setFound, () => setFound([])), 200);
    return () => clearTimeout(t);
  }, [q]);

  const list = useMemo(() => {
    if (!st) return null;
    const pins = new Set(st.pins);
    const chats = st.chats.filter((c) => !c.archived);
    return { pinned: chats.filter((c) => pins.has(c.id)), rest: chats.filter((c) => !pins.has(c.id)).sort((a, b) => b.at - a.at), pins };
  }, [st]);

  if (!st || !list)
    return (
      <div className="mo-page">
        <Quiet>Verbinde mit WhatsApp …</Quiet>
      </div>
    );
  if (st.state !== "ready" && !st.chats.length)
    return (
      <div className="mo-page">
        <Quiet action={st.state === "off" ? undefined : "Erneut versuchen"} onAction={refreshWa}>
          {st.state === "off"
            ? "WhatsApp ist in Jeffs Einstellungen ausgeschaltet."
            : st.state === "needs_link"
              ? "WhatsApp muss neu verknüpft werden. Scanne den Code im WhatsApp-Dienst mit dem Telefon."
              : st.state === "starting"
                ? "WhatsApp startet gerade."
                : "WhatsApp ist nicht verbunden. Der WhatsApp-Dienst läuft auf diesem Rechner nicht."}
        </Quiet>
      </div>
    );
  const chat = st.chats.find((c) => c.id === sel) ?? found?.find((c) => c.id === sel) ?? list.pinned[0] ?? list.rest[0];
  const rest = all ? list.rest : list.rest.slice(0, 30);
  const row = (c: WaChat) => {
    const pinned = list.pins.has(c.id);
    return (
      <div key={c.id} className={cx("mo-ch tall", chat?.id === c.id && "on", isOpen(c) && "u")}>
        <button type="button" className="mo-chb" onClick={() => (setSel(c.id), setJump(null), setQ(""))} aria-current={chat?.id === c.id ? "true" : undefined}>
          <Face c={c} size={30} />
          <span className="rd-col rd-sp" style={{ gap: 1 }}>
            <span className="rd-row" style={{ gap: 8 }}>
              <span className="rd-tr rd-sp mo-name">{c.name}</span>
              <span className="rd-mono rd-i4 mo-t">{c.at ? shortTime(c.at) : ""}</span>
            </span>
            <span className="rd-row" style={{ gap: 8 }}>
              <span className="rd-tr rd-sp rd-i3 mo-snip">{lastLine(c)}</span>
              {c.unread > 0 ? <span className="mo-n rd-mono">{c.unread}</span> : c.markedUnread ? <span className="mo-udot" aria-label="Als ungelesen markiert" /> : null}
            </span>
          </span>
        </button>
        <IconButton className="mo-pin" icon="pin" size={13} label={pinned ? "Lösen" : "Anheften"} on={pinned} onClick={() => waApi.pin(c.id, !pinned).catch(() => setNote("Anheften hat nicht geklappt."))} />
      </div>
    );
  };

  return (
    <div className="mo-page">
      <aside className="mo-list wide" aria-label="WhatsApp">
        <div className="mo-lh">
          <h1 className="rd-h2">WhatsApp</h1>
          {st.state !== "ready" && <span className="rd-lbl">{st.state === "needs_link" ? "Neu verknüpfen" : "Nicht verbunden"}</span>}
        </div>
        <Field className="mo-search" placeholder="Chat suchen" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} aria-label="Chat suchen" />
        <div className="mo-scroll">
          {found ? (
            found.length ? found.map(row) : <p className="mo-none">Nichts gefunden.</p>
          ) : (
            <>
              {list.pinned.length > 0 && (
                <>
                  <p className="rd-lbl mo-sec">Angeheftet</p>
                  {list.pinned.map(row)}
                  <p className="rd-lbl mo-sec">Chats</p>
                </>
              )}
              {rest.map(row)}
              {list.rest.length > 30 && <LinkButton className="mo-more" onClick={() => setAll(!all)}>{all ? "Weniger zeigen" : `Alle ${list.rest.length} zeigen`}</LinkButton>}
              {!list.rest.length && !list.pinned.length && <p className="mo-none">Noch keine Chats.</p>}
            </>
          )}
        </div>
      </aside>
      <section className="mo-read">
        {chat ? <ChatView key={chat.id} chat={chat} me={st.me?.name ?? ""} jump={jump} hold={hold} held={held?.place === chat.id ? held : null} setNote={setNote} /> : <Quiet>Wähle links einen Chat.</Quiet>}
        <CommsToast
          held={held}
          note={note}
          onUndo={() => {
            const h = undo();
            if (h) (window.dispatchEvent(new CustomEvent("jeff-wa-restore", { detail: h })), setNote("Nicht gesendet. Der Text steht wieder im Feld."));
          }}
        />
      </section>
    </div>
  );
}

function ChatView({ chat, me, jump, hold, held, setNote }: { chat: WaChat; me: string; jump: string | null; hold: (h: Omit<Held, "id" | "t0">) => void; held: Held | null; setNote: (t: string) => void }) {
  const { msgs, error } = useWaMessages(chat.id);
  const { box, onScroll } = useStickToBottom({ reset: `${chat.id}:${msgs ? 1 : 0}`, threshold: 80, skip: () => !!jump });
  const [text, setText] = useState("");
  const [hi, setHi] = useState<string | null>(null);
  // Opening a chat with unread messages reads it, like opening it on the phone.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!msgs || !isOpen(chat)) return;
    const mark = chat.id + ":" + (msgs[msgs.length - 1]?.id ?? "");
    if (seen.current !== mark) (seen.current = mark), waApi.seen(chat.id).catch(() => {});
  }, [chat.id, msgs?.length, chat.unread, chat.markedUnread]);
  useEffect(() => {
    if (!jump || !msgs) return;
    const el = box.current?.querySelector(`[data-mid="${CSS.escape(jump)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    setHi(jump);
    const t = setTimeout(() => setHi(null), 2200);
    return () => clearTimeout(t);
  }, [jump, !!msgs]);
  useEffect(() => {
    const f = (e: Event) => {
      const h = (e as CustomEvent<Held>).detail;
      if (h.place === chat.id) setText(h.text);
    };
    window.addEventListener("jeff-wa-restore", f);
    return () => window.removeEventListener("jeff-wa-restore", f);
  }, [chat.id]);
  return (
    <>
      <header className="mo-rh">
        <Face c={chat} size={28} />
        <h2 className="rd-h2 rd-tr">{chat.name}</h2>
        {chat.group && <span className="rd-i3 mo-meta">Gruppe</span>}
      </header>
      <div className="mo-msgs wa" ref={box} onScroll={onScroll}>
        {error && <p className="mo-err">WhatsApp hat geantwortet: {error}</p>}
        {!msgs && !error && <p className="mo-none">Lade Nachrichten …</p>}
        {msgs?.length === 0 && !held && <p className="mo-none">Hier gibt es noch keine Nachricht.</p>}
        {msgs &&
          byDay(msgs, (m) => m.at).map((g) => (
            <div key={g.label} className="mo-dayg">
              <div className="mo-day">{g.label}</div>
              {g.items.map(({ m, i }, k) => {
                const prev = msgs[i - 1];
                const showAuthor = chat.group && !m.fromMe && (k === 0 || prev?.fromMe || prev?.author !== m.author);
                return <Bubble key={m.id} m={m} chat={chat} author={showAuthor ? (m.author ?? "") : null} hi={hi === m.id} me={me} setNote={setNote} />;
              })}
            </div>
          ))}
        {held && (
          <div className="mo-wb mine held" aria-live="polite">
            {held.text}
            <span className="mo-wt">Wird gleich gesendet</span>
          </div>
        )}
      </div>
      <Composer placeholder={`Nachricht an ${chat.name}`} value={text} onChange={setText} multiline onSend={(v) => (setText(""), hold({ label: `Wird an ${chat.name} gesendet`, place: chat.id, text: v, run: () => waApi.send(chat.id, v) }))} className="mo-wacomp" />
    </>
  );
}

function Media({ m }: { m: WaMsg }) {
  if (!m.hasMedia) return null;
  const src = waMedia(m.id);
  if (m.type === "image" || m.type === "sticker") return <img className={cx("mo-wimg", m.type === "sticker" && "stk")} src={src} alt="" loading="lazy" />;
  if (m.type === "ptt" || m.type === "audio") return <audio className="mo-waud" controls preload="none" src={src} />;
  if (m.type === "video") return <video className="mo-wimg" controls preload="none" src={src} />;
  return (
    <a className="mo-wfile" href={src} target="_blank" rel="noreferrer">
      <Icon name="doc" size={13} /> {m.filename || KIND[m.type] || "Datei"}
    </a>
  );
}

function Bubble({ m, chat, author, hi, me, setNote }: { m: WaMsg; chat: WaChat; author: string | null; hi: boolean; me: string; setNote: (t: string) => void }) {
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), ref);
  const due = useReminders().find((r) => r.id === `wa:${m.id}`)?.due;
  const who = m.fromMe ? "Du" : chat.group ? (m.author ?? chat.name) : chat.name;
  const setDue = (at: number | null) => {
    setMenu(false);
    remind({ source: "wa", msg: m.id, ch: chat.id, where: chat.name, who, text: (m.body || KIND[m.type] || "").slice(0, 300) }, at).then(
      () => setNote(at === null ? "Erinnerung entfernt." : "Erinnerung gesetzt."),
      (x) => setNote(`Erinnerung ging nicht: ${x.message ?? x}`),
    );
  };
  return (
    <div ref={ref} className={cx("mo-wb", m.fromMe && "mine", hi && "hi", m.pending && "held", menu && "menu")} data-mid={m.id}>
      {author && <span className="mo-wa-author">{author}</span>}
      {m.quoted && (
        <span className="mo-quote">
          <b>{m.quoted.author === me ? "Du" : m.quoted.author}</b> {m.quoted.body}
        </span>
      )}
      <Media m={m} />
      {m.type === "revoked" ? <span className="rd-i3">Nachricht gelöscht.</span> : m.body && <span className="mo-wtext" data-quote={`${who} · WhatsApp`}>{m.body}</span>}
      {!!m.reactions?.length && <span className="mo-wrx">{m.reactions.map((r) => r.emoji + (r.n > 1 ? r.n : "")).join(" ")}</span>}
      {due && <span className={cx("mo-due", due <= Date.now() && "now")}>{due <= Date.now() ? "Erinnerung fällig" : `Erinnerung ${hhmm(due)}${new Date(due).toDateString() === new Date().toDateString() ? "" : ", " + dayLabel(due)}`}</span>}
      <span className="mo-wt rd-mono">{hhmm(m.at)}</span>
      {m.type !== "revoked" && (
        <span className="mo-wacts">
          <IconButton icon="bell" size={13} label="Erinnern" on={menu} onClick={() => setMenu(!menu)} />
          {menu && (
            <Menu className={cx("mo-pop", m.fromMe && "right")} label="Erinnern">
              <MenuItem onClick={() => setDue(inAnHour())}>In einer Stunde</MenuItem>
              <MenuItem onClick={() => setDue(tomorrowNine())}>Morgen um 9:00</MenuItem>
              {due && <MenuItem onClick={() => setDue(null)}>Erinnerung entfernen</MenuItem>}
            </Menu>
          )}
        </span>
      )}
    </div>
  );
}
