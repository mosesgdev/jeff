// Mail as a Jeff surface (DESIGN.md section 9): one list column (all mailboxes or one, folder, Bereich,
// search) and one reading area (Jeff's summary, the thread, then the composer). Everything reads the
// server's local copy (lib/mail.ts); the list refreshes on mail.changed. Archive, Ungelesen and Markieren
// change Gmail labels. New mail, reply, reply all and forward are held 8 s with Rückgängig, then sent from
// that mailbox. Jeff only writes text (summary, draft); sending is always Alex's click.
import { useEffect, useMemo, useRef, useState } from "react";
import { watchFrame } from "../../lib/quotes.ts";
import { onLive } from "../../lib/live.ts";
import { get, type JeffConfig } from "../../lib/api.ts";
import { Md } from "../../lib/md.tsx";
import { mailAttUrl, mailHtmlUrl, mailJeff, mailJeffDrop, mailSend, mailStatus, mailSync, mailThread, mailThreads, setLabels, setSenderArea, type JeffNote, type JeffNotes, type MailBox, type MailMessage, type MailThread, type OutFile, type SendMail } from "../../lib/mail.ts";
import { areaLooks, type AreaLook } from "../areas.ts";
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
  const [areaF, setAreaF] = useState("");
  const [looks, setLooks] = useState<AreaLook[]>([]);
  const [composing, setComposing] = useState(false);
  useEffect(() => void get<JeffConfig>("/api/config").then((c) => setLooks(areaLooks(c)), () => {}), []);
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
    mailThreads({ folder: q.trim() ? undefined : folder, box: box === "all" ? undefined : box, q: q.trim() || undefined, before, area: areaF || undefined })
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
  }, [box, folder, q, areaF]);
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
      if (e.key === "c") return (e.preventDefault(), setComposing(true));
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
          <IconButton icon="compose" label="Neue Mail (C)" onClick={() => setComposing(true)} />
          <IconButton icon="reload" label="Jetzt abrufen" onClick={() => mailSync(box === "all" ? undefined : box).then(setBoxes).catch((e) => setNote(`Abrufen ging nicht: ${e.message ?? e}`)).finally(() => load())} />
        </div>
        {shown.length > 1 && <Tabs value={box} options={tabs} onChange={setBox} style={{ margin: "0 10px 10px" }} />}
        <div className="rd-row mo-filt">
          <FolderMenu folder={folder} onPick={setFolder} />
          {looks.length > 0 && <AreaMenu looks={looks} area={areaF} onPick={setAreaF} />}
        </div>
        <input ref={search} className="rd-fld mo-search" placeholder={box === "all" ? "In allen Postfächern suchen" : `In ${boxLabel(box)} suchen`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} aria-label="Mail suchen" />
        <div className="mo-scroll">
          {failed && !items.length && <p className="mo-err">Mail ist gerade nicht erreichbar.</p>}
          {!failed && loading && !items.length && <p className="mo-none">Lade Mails …</p>}
          {!failed && !loading && !items.length && <p className="mo-none">{q.trim() ? "Nichts gefunden." : syncing ? "Jeff holt die Mails gerade ab." : "Hier liegt keine Mail."}</p>}
          {items.map((t) => (
            <button key={keyOf(t)} type="button" className={cx("mo-ml", keyOf(t) === sel && "on", !!t.unread && "u")} onClick={() => (setSel(keyOf(t)), setComposing(false))} aria-current={keyOf(t) === sel ? "true" : undefined}>
              <span className="rd-row mo-ml1">
                {!!t.unread && <span className="mo-udot" aria-label="Ungelesen" />}
                <span className="rd-tr rd-sp mo-from">{t.last_is_me ? `Du · ${t.last_from}` : t.last_from}</span>
                {t.msg_count > 1 && <span className="rd-mono rd-i4">{t.msg_count}</span>}
                <span className="rd-mono rd-i4 mo-t">{shortTime(t.last_at)}</span>
              </span>
              <span className="rd-tr mo-subj">{t.subject || "(ohne Betreff)"}</span>
              <span className="rd-tr rd-i3 mo-snip">
                {box === "all" && shown.length > 1 && <span className="mo-box">{boxLabel(t.box)} · </span>}
                {!areaF && t.area && looks.some((a) => a.id === t.area) && (
                  <span className="mo-box">
                    <i className="mo-adot" style={{ background: looks.find((a) => a.id === t.area)!.color }} />
                    {looks.find((a) => a.id === t.area)!.name} ·{" "}
                  </span>
                )}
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
        {composing ? (
          <div className="mo-dock new">
            <Composer boxes={shown} box={box !== "all" ? box : shown[0]?.id ?? ""} place="new" mode="new" to="" cc="" onClose={() => setComposing(false)} hold={hold} />
          </div>
        ) : selected ? (
          <MailRead key={keyOf(selected)} t={selected} boxes={shown} looks={looks} inInbox={folder === "inbox"} onArchive={() => archive(selected)} onUnread={() => toggleUnread(selected)} onStar={() => toggleStar(selected)} hold={hold} held={held} setNote={setNote} />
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
              if (h) (window.dispatchEvent(new CustomEvent("rd-mo-restore", { detail: h })), setNote("Nicht gesendet. Der Text steht wieder im Entwurf."));
            }}
          />
        )}
      </section>
    </div>
  );
}

