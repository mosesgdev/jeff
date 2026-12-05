// Mail as a Jeff surface (DESIGN.md section 9): one list column (all mailboxes or one, folder, search)
// and one reading area (the thread, then the reply). Everything reads the server's local copy
// (lib/mail.ts); the list refreshes on mail.changed. Archive, Ungelesen and Markieren change Gmail labels;
// a reply is held 8 s with Rückgängig, then sent from that mailbox in the thread.
import { useEffect, useMemo, useRef, useState } from "react";
import { onLive } from "../../lib/live.ts";
import { mailHtmlUrl, mailReply, mailStatus, mailSync, mailThread, mailThreads, setLabels, type MailBox, type MailMessage, type MailThread } from "../../lib/mail.ts";
import type { MailFocus } from "../nav.ts";
import { Button, Icon, IconButton, LinkButton, Menu, MenuItem, Tabs, cx, useDismiss } from "../ui.tsx";
import { CommsToast, Quiet, hhmm, shortTime, useHeldSend } from "./shared.tsx";

type Folder = "inbox" | "sent" | "starred" | "all";
const FOLDERS: [Folder, string][] = [
  ["inbox", "Posteingang"],
  ["sent", "Gesendet"],
  ["starred", "Markiert"],
  ["all", "Alle Mails"],
];
const BOX_KEY = "jeff.mail.box";
const PAGE = 60;
const keyOf = (t: { box: string; id: string }) => `${t.box}:${t.id}`;
const okAddr = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const fileSize = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB");
const has = (labels: string, l: string) => labels.split(/[ ,]/).includes(l);