function AreaMenu({ looks, area, onPick }: { looks: AreaLook[]; area: string; onPick: (a: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const a = looks.find((x) => x.id === area);
  return (
    <div className="mo-anchor" ref={ref}>
      <Button size="sm" variant="quiet" onClick={() => setOpen(!open)} aria-expanded={open}>
        {a && <i className="mo-adot" style={{ background: a.color }} />}
        {a?.name ?? "Alle Bereiche"}
        <Icon name="down" size={12} />
      </Button>
      {open && (
        <Menu className="mo-pop" label="Bereich">
          {[{ id: "", name: "Alle Bereiche", color: "" }, ...looks].map((x) => (
            <MenuItem key={x.id} aria-checked={x.id === area} onClick={() => (onPick(x.id), setOpen(false))}>
              {x.color ? <i className="mo-adot" style={{ background: x.color }} /> : null}
              <span className="rd-sp">{x.name}</span>
              {x.id === area && <Icon name="check" size={13} />}
            </MenuItem>
          ))}
        </Menu>
      )}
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
        <Menu className="mo-pop" label="Ordner">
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
type Mode = "reply" | "all" | "forward";

/** Bare addresses of a header ("Name <a@b>, c@d"). */
const bare = (s: string) =>
  (s ?? "")
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((x) => (x.match(/<([^>]+)>/)?.[1] ?? x).trim().toLowerCase())
    .filter(okAddr);
const uniq = (l: string[]) => [...new Set(l)];

function MailRead({ t, boxes, looks, inInbox, onArchive, onUnread, onStar, hold, held, setNote }: { t: MailThread; boxes: MailBox[]; looks: AreaLook[]; inInbox: boolean; onArchive: () => void; onUnread: () => void; onStar: () => void; hold: HoldFn; held: HeldT; setNote: (s: string) => void }) {
  const [msgs, setMsgs] = useState<MailMessage[] | null | "error">(null);
  const [jeff, setJeff] = useState<JeffNotes>({ working: [] });
  const [area, setArea] = useState<string | null>(t.area ?? null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [mode, setMode] = useState<{ m: Mode; msg?: string } | null>(null);
  const from = boxes.find((b) => b.id === t.box)?.email ?? "";
  useEffect(() => {
    let alive = true;
    const load = () =>
      mailThread(t.box, t.id).then(
        (d) => {
          if (!alive) return;
          setMsgs(d.messages);
          setJeff(d.jeff);
          setArea(d.thread.area ?? null);
          setOpen((o) => (o.size ? o : new Set(d.messages.length ? [d.messages[d.messages.length - 1].id] : [])));
        },
        () => alive && setMsgs("error"),
      );
    load();
    const offs = [onLive("mail.changed", load), onLive("mail.jeff", (e) => e.box === t.box && e.thread === t.id && load())];
    return () => ((alive = false), offs.forEach((f) => f()));
  }, [t.box, t.id]);
  const list = Array.isArray(msgs) ? msgs : [];
  const lastIn = [...list].reverse().find((m) => !m.is_me) ?? list[list.length - 1];
  const folded = list.filter((m) => !open.has(m.id)).length;
  const own = new Set(boxes.map((b) => b.email.toLowerCase()));
  const sender = [...list].reverse().find((m) => !m.is_me)?.from_addr ?? "";

  const askJeff = (kind: "summary" | "draft", o: { hint?: string; mode?: "one" | "all" } = {}) => {
    setJeff((j) => ({ ...j, working: [...j.working, kind] }));
    return mailJeff(t.box, t.id, kind, o).then(
      (j) => (setJeff(j), j),
      (e) => {
        setJeff((j) => ({ ...j, working: j.working.filter((k) => k !== kind) }));
        setNote(`Jeff kam nicht durch: ${e.message ?? e}`);
        return null;
      },
    );
  };
  const pickArea = (id: string | null) =>
    setSenderArea(sender, id).then(
      (r) => (setArea(id), setNote(id ? `${r.key} gehört jetzt zu ${looks.find((a) => a.id === id)?.name ?? id}.` : `${r.key} gehört zu keinem Bereich mehr.`)),
      (e) => setNote(`Ging nicht: ${e.message ?? e}`),
    );

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest("input, textarea, [contenteditable]")) return;
      if (e.key === "r") (e.preventDefault(), setMode({ m: "reply" }));
      else if (e.key === "a") (e.preventDefault(), setMode({ m: "all" }));
      else if (e.key === "f") (e.preventDefault(), setMode({ m: "forward", msg: list.at(-1)?.id }));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // Recipients for each mode, from the newest mail someone else wrote.
  const replyTo = lastIn ? (lastIn.reply_to && bare(lastIn.reply_to)[0] ? bare(lastIn.reply_to)[0] : lastIn.is_me ? bare(lastIn.to_addrs)[0] ?? "" : lastIn.from_addr) : "";
  const allCc = lastIn ? uniq([...bare(lastIn.to_addrs), ...bare(lastIn.cc_addrs)]).filter((a) => !own.has(a) && a !== replyTo) : [];
  const place = keyOf(t);
  const myHeld = held?.place === place ? held : null;
  const fwdMsg = mode?.m === "forward" ? list.find((m) => m.id === mode.msg) ?? list.at(-1) : undefined;

  return (
    <>
      <header className="mo-rh mail">
        {looks.length > 0 && sender && <AreaPick looks={looks} area={area} sender={sender} onPick={pickArea} />}
        <span className="rd-sp" />
        {inInbox && <IconButton icon="archive" label="Archivieren (E)" onClick={onArchive} />}
        <IconButton icon="pin" label={t.starred ? "Markierung entfernen (S)" : "Markieren (S)"} on={!!t.starred} onClick={onStar} />
        <IconButton icon="unread" label={t.unread ? "Als gelesen markieren (U)" : "Als ungelesen markieren (U)"} on={!!t.unread} onClick={onUnread} />
        <LinkButton onClick={() => window.open(`https://mail.google.com/mail/u/${encodeURIComponent(from)}/#all/${t.id}`, "_blank", "noreferrer")}>In Gmail öffnen ↗</LinkButton>
      </header>
      <div className="mo-mailbody">
        <h2 className="rd-h2 mo-subjh">{t.subject || "(ohne Betreff)"}</h2>
        <JeffSummary notes={jeff} onAsk={() => askJeff("summary")} />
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
          return <MailMsg key={m.id} box={t.box} m={m} open={isOpen} onForward={() => setMode({ m: "forward", msg: m.id })} onToggle={() => setOpen((s) => (s.has(m.id) ? new Set([...s].filter((x) => x !== m.id)) : new Set(s).add(m.id)))} />;
        })}
      </div>
      {list.length > 0 && from && !myHeld && (
        <div className="mo-dock">
          {mode ? (
            <Composer
              key={`${mode.m}:${mode.msg ?? ""}`}
              boxes={boxes}
              box={t.box}
              place={place}
              mode={mode.m}
              modes={allCc.length > 0 ? ["reply", "all", "forward"] : ["reply", "forward"]}
              onMode={(m) => setMode({ m, msg: m === "forward" ? list.at(-1)?.id : undefined })}
              subject={t.subject}
              to={mode.m === "forward" ? "" : replyTo}
              cc={mode.m === "all" ? allCc.join(", ") : ""}
              thread={t.id}
              fwd={fwdMsg}
              draft={mode.m !== "forward" ? jeff.draft : undefined}
              drafting={jeff.working.includes("draft")}
              onJeff={(hint) => askJeff("draft", { hint, mode: mode.m === "all" ? "all" : "one" })}
              onDropDraft={() => mailJeffDrop(t.box, t.id, "draft").then(setJeff, () => {})}
              onClose={() => setMode(null)}
              hold={hold}
            />
          ) : (
            <div className="mo-dpill">
              <button type="button" className="mo-dfake" onClick={() => setMode({ m: "reply" })}>
                <Icon name="reply" size={15} />
                <span className="rd-tr">{jeff.draft && !jeff.draft.stale ? "Jeffs Entwurf ansehen" : `Antworten an ${lastIn?.is_me ? replyTo : lastIn?.from_name || replyTo}`}</span>
                <span className="rd-mono rd-i4 mo-kbd">R</span>
              </button>
              {allCc.length > 0 && <IconButton icon="replyAll" label="Allen antworten (A)" onClick={() => setMode({ m: "all" })} />}
              <IconButton icon="forward" label="Weiterleiten (F)" onClick={() => setMode({ m: "forward", msg: list.at(-1)?.id })} />
              {!jeff.draft && <IconButton icon="spark" label={jeff.working.includes("draft") ? "Jeff schreibt …" : "Jeff entwirft eine Antwort"} disabled={jeff.working.includes("draft")} onClick={() => (setMode({ m: "reply" }), void askJeff("draft"))} />}
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Jeff's short read of the thread, kept on the server for every device. */
function JeffSummary({ notes, onAsk }: { notes: JeffNotes; onAsk: () => void }) {
  const busy = notes.working.includes("summary");
  const s = notes.summary;
  if (!s)
    return (
      <div className="mo-jsum empty">
        <LinkButton disabled={busy} onClick={onAsk}>
          <Icon name="spark" size={13} /> {busy ? "Jeff liest den Thread …" : "Von Jeff zusammenfassen lassen"}
        </LinkButton>
      </div>
    );
  return (
    <div className="mo-jsum" aria-busy={busy}>
      <div className="rd-row mo-jsumh">
        <span className="rd-lbl">
          <Icon name="spark" size={12} /> Jeff
        </span>
        {s.stale && <span className="rd-i4">neue Mail seit der Zusammenfassung</span>}
        <span className="rd-sp" />
        <LinkButton disabled={busy} onClick={onAsk}>
          {busy ? "Liest …" : "Neu zusammenfassen"}
        </LinkButton>
      </div>
      <div className="mo-jsumt">
        <Md text={s.text} />
      </div>
    </div>
  );
}

function AreaPick({ looks, area, sender, onPick }: { looks: AreaLook[]; area: string | null; sender: string; onPick: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const a = looks.find((x) => x.id === area);
  const domain = sender.split("@")[1] ?? sender;
  return (
    <div className="mo-anchor" ref={ref}>
      <button type="button" className="rd-tag mo-areatag" onClick={() => setOpen(!open)} aria-expanded={open} data-tip="Bereich nach Absender">
        <i style={{ background: a?.color ?? "var(--ink4)" }} />
        {a?.name ?? "Kein Bereich"}
        <Icon name="down" size={11} />
      </button>
      {open && (
        <Menu className="mo-pop" label="Bereich">
          <p className="rd-i3 mo-popnote">Mail von {/^(gmail|googlemail|gmx|web|outlook|hotmail|icloud|yahoo)\./.test(domain) ? sender : domain} gehört zu:</p>
          {looks.map((x) => (
            <MenuItem key={x.id} aria-checked={x.id === area} onClick={() => (onPick(x.id), setOpen(false))}>
              <i className="mo-adot" style={{ background: x.color }} />
              <span className="rd-sp">{x.name}</span>
              {x.id === area && <Icon name="check" size={13} />}
            </MenuItem>
          ))}
          {area && (
            <MenuItem onClick={() => (onPick(null), setOpen(false))}>
              <span className="rd-sp rd-i3">Keinem Bereich</span>
            </MenuItem>
          )}
        </Menu>
      )}
    </div>
  );
}

/**
 * A designed mail (newsletter, notification) fills the frame in its own canvas colour, so it isn't
 * a cream mail on our white paper: the colour of the outermost wrapper that has one, else of the
 * first wide block (the mail's card, 480px or more). Returns whether the mail is a designed one.
 */
function paintCanvas(d: Document): boolean {
  if (d.querySelector('meta[name="jeff-mail"]')?.getAttribute("content") !== "designed") return false;
  const win = d.defaultView!;
  const bgOf = (e: Element) => {
    const c = win.getComputedStyle(e).backgroundColor;
    return c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c) ? c : null;
  };
  let color = bgOf(d.body);
  for (let e: Element | null = d.body, depth = 0; !color && e && depth < 12; depth++) {
    const kids: HTMLElement[] = ([...e.children] as HTMLElement[]).filter((k) => k.offsetHeight > 0);
    const wide: HTMLElement | undefined = kids.find((k) => k.offsetWidth >= 480);
    if (!wide) break;
    color = bgOf(wide);
    e = wide;
  }
  if (color) d.documentElement.style.background = color;
  return true;
}

function MailFrame({ box, message, source }: { box: string; message: string; source: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(120);
  const [designed, setDesigned] = useState(false);
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    let ro: ResizeObserver | null = null;
    // Height from the mail's own content: the frame is shrunk to 0 for the measurement (same task, no
    // paint), so styles like height:100% or 100vh can't feed the frame's height back into itself.
    // A mail laid out wider than the column (fixed 640–800px tables) is scaled down to fit, like Gmail.
    let last = -1;
    const fit = () => {
      const d = f.contentDocument;
      const el = d?.documentElement;
      if (!el || !d.body) return;
      const keep = f.style.height;
      el.style.zoom = "";
      f.style.height = "0px";
      const wide = el.scrollWidth;
      const tall = el.scrollHeight;
      const room = f.clientWidth;
      const z = wide > room + 4 ? Math.max(0.5, room / wide) : 1;
      if (z < 1) el.style.zoom = String(z);
      const next = Math.min(40_000, Math.max(60, Math.ceil(tall * z) + 2));
      f.style.height = keep;
      if (Math.abs(next - last) <= 2) return;
      last = next;
      f.style.height = next + "px";
      setH(next);
    };
    const onLoad = () => {
      const d = f.contentDocument;
      if (!d?.body) return;
      setDesigned(paintCanvas(d));
      watchFrame(f, source);
      fit();
      ro?.disconnect();
      ro = new ResizeObserver(() => requestAnimationFrame(fit));
      ro.observe(d.body);
      d.addEventListener("load", fit, true);
    };
    f.addEventListener("load", onLoad);
    const outer = new ResizeObserver(() => requestAnimationFrame(fit));
    outer.observe(f);
    return () => (f.removeEventListener("load", onLoad), ro?.disconnect(), outer.disconnect());
  }, [box, message]);
  // Same origin but no scripts: the page can measure the mail; the mail can run nothing.
  return <iframe ref={ref} className={cx("mframe", designed && "designed")} title="Mail" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" src={mailHtmlUrl(box, message)} style={{ height: h }} />;
}

function MailMsg({ box, m, open, onToggle, onForward }: { box: string; m: MailMessage; open: boolean; onToggle: () => void; onForward: () => void }) {
  const [asText, setAsText] = useState(false);
  const name = m.is_me ? "Du" : m.from_name || m.from_addr;
  const files = useMemo(() => m.attachments.filter((a) => a.name && !a.cid), [m.attachments]);
  if (!open)
    return (
      <button type="button" className="mo-mm shut" onClick={onToggle}>
        <Face name={name} />
        <span className="mo-name">{name}</span>
        <span className="rd-tr rd-sp rd-i3">{m.body_text.replace(/\s+/g, " ").slice(0, 160)}</span>
        {m.attachments.some((a) => a.name && !a.cid) && <Icon name="clip" size={12} />}
        <span className="rd-mono rd-i4 mo-t">{shortTime(m.at)}</span>
      </button>
    );
  return (
    <div className="mo-mm open">
      <div className="mo-mmh">
        <button type="button" className="mo-mmh rd-sp" onClick={onToggle}>
          <Face name={name} />
          <span className="rd-col rd-sp" style={{ gap: 1, minWidth: 0 }}>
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
        <IconButton icon="forward" label="Diese Mail weiterleiten" onClick={onForward} />
      </div>
      {!!m.has_html && (
        <div className="mo-view">
          <LinkButton onClick={() => setAsText(!asText)}>{asText ? "Original zeigen" : "Nur Text zeigen"}</LinkButton>
        </div>
      )}
      {m.has_html && !asText ? <MailFrame box={box} message={m.id} source={`${name} · Mail`} /> : <div className="mo-mailtxt" data-quote={`${name} · Mail`}>{m.body_text}</div>}
      {files.length > 0 && (
        <div className="mo-files">
          {files.map((f) => (
            <span key={f.part} className="rd-tag mo-file">
              <a href={mailAttUrl(box, m.id, f.part, true)} target="_blank" rel="noreferrer" data-tip="Öffnen">
                <Icon name="clip" size={12} /> {f.name} <span className="rd-i4">{fileSize(f.size)}</span>
              </a>
              <a className="mo-dl" href={mailAttUrl(box, m.id, f.part)} download={f.name} aria-label={`${f.name} herunterladen`} data-tip="Herunterladen">
                <Icon name="download" size={12} />
              </a>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const readFile = (f: File) =>
  new Promise<OutFile>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ name: f.name, mime: f.type || "application/octet-stream", data: String(r.result).split(",")[1] ?? "" });
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });

/**
 * Alex's mail: new, reply, reply all or forward, as one floating card docked at the bottom of the
 * reading pane (like Jeff's session composer), so the mail stays readable above it. Jeff can fill the
 * text (a draft he writes on the server); nothing goes out without Alex's click, held 8 s.
 */
export function Composer(p: {
  boxes: MailBox[]; box: string; place: string; mode: Mode | "new"; modes?: Mode[]; onMode?: (m: Mode) => void;
  subject?: string; to: string; cc: string; thread?: string; fwd?: MailMessage; draft?: JeffNote; drafting?: boolean;
  onJeff?: (hint: string) => Promise<JeffNotes | null>; onDropDraft?: () => void; onClose: () => void; hold: HoldFn;
}) {
  const key = `jeff.compose.${p.place}.${p.mode}`;
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") as { to: string; cc: string; bcc: string; subject: string; body: string } | null;
    } catch {
      return null;
    }
  })();
  const [box, setBox] = useState(p.box);
  const [to, setTo] = useState(saved?.to || p.to);
  const [cc, setCc] = useState(saved?.cc ?? p.cc);
  const [bcc, setBcc] = useState(saved?.bcc ?? "");
  const [showCc, setShowCc] = useState(!!(saved?.cc || saved?.bcc));
  const [subject, setSubject] = useState(saved?.subject ?? (p.mode === "forward" ? (/^(fwd?|wg):/i.test(p.fwd?.subject ?? "") ? p.fwd!.subject : `Fwd: ${p.fwd?.subject ?? p.subject ?? ""}`) : ""));
  const [body, setBody] = useState(saved?.body ?? "");
  const [files, setFiles] = useState<OutFile[]>([]);
  const [fwdFiles, setFwdFiles] = useState(true);
  const [ask, setAsk] = useState(false);
  const [hint, setHint] = useState("");
  const [usedDraft, setUsedDraft] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    requestAnimationFrame(() => ((p.mode === "forward" || p.mode === "new") && !to ? toRef.current : ta.current)?.focus());
  }, []);
  useEffect(() => {
    if (body.trim() || (p.mode === "new" && (to.trim() || subject.trim()))) localStorage.setItem(key, JSON.stringify({ to, cc, bcc, subject, body }));
    else localStorage.removeItem(key);
  }, [to, cc, bcc, subject, body]);
  // Jeff's draft lands in an empty composer by itself; over Alex's own text only on "Übernehmen".
  useEffect(() => {
    if (p.draft && !p.draft.stale && p.draft.at !== usedDraft && !body.trim()) (setBody(p.draft.text), setUsedDraft(p.draft.at));
  }, [p.draft?.at]);
  useEffect(() => {
    const f = (e: Event) => {
      const h = (e as CustomEvent<{ place: string; text: string }>).detail;
      if (h.place === p.place) setBody(h.text);
    };
    window.addEventListener("rd-mo-restore", f);
    return () => window.removeEventListener("rd-mo-restore", f);
  }, [p.place]);

  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const valid = (s: string) => list(s).every(okAddr);
  const fwdHas = (p.fwd?.attachments ?? []).filter((a) => a.name && !a.cid);
  const needSubject = p.mode === "new" || p.mode === "forward";
  const ok = list(to).length > 0 && valid(to) && valid(cc) && valid(bcc) && (!needSubject || subject.trim()) && (body.trim() || p.mode === "forward");
  const size = files.reduce((n, f) => n + f.data.length * 0.75, 0);
  const fromEmail = p.boxes.find((b) => b.id === box)?.email ?? "";
  const LABEL: Record<Mode, string> = { reply: "Antworten", all: "Allen antworten", forward: "Weiterleiten" };
  const offer = p.draft && p.draft.at !== usedDraft;

  const send = () => {
    if (!ok) return;
    const text = body.trim();
    const m: SendMail = {
      to: to.trim(), cc: cc.trim(), bcc: bcc.trim(), body: text, files,
      ...(needSubject ? { subject: subject.trim() } : {}),
      ...(p.mode === "reply" || p.mode === "all" ? { reply: { thread: p.thread!, all: p.mode === "all" } } : {}),
      ...(p.mode === "forward" && p.fwd ? { forward: { thread: p.thread!, message: p.fwd.id, files: fwdFiles } } : {}),
    };
    localStorage.removeItem(key);
    p.hold({ label: `${p.mode === "forward" ? "Weiterleitung" : p.mode === "new" ? "Mail" : "Antwort"} an ${list(to).join(", ")} wird gesendet`, place: p.place, text: text || "(nur weitergeleitet)", run: () => mailSend(box, m) });
    p.onClose();
  };
  const discard = () => (localStorage.removeItem(key), p.onClose());
  const addFiles = async (l: FileList | null) => {
    if (!l) return;
    const got = await Promise.all([...l].map(readFile));
    setFiles((f) => [...f, ...got]);
  };
  const jeffGo = () => {
    if (!p.onJeff || p.drafting) return;
    setUsedDraft(null);
    void p.onJeff(hint).then(() => (setAsk(false), setHint("")));
  };

  return (
    <div
      className="mo-card"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => (e.preventDefault(), void addFiles(e.dataTransfer.files))}
      onKeyDown={(e) => {
        if (e.key === "Escape") (e.preventDefault(), p.onClose());
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.preventDefault(), send());
      }}
    >
      <div className="rd-row mo-chead">
        {p.mode === "new" ? (
          <span className="mo-ctitle">Neue Mail</span>
        ) : (
          <div className="mo-cmodes" role="tablist" aria-label="Art">
            {(p.modes ?? [p.mode]).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={m === p.mode} className={cx(m === p.mode && "on")} onClick={() => m !== p.mode && p.onMode?.(m)}>
                {LABEL[m]}
              </button>
            ))}
          </div>
        )}
        <span className="rd-sp" />
        <IconButton icon="down" label="Einklappen (Esc), Entwurf bleibt" onClick={p.onClose} />
      </div>
      <div className="mo-cfields">
        {p.mode === "new" && p.boxes.length > 1 && (
          <label className="mo-cf">
            <span>Von</span>
            <select value={box} onChange={(e) => setBox(e.target.value)} aria-label="Absender">
              {p.boxes.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.email}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="mo-cf">
          <span>An</span>
          <input ref={toRef} value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} aria-label="Empfänger" aria-invalid={!!to.trim() && !valid(to)} placeholder="name@firma.de" />
          {!showCc && (
            <button type="button" className="mo-cclink" onClick={() => setShowCc(true)}>
              Cc Bcc
            </button>
          )}
        </label>
        {showCc && (
          <>
            <label className="mo-cf">
              <span>Cc</span>
              <input value={cc} onChange={(e) => setCc(e.target.value)} spellCheck={false} aria-label="Cc" aria-invalid={!valid(cc)} />
            </label>
            <label className="mo-cf">
              <span>Bcc</span>
              <input value={bcc} onChange={(e) => setBcc(e.target.value)} spellCheck={false} aria-label="Bcc" aria-invalid={!valid(bcc)} />
            </label>
          </>
        )}
        {needSubject && (
          <label className="mo-cf">
            <span>Betreff</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Betreff" />
          </label>
        )}
      </div>
      {offer && (
        <div className="rd-row mo-coffer">
          <Icon name="spark" size={13} />
          <span className="rd-sp">{p.draft!.stale ? "Jeffs Entwurf ist älter als die neueste Mail." : "Jeff hat einen Entwurf."}</span>
          <LinkButton onClick={() => (setBody(p.draft!.text), setUsedDraft(p.draft!.at))}>Übernehmen</LinkButton>
          <LinkButton onClick={p.onDropDraft}>Verwerfen</LinkButton>
        </div>
      )}
      <textarea
        ref={ta}
        className="mo-cbody"
        value={body}
        placeholder={p.drafting ? "Jeff schreibt einen Entwurf …" : p.mode === "forward" ? "Ein paar Worte dazu (optional)" : "Schreiben …"}
        aria-label="Text"
        aria-busy={p.drafting}
        readOnly={p.drafting}
        onChange={(e) => setBody(e.target.value)}
      />
      {(files.length > 0 || (p.mode === "forward" && fwdHas.length > 0)) && (
        <div className="mo-cfiles">
          {p.mode === "forward" && fwdHas.length > 0 && (
            <label className="rd-tag mo-file mo-chk">
              <input type="checkbox" checked={fwdFiles} onChange={(e) => setFwdFiles(e.target.checked)} /> {fwdHas.length === 1 ? fwdHas[0].name : `${fwdHas.length} Anhänge`} mitsenden
            </label>
          )}
          {files.map((f, i) => (
            <span key={i} className="rd-tag mo-file">
              <Icon name="clip" size={12} /> {f.name} <span className="rd-i4">{fileSize(f.data.length * 0.75)}</span>
              <button type="button" className="mo-dl" aria-label={`${f.name} entfernen`} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}>
                <Icon name="x" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {ask && p.onJeff && (
        <div className="rd-row mo-cask">
          <Icon name="spark" size={13} />
          <input autoFocus value={hint} onChange={(e) => setHint(e.target.value)} placeholder="Was soll Jeff schreiben? Leer lassen, dann entscheidet er." aria-label="Vorgabe für Jeff" onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), jeffGo()) : e.key === "Escape" && (e.stopPropagation(), setAsk(false)))} />
          <Button size="sm" variant="quiet" disabled={p.drafting} onClick={jeffGo}>
            {p.drafting ? "Schreibt …" : "Los"}
          </Button>
        </div>
      )}
      <div className="rd-row mo-cfoot">
        <Button variant="primary" size="sm" disabled={!ok || size > 20e6} onClick={send} tip="⌘↩">
          Senden
        </Button>
        <IconButton icon="clip" label="Datei anhängen" onClick={() => pick.current?.click()} />
        <input ref={pick} type="file" multiple hidden onChange={(e) => (void addFiles(e.target.files), (e.target.value = ""))} />
        {p.onJeff && <IconButton icon="spark" label={p.drafting ? "Jeff schreibt …" : "Jeff entwirft"} on={ask} disabled={p.drafting} onClick={() => setAsk(!ask)} />}
        <span className="rd-sp" />
        {size > 20e6 ? <span className="mo-err">Anhänge über 20 MB</span> : <span className="rd-i4 mo-cfrom rd-tr">{p.mode === "reply" || p.mode === "all" ? "Verlauf wird zitiert · " : ""}von {fromEmail}</span>}
        <IconButton icon="trash" label="Entwurf verwerfen" onClick={discard} />
      </div>
    </div>
  );
}