function Face({ name }: { name: string }) {
  return (
    <span className="mo-av" style={{ width: 28, height: 28, fontSize: 12 }} aria-hidden="true">
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function MailPage({ focus }: { focus: MailFocus | null }) {
  const [boxes, setBoxes] = useState<MailBox[] | null>(null);
  const [box, setBoxState] = useState(() => localStorage.getItem(BOX_KEY) ?? "all");
  const setBox = (b: string) => (setBoxState(b), localStorage.setItem(BOX_KEY, b));
  const [folder, setFolder] = useState<Folder>("inbox");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<MailThread[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [undoAct, setUndoAct] = useState<{ t: MailThread; label: string; add: string[]; remove: string[] } | null>(null);
  const want = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const { held, hold, undo, note, setNote } = useHeldSend((_t, err) => setNote(`Antwort nicht gesendet: ${err}`));

  const reloadBoxes = () => mailStatus().then(setBoxes, () => setBoxes([]));
  useEffect(() => void reloadBoxes(), []);
  const applied = useRef(0);
  useEffect(() => {
    if (!focus || focus.n === applied.current) return;
    applied.current = focus.n;
    setBox(focus.box || "all");
    setFolder("inbox");
    setQ("");
    want.current = focus.thread ? `${focus.box}:${focus.thread}` : null;
  }, [focus?.n]);

  const shown = boxes ?? [];
  useEffect(() => {
    if (boxes?.length && box !== "all" && !shown.some((b) => b.id === box)) setBox("all");
  }, [boxes, box]);
  const load = (before?: number) => {
    setLoading(true);
    mailThreads({ folder: q.trim() ? undefined : folder, box: box === "all" ? undefined : box, q: q.trim() || undefined, before })
      .then((list) => {
        setItems((prev) => (before ? [...prev, ...list] : list));
        setMore(!q.trim() && list.length >= PAGE);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    const t = setTimeout(() => load(), q.trim() ? 200 : 0);
    return () => clearTimeout(t);
  }, [box, folder, q]);
  // New mail and every label change come back through the live stream.
  useEffect(() => {
    const offs = [onLive("mail.changed", () => (load(), reloadBoxes())), onLive("mail.status", (e) => setBoxes(e.status))];
    return () => offs.forEach((f) => f());
  });

  useEffect(() => {
    if (!items.length) return;
    const w = want.current;
    if (w && items.some((t) => keyOf(t) === w)) {
      want.current = null;
      return setSel(w);
    }
    if (!sel || !items.some((t) => keyOf(t) === sel)) setSel(keyOf(items[0]));
  }, [items]);
  const selected = items.find((t) => keyOf(t) === sel) ?? null;

  const label = (t: MailThread, add: string[], remove: string[]) => {
    setItems((l) => l.map((x) => (keyOf(x) === keyOf(t) ? { ...x, unread: add.includes("UNREAD") ? 1 : remove.includes("UNREAD") ? 0 : x.unread, starred: add.includes("STARRED") ? 1 : remove.includes("STARRED") ? 0 : x.starred } : x)));
    return setLabels(t.box, t.id, add, remove);
  };
  // Opening an unread thread marks it read in Gmail too.
  const readSent = useRef(new Set<string>());
  useEffect(() => {
    if (!selected?.unread || readSent.current.has(keyOf(selected))) return;
    readSent.current.add(keyOf(selected));
    label(selected, [], ["UNREAD"]).catch(() => readSent.current.delete(keyOf(selected)));
  }, [sel]);

  const toggleUnread = (t: MailThread) => {
    const next = !t.unread;
    readSent.current.add(keyOf(t));
    label(t, next ? ["UNREAD"] : [], next ? [] : ["UNREAD"]).then(
      () => setNote(next ? "Als ungelesen markiert." : "Als gelesen markiert."),
      () => setNote("Gmail hat den Lesestatus nicht übernommen."),
    );
  };
  const toggleStar = (t: MailThread) => label(t, t.starred ? [] : ["STARRED"], t.starred ? ["STARRED"] : []).catch(() => setNote("Gmail hat die Markierung nicht übernommen."));
  const archive = (t: MailThread) => {
    const i = items.findIndex((x) => keyOf(x) === keyOf(t));
    const next = items[i + 1] ?? items[i - 1] ?? null;
    setItems((l) => l.filter((x) => keyOf(x) !== keyOf(t)));
    setSel(next ? keyOf(next) : null);
    setUndoAct({ t, label: "Archiviert.", add: ["INBOX"], remove: [] });
    setLabels(t.box, t.id, [], ["INBOX"]).catch((e) => {
      setUndoAct(null);
      setNote(`Hat nicht geklappt: ${e.message ?? e}`);
      load();
    });
  };
  useEffect(() => {
    if (!undoAct) return;
    const t = setTimeout(() => setUndoAct(null), 8000);
    return () => clearTimeout(t);
  }, [undoAct]);
  const revert = () => {
    const u = undoAct;
    setUndoAct(null);
    if (!u) return;
    setLabels(u.t.box, u.t.id, u.add, u.remove).then(() => ((want.current = keyOf(u.t)), load()));
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") return (e.preventDefault(), search.current?.focus());
      if (!selected) return;
      if (e.key === "e" && folder === "inbox") (e.preventDefault(), archive(selected));
      else if (e.key === "u") (e.preventDefault(), toggleUnread(selected));
      else if (e.key === "s") (e.preventDefault(), toggleStar(selected));
      else if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const i = items.findIndex((x) => keyOf(x) === sel) + (e.key === "j" ? 1 : -1);
        if (items[i]) setSel(keyOf(items[i]));
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  if (boxes && !boxes.length)
    return (
      <div className="mo-page">
        <Quiet>Noch kein Postfach eingerichtet. Postfächer stehen in config/jeff.json unter mail.mailboxes.</Quiet>
      </div>
    );
  const total = shown.reduce((n, b) => n + (b.counts?.unread ?? 0), 0);
  const boxLabel = (id: string) => shown.find((b) => b.id === id)?.label ?? id;
  const tabs: [string, string][] = [["all", "Alle"], ...shown.map((b): [string, string] => [b.id, b.label])];
  const last = items[items.length - 1];
  const syncing = shown.some((b) => !b.ready);

  return (
    <div className="mo-page">
      <aside className="mo-list wide" aria-label="Mail">
        <div className="mo-lh">
          <h1 className="rd-h2">Mail</h1>
          {total > 0 && <span className="rd-mono rd-i4 mo-count">{total}</span>}
          <span className="rd-sp" />
          <FolderMenu folder={folder} onPick={setFolder} />
          <IconButton icon="reload" label="Jetzt abrufen" onClick={() => mailSync(box === "all" ? undefined : box).then(setBoxes).catch((e) => setNote(`Abrufen ging nicht: ${e.message ?? e}`)).finally(() => load())} />
        </div>
        {shown.length > 1 && <Tabs value={box} options={tabs} onChange={setBox} style={{ margin: "0 10px 10px" }} />}
        <input ref={search} className="rd-fld mo-search" placeholder={box === "all" ? "In allen Postfächern suchen" : `In ${boxLabel(box)} suchen`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} aria-label="Mail suchen" />
        <div className="mo-scroll">
          {failed && !items.length && <p className="mo-err">Mail ist gerade nicht erreichbar.</p>}
          {!failed && loading && !items.length && <p className="mo-none">Lade Mails …</p>}
          {!failed && !loading && !items.length && <p className="mo-none">{q.trim() ? "Nichts gefunden." : syncing ? "Jeff holt die Mails gerade ab." : "Hier liegt keine Mail."}</p>}
          {items.map((t) => (
            <button key={keyOf(t)} type="button" className={cx("mo-ml", keyOf(t) === sel && "on", !!t.unread && "u")} onClick={() => setSel(keyOf(t))} aria-current={keyOf(t) === sel ? "true" : undefined}>
              <span className="rd-row mo-ml1">
                {!!t.unread && <span className="mo-udot" aria-label="Ungelesen" />}
                <span className="rd-tr rd-sp mo-from">{t.last_is_me ? `Du · ${t.last_from}` : t.last_from}</span>
                {t.msg_count > 1 && <span className="rd-mono rd-i4">{t.msg_count}</span>}
                <span className="rd-mono rd-i4 mo-t">{shortTime(t.last_at)}</span>
              </span>
              <span className="rd-tr mo-subj">{t.subject || "(ohne Betreff)"}</span>
              <span className="rd-tr rd-i3 mo-snip">
                {box === "all" && shown.length > 1 && <span className="mo-box">{boxLabel(t.box)} · </span>}
                {t.snippet}
              </span>
            </button>
          ))}
          {more && (
            <LinkButton className="mo-more" disabled={loading} onClick={() => last && load(last.last_at)}>
              {loading ? "Lade …" : "Ältere laden"}
            </LinkButton>
          )}
        </div>
      </aside>
      <section className="mo-read">
        {selected ? (
          <MailRead key={keyOf(selected)} t={selected} from={shown.find((b) => b.id === selected.box)?.email ?? ""} inInbox={folder === "inbox"} onArchive={() => archive(selected)} onUnread={() => toggleUnread(selected)} onStar={() => toggleStar(selected)} hold={hold} held={held} />
        ) : (
          <Quiet>{failed ? "Keine Mail geladen." : "Wähle links eine Mail."}</Quiet>
        )}
        {undoAct && !held ? (
          <div className="rd-toast float" role="status">
            <span>{undoAct.label}</span>
            <button type="button" onClick={revert}>
              Rückgängig
            </button>
          </div>
        ) : (
          <CommsToast
            held={held}
            note={note}
            onUndo={() => {
              const h = undo();
              if (h) (window.dispatchEvent(new CustomEvent("rd-mo-restore", { detail: h })), setNote("Nicht gesendet. Die Antwort steht wieder im Entwurf."));
            }}
          />
        )}
      </section>
    </div>
  );
}

function FolderMenu({ folder, onPick }: { folder: Folder; onPick: (f: Folder) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  return (
    <div className="mo-anchor" ref={ref}>
      <Button size="sm" variant="quiet" onClick={() => setOpen(!open)} aria-expanded={open}>
        {FOLDERS.find((f) => f[0] === folder)?.[1]}
        <Icon name="down" size={12} />
      </Button>
      {open && (
        <Menu className="mo-pop right" label="Ordner">
          {FOLDERS.map(([f, l]) => (
            <MenuItem key={f} aria-checked={f === folder} onClick={() => (onPick(f), setOpen(false))}>
              <span className="rd-sp">{l}</span>
              {f === folder && <Icon name="check" size={13} />}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}

type HoldFn = ReturnType<typeof useHeldSend>["hold"];
type HeldT = ReturnType<typeof useHeldSend>["held"];

function MailRead({ t, from, inInbox, onArchive, onUnread, onStar, hold, held }: { t: MailThread; from: string; inInbox: boolean; onArchive: () => void; onUnread: () => void; onStar: () => void; hold: HoldFn; held: HeldT }) {
  const [msgs, setMsgs] = useState<MailMessage[] | null | "error">(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () =>
      mailThread(t.box, t.id).then(
        (d) => {
          if (!alive) return;
          setMsgs(d.messages);
          setOpen((o) => (o.size ? o : new Set(d.messages.length ? [d.messages[d.messages.length - 1].id] : [])));
        },
        () => alive && setMsgs("error"),
      );
    load();
    const off = onLive("mail.changed", load);
    return () => ((alive = false), off());
  }, [t.box, t.id]);
  const list = Array.isArray(msgs) ? msgs : [];
  const lastIn = [...list].reverse().find((m) => !m.is_me) ?? list[list.length - 1];
  const replyTo = lastIn ? (lastIn.reply_to && okAddr(lastIn.reply_to) ? lastIn.reply_to : lastIn.is_me ? lastIn.to_addrs.split(",")[0]?.trim() ?? "" : lastIn.from_addr) : "";
  const folded = list.filter((m) => !open.has(m.id)).length;
  const place = keyOf(t);

  return (
    <>
      <header className="mo-rh mail">
        <span className="rd-sp" />
        {inInbox && <IconButton icon="archive" label="Archivieren (E)" onClick={onArchive} />}
        <IconButton icon="pin" label={t.starred ? "Markierung entfernen (S)" : "Markieren (S)"} on={!!t.starred} onClick={onStar} />
        <IconButton icon="unread" label={t.unread ? "Als gelesen markieren (U)" : "Als ungelesen markieren (U)"} on={!!t.unread} onClick={onUnread} />
        <LinkButton onClick={() => window.open(`https://mail.google.com/mail/u/${encodeURIComponent(from)}/#all/${t.id}`, "_blank", "noreferrer")}>In Gmail öffnen ↗</LinkButton>
      </header>
      <div className="mo-mailbody">
        <h2 className="rd-h2 mo-subjh">{t.subject || "(ohne Betreff)"}</h2>
        {msgs === null && <p className="mo-none">Lade Mail …</p>}
        {msgs === "error" && <p className="mo-err">Diese Mail ließ sich nicht laden.</p>}
        {list.map((m, i) => {
          const isOpen = open.has(m.id);
          if (!showAll && !isOpen && i < list.length - 1 && folded > 2) {
            const firstHidden = list.findIndex((x) => !open.has(x.id));
            return i === firstHidden ? (
              <LinkButton key={m.id} className="mo-fold" onClick={() => setShowAll(true)}>
                {folded === 1 ? "1 frühere Mail" : `${folded} frühere Mails`}
              </LinkButton>
            ) : null;
          }
          return <MailMsg key={m.id} box={t.box} m={m} open={isOpen} onToggle={() => setOpen((s) => (s.has(m.id) ? new Set([...s].filter((x) => x !== m.id)) : new Set(s).add(m.id)))} />;
        })}
        {list.length > 0 && from && <Reply t={t} replyTo={replyTo} from={from} hold={hold} held={held?.place === place ? held : null} />}
      </div>
    </>
  );
}

function MailFrame({ box, message }: { box: string; message: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(120);
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    let ro: ResizeObserver | null = null;
    const fit = () => {
      const d = f.contentDocument;
      if (d?.documentElement) setH(Math.max(60, Math.ceil(d.documentElement.scrollHeight)));
    };
    const onLoad = () => {
      fit();
      const d = f.contentDocument;
      if (!d?.body) return;
      ro?.disconnect();
      ro = new ResizeObserver(fit);
      ro.observe(d.body);
      d.addEventListener("load", fit, true);
    };
    f.addEventListener("load", onLoad);
    return () => (f.removeEventListener("load", onLoad), ro?.disconnect());
  }, [box, message]);
  // Same origin but no scripts: the page can measure the mail; the mail can run nothing.
  return <iframe ref={ref} className="mframe" title="Mail" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" src={mailHtmlUrl(box, message)} style={{ height: h, width: "100%", border: 0 }} />;
}

function MailMsg({ box, m, open, onToggle }: { box: string; m: MailMessage; open: boolean; onToggle: () => void }) {
  const [asText, setAsText] = useState(false);
  const name = m.is_me ? "Du" : m.from_name || m.from_addr;
  const files = useMemo(() => m.attachments.filter((a) => a.name), [m.attachments]);
  if (!open)
    return (
      <button type="button" className="mo-mm shut" onClick={onToggle}>
        <Face name={name} />
        <span className="mo-name">{name}</span>
        <span className="rd-tr rd-sp rd-i3">{m.body_text.replace(/\s+/g, " ").slice(0, 160)}</span>
        <span className="rd-mono rd-i4 mo-t">{shortTime(m.at)}</span>
      </button>
    );
  return (
    <div className="mo-mm open">
      <button type="button" className="mo-mmh" onClick={onToggle}>
        <Face name={name} />
        <span className="rd-col rd-sp" style={{ gap: 1 }}>
          <span>
            <span className="mo-name">{name}</span> {!m.is_me && <span className="rd-i3 mo-addr">{m.from_addr}</span>}
          </span>
          <span className="rd-i3 mo-addr rd-tr">
            an {m.to_addrs || "unbekannt"}
            {m.cc_addrs ? ` · Cc ${m.cc_addrs}` : ""}
          </span>
        </span>
        <span className="rd-mono rd-i4 mo-t" data-tip={new Date(m.at).toLocaleString("de-DE")}>
          {shortTime(m.at) === hhmm(m.at) ? hhmm(m.at) : `${shortTime(m.at)}, ${hhmm(m.at)}`}
        </span>
      </button>
      {!!m.has_html && (
        <div className="mo-view">
          <LinkButton onClick={() => setAsText(!asText)}>{asText ? "Original zeigen" : "Nur Text zeigen"}</LinkButton>
        </div>
      )}
      {m.has_html && !asText ? <MailFrame box={box} message={m.id} /> : <div className="mo-mailtxt">{m.body_text}</div>}
      {files.length > 0 && (
        <div className="mo-files">
          {files.map((f) => (
            <span key={f.part} className="rd-tag mo-file">
              <Icon name="clip" size={12} /> {f.name} <span className="rd-i4">{fileSize(f.size)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The reply Alex writes. Held 8 s, then sent from that mailbox in the thread. */
function Reply({ t, replyTo, from, hold, held }: { t: MailThread; replyTo: string; from: string; hold: HoldFn; held: HeldT }) {
  const place = keyOf(t);
  const key = "jeff.reply." + place;
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") as { to: string; cc: string; body: string } | null;
    } catch {
      return null;
    }
  })();
  const [open, setOpen] = useState(!!saved?.body);
  const [body, setBody] = useState(saved?.body ?? "");
  const [to, setTo] = useState(saved?.to || replyTo);
  const [cc, setCc] = useState(saved?.cc ?? "");
  const [ccOpen, setCcOpen] = useState(!!saved?.cc);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setTo((v) => v || replyTo), [replyTo]);
  useEffect(() => {
    if (body.trim()) localStorage.setItem(key, JSON.stringify({ to, cc, body }));
    else localStorage.removeItem(key);
  }, [to, cc, body]);
  useEffect(() => {
    const f = (e: Event) => {
      const h = (e as CustomEvent<{ place: string; text: string }>).detail;
      if (h.place === place) (setBody(h.text), setOpen(true));
    };
    window.addEventListener("rd-mo-restore", f);
    return () => window.removeEventListener("rd-mo-restore", f);
  }, [place]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "r" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      setOpen(true);
      requestAnimationFrame(() => ta.current?.focus());
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    const el = ta.current;
    if (el) (el.style.height = "auto"), (el.style.height = Math.max(140, el.scrollHeight) + "px");
  }, [body, open]);
  if (held)
    return (
      <div className="mo-reply sent">
        <p className="rd-lbl">Antwort an {to}</p>
        <div className="mo-mailtxt rd-i3">{held.text}</div>
        <p className="rd-i3 mo-meta">Wird gleich gesendet.</p>
      </div>
    );
  if (!open)
    return (
      <div className="mo-reply">
        <Button icon="reply" onClick={() => (setOpen(true), requestAnimationFrame(() => ta.current?.focus()))}>
          Antworten
        </Button>
      </div>
    );
  const ok = body.trim() && to.split(",").every((x) => okAddr(x.trim())) && (!cc.trim() || cc.split(",").every((x) => okAddr(x.trim())));
  const send = () => {
    if (!ok) return;
    const text = body.trim();
    localStorage.removeItem(key);
    hold({ label: `Antwort an ${to.trim()} wird gesendet`, place, text, run: () => mailReply(t.box, t.id, { to: to.trim(), cc: cc.trim(), body: text }) });
    setBody("");
    setOpen(false);
  };
  return (
    <div className="mo-reply">
      <p className="rd-lbl">Antwort</p>
      <div className="mo-rto">
        <label>
          <span className="rd-i3">An</span>
          <input value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} aria-label="Empfänger" />
        </label>
        {ccOpen ? (
          <label>
            <span className="rd-i3">Cc</span>
            <input value={cc} onChange={(e) => setCc(e.target.value)} spellCheck={false} placeholder="optional, mit Komma getrennt" aria-label="Cc" />
          </label>
        ) : (
          <LinkButton onClick={() => setCcOpen(true)}>Cc</LinkButton>
        )}
      </div>
      <textarea
        ref={ta}
        className="mo-draft"
        value={body}
        placeholder="Antwort schreiben"
        aria-label="Antwort"
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.preventDefault(), send());
        }}
      />
      <div className="rd-row mo-rfoot">
        <Button variant="primary" disabled={!ok} onClick={send} tip="⌘↩">
          Senden
        </Button>
        <Button variant="quiet" onClick={() => (setBody(""), setCc(""), setCcOpen(false), setOpen(false), localStorage.removeItem(key))}>
          Verwerfen
        </Button>
        <span className="rd-sp" />
        <span className="rd-i3 mo-meta">von {from}</span>
      </div>
    </div>
  );
}
