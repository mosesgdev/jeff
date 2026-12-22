// Channels and DMs as Buzz Desktop offers them (docs/buzz-parity.md, Phase 3 "Kanäle"): new channel
// (CreateChannelDialog.tsx), new message to people (NewMessage.tsx, RecipientPicker.tsx), open channels to join
// (ChannelJoinNotice.tsx, usePublicChannelSearch.ts), the channel menu with details, leave and archive
// (ChannelHeaderMenu.tsx, ChannelLifecycleDialog.tsx, ChannelSettingsPanel.tsx). Every write goes out as Alex on
// his click (server/buzz/channels.ts); leave and archive ask first, with Buzz's words.
import { useEffect, useMemo, useRef, useState } from "react";
import { buzzCreateChannel, buzzDetails, buzzDirectory, buzzEditDetails, buzzLifecycle, buzzOpenChannels, buzzOpenDm, buzzSend, type BuzzChannel, type BuzzDetails, type BuzzDirPerson } from "../../lib/buzz.ts";
import { Button, Icon, IconButton, Menu, MenuItem, Switch, cx, useDismiss } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { deFormat } from "../../lib/dates.ts";

type Ch = BuzzChannel & { c: string };
const PRIVATE_PREF = "jeff.buzz.newPrivate";

export function Dialog({ title, desc, onClose, busy, children, wide }: { title: string; desc?: string; onClose: () => void; busy?: boolean; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(!busy, onClose, ref);
  const id = useMemo(() => "bz-d-" + Math.random().toString(36).slice(2, 8), []);
  return (
    <div className="bz-dlg-scrim">
      <div className={cx("bz-dlg rd-pop", wide && "wide")} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <h3 id={id} className="bz-dlg-h">
          {title}
        </h3>
        {desc && <p className="bz-dlg-d">{desc}</p>}
        {children}
      </div>
    </div>
  );
}
const Err = ({ err }: { err: string | null }) =>
  err ? (
    <p className="bz-dlg-err" role="alert">
      {err}
    </p>
  ) : null;
const msg = (e: unknown) => String((e as Error)?.message ?? e);

/** "Neu" beside the search (Buzz's New button): new channel, new message, open channels. */
export function NewButton({ c, groups, chans, me, onOpen, setNote }: { c: string | null; groups: boolean; chans: Ch[]; me: string | null; onOpen: (c: string, id: string) => void; setNote: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [dlg, setDlg] = useState<null | "channel" | "message" | "browse">(null);
  const ref = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  if (!c) return null;
  const pick = (d: typeof dlg) => (setOpen(false), setDlg(d));
  return (
    <span className="bz-neww" ref={ref}>
      <IconButton icon="plus" round label="Neu" on={open} aria-haspopup="menu" aria-expanded={open} className="bz-newb" onClick={() => setOpen(!open)} />
      {open && (
        <Menu label="Neu" className="bz-newm">
          {groups && (
            <MenuItem onClick={() => pick("channel")}>
              <Icon name="hash" size={14} />
              <span className="rd-sp">Neuer Kanal …</span>
            </MenuItem>
          )}
          <MenuItem onClick={() => pick("message")}>
            <Icon name="talk" size={14} />
            <span className="rd-sp">Neue Nachricht …</span>
          </MenuItem>
          <MenuItem onClick={() => pick("browse")}>
            <Icon name="search" size={14} />
            <span className="rd-sp">Kanäle durchsuchen …</span>
          </MenuItem>
        </Menu>
      )}
      {dlg === "channel" && <CreateChannelDialog c={c} onClose={() => setDlg(null)} onDone={(id) => onOpen(c, id)} setNote={setNote} />}
      {dlg === "message" && <NewMessageDialog c={c} chans={chans} me={me} onClose={() => setDlg(null)} onOpen={(id) => onOpen(c, id)} />}
      {dlg === "browse" && <BrowseChannelsDialog c={c} onClose={() => setDlg(null)} onOpen={(id) => onOpen(c, id)} setNote={setNote} />}
    </span>
  );
}

/** Buzz CreateChannelDialog: name, description, private (the switch starts where Alex left it). */
export function CreateChannelDialog({ c, onClose, onDone, setNote }: { c: string; onClose: () => void; onDone: (id: string) => void; setNote: (t: string) => void }) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [priv, setPriv] = useState(() => localStorage.getItem(PRIVATE_PREF) === "on");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const clean = name.replace(/^[#\s]+|\s+$/g, "");
  const ok = [...clean].length >= 1 && [...clean].length <= 120 && [...about.trim()].length <= 1000;
  const go = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    try {
      localStorage.setItem(PRIVATE_PREF, priv ? "on" : "off");
      const { id } = await buzzCreateChannel(c, { name: clean, about, priv });
      setNote(`#${clean} ist angelegt.`);
      onClose();
      onDone(id);
    } catch (e) {
      setErr(msg(e) || "Der Kanal ließ sich nicht anlegen.");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Neuer Kanal" onClose={onClose} busy={busy}>
      <label className="bz-dlg-l">
        Name
        <input autoFocus className="bz-dlg-q" value={name} maxLength={140} onChange={(e) => setName(e.target.value)} placeholder="z. B. projekt-nord" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), go())} />
      </label>
      <label className="bz-dlg-l">
        Beschreibung
        <textarea className="bz-dlg-note" rows={2} value={about} maxLength={1000} onChange={(e) => setAbout(e.target.value)} placeholder="Wofür der Kanal da ist (optional)" />
      </label>
      <div className="bz-dlg-sw">
        <Switch on={priv} onChange={setPriv} label="Privat" />
        <span className="bz-dlg-d">{priv ? "Nur Mitglieder sehen den Kanal." : "Alle in der Community sehen den Kanal mit seinem ganzen Verlauf."}</span>
      </div>
      <Err err={err} />
      <div className="bz-dlg-f">
        <Button size="sm" onClick={onClose} disabled={busy}>
          Abbrechen
        </Button>
        <Button size="sm" variant="primary" onClick={go} disabled={!ok || busy}>
          {busy ? "Legt an …" : "Kanal anlegen"}
        </Button>
      </div>
    </Dialog>
  );
}

/** Buzz NewMessage: up to 8 people; an existing DM with exactly them opens, otherwise the first message opens one. */
export function NewMessageDialog({ c, chans, me, to: initial = [], onClose, onOpen }: { c: string; chans: Ch[]; me: string | null; to?: BuzzDirPerson[]; onClose: () => void; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [to, setTo] = useState<BuzzDirPerson[]>(initial);
  const [found, setFound] = useState<BuzzDirPerson[]>([]);
  // Buzz NewMessage: a draft per set of recipients, kept on this device; the same people bring it back.
  const draftKey = to.length ? `jeff.buzz.dmdraft:${c}:${to.map((p) => p.pubkey).sort().join(",")}` : null;
  const stored = (k: string | null) => (k ? (localStorage.getItem(k) ?? "") : "");
  const [text, setTextState] = useState(() => stored(draftKey));
  const [shown, setShown] = useState(draftKey);
  if (shown !== draftKey) (setShown(draftKey), setTextState(stored(draftKey)));
  const setText = (v: string) => {
    setTextState(v);
    if (draftKey) v.trim() ? localStorage.setItem(draftKey, v) : localStorage.removeItem(draftKey);
  };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => buzzDirectory(c, q).then((r) => live && setFound(r.people), () => live && setErr("Personen ließen sich nicht laden.")), q ? 200 : 0);
    return () => ((live = false), clearTimeout(t));
  }, [c, q]);
  const opts = found.filter((p) => !to.some((x) => x.pubkey === p.pubkey)).slice(0, 8);
  // Buzz sameDirectMessage: with two or more people only the people count, agents aside.
  const existing = useMemo(() => {
    if (!to.length || !me) return null;
    const want = [me, ...to.map((p) => p.pubkey)].sort().join();
    return chans.filter((x) => x.c === c && x.dm && x.member && !x.archived).sort((a, b) => b.lastAt - a.lastAt).find((x) => [...(x.members ?? [])].sort().join() === want) ?? null;
  }, [to, chans, c, me]);
  const send = async () => {
    if (!to.length || busy) return;
    if (existing && !text.trim()) return (onClose(), onOpen(existing.id));
    if (!text.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const id = existing?.id ?? (await buzzOpenDm(c, to.map((p) => p.pubkey))).id;
      await buzzSend(c, id, text);
      if (draftKey) localStorage.removeItem(draftKey);
      onClose();
      onOpen(id);
    } catch (e) {
      setErr(msg(e) || "Die Unterhaltung ließ sich nicht öffnen. Versuch es nochmal.");
      setBusy(false);
    }
  };
  const names = to.map((p) => p.name).join(", ");
  return (
    <Dialog title={to.length ? `Nachricht an ${names}` : "Neue Nachricht"} onClose={onClose} busy={busy}>
      <div className="bz-dlg-to">
        <span>An</span>
        {to.map((p) => (
          <button key={p.pubkey} type="button" className="bz-dlg-chip" onClick={() => setTo(to.filter((x) => x !== p))} aria-label={`${p.name} entfernen`}>
            <BuzzFace name={p.name} picture={p.picture} bot={p.bot} size={16} />
            {p.name}
            <Icon name="x" size={12} />
          </button>
        ))}
      </div>
      {to.length < 8 ? (
        <div className="bz-dlg-pick">
          <input autoFocus className="bz-dlg-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={to.length ? "Weitere Person hinzufügen …" : "Person suchen …"} aria-label="Person suchen" onKeyDown={(e) => e.key === "Enter" && opts[0] && (e.preventDefault(), setTo([...to, opts[0]]), setQ(""))} />
          <ul className="bz-dlg-opts" role="listbox" aria-label="Personen">
            {opts.map((p) => (
              <li key={p.pubkey} role="option" aria-selected={false}>
                <button type="button" onClick={() => (setTo([...to, p]), setQ(""))}>
                  <BuzzFace name={p.name} picture={p.picture} bot={p.bot} size={18} />
                  <span className="rd-tr rd-sp">{p.name}</span>
                  {p.bot && <span className="bz-meta">Agent</span>}
                </button>
              </li>
            ))}
            {!opts.length && <li className="bz-dlg-none">Keine passende Person.</li>}
          </ul>
        </div>
      ) : (
        <p className="bz-dlg-d">Eine Nachricht geht an höchstens 8 Personen.</p>
      )}
      {to.length > 0 && <textarea className="bz-dlg-note" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={existing ? `Nachricht (leer lassen, um die Unterhaltung zu öffnen)` : "Nachricht"} aria-label="Nachricht" />}
      {to.length > 0 && !existing && <p className="bz-dlg-d">Die Unterhaltung entsteht mit der ersten Nachricht, wie in Buzz.</p>}
      <Err err={err} />
      <div className="bz-dlg-f">
        <Button size="sm" onClick={onClose} disabled={busy}>
          Abbrechen
        </Button>
        <Button size="sm" variant="primary" onClick={send} disabled={!to.length || busy || (!existing && !text.trim())}>
          {busy ? "Sendet …" : existing && !text.trim() ? "Unterhaltung öffnen" : "Senden"}
        </Button>
      </div>
    </Dialog>
  );
}

/** Open channels Alex is not in (Buzz usePublicChannelSearch: by name), each with "Beitreten". */
export function BrowseChannelsDialog({ c, onClose, onOpen, setNote }: { c: string; onClose: () => void; onOpen: (id: string) => void; setNote: (t: string) => void }) {
  const [all, setAll] = useState<{ id: string; name: string; about?: string; members: number }[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => void buzzOpenChannels(c).then((r) => setAll(r.channels), (e) => setErr(msg(e))), [c]);
  const k = q.trim().toLowerCase().replace(/^#/, "");
  const list = (all ?? []).filter((x) => !k || x.name.toLowerCase().includes(k)).sort((a, b) => Number(!a.name.toLowerCase().startsWith(k)) - Number(!b.name.toLowerCase().startsWith(k)) || a.name.localeCompare(b.name, "de"));
  const join = async (id: string, name: string) => {
    setBusy(id);
    setErr(null);
    try {
      await buzzLifecycle(c, id, "join");
      setNote(`Du bist jetzt in #${name}.`);
      onClose();
      onOpen(id);
    } catch (e) {
      setErr(msg(e));
      setBusy(null);
    }
  };
  return (
    <Dialog title="Kanäle durchsuchen" desc="Offene Kanäle der Community, in denen du noch nicht bist." onClose={onClose} busy={!!busy} wide>
      <input autoFocus className="bz-dlg-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kanal suchen" aria-label="Kanal suchen" />
      <ul className="bz-jl" aria-label="Offene Kanäle">
        {list.map((x) => (
          <li key={x.id} className="bz-jr">
            <span className="bz-hash" aria-hidden="true">
              #
            </span>
            <span className="rd-col rd-sp">
              <span className="rd-tr bz-jr-n">{x.name}</span>
              <span className="rd-tr bz-meta">{[x.about, `${x.members} ${x.members === 1 ? "Mitglied" : "Mitglieder"}`].filter(Boolean).join(" · ")}</span>
            </span>
            <Button size="sm" onClick={() => join(x.id, x.name)} disabled={!!busy}>
              {busy === x.id ? "Tritt bei …" : "Beitreten"}
            </Button>
          </li>
        ))}
        {all && !list.length && <li className="bz-dlg-none">{k ? "Kein offener Kanal mit diesem Namen." : "Du bist schon in jedem offenen Kanal."}</li>}
      </ul>
      <Err err={err} />
      <div className="bz-dlg-f">
        <Button size="sm" onClick={onClose} disabled={!!busy}>
          Schließen
        </Button>
      </div>
    </Dialog>
  );
}

type Verb = "leave" | "archive" | "unarchive";
const VERB: Record<Verb, { title: string; button: string; done: string }> = {
  leave: { title: "Kanal verlassen", button: "Kanal verlassen", done: "Kanal verlassen" },
  archive: { title: "Kanal archivieren", button: "Kanal archivieren", done: "Kanal archiviert" },
  unarchive: { title: "Archivierung aufheben", button: "Archivierung aufheben", done: "Archivierung aufgehoben" },
};
/** Buzz ChannelLifecycleDialog's words, in German. */
const verbText = (v: Verb, priv: boolean) =>
  v === "archive"
    ? "Der Kanal wird für alle archiviert und verschwindet aus der Seitenleiste. Die Nachrichten bleiben. Über die Suche findest du ihn wieder und kannst die Archivierung aufheben."
    : v === "unarchive"
      ? "Der Kanal kommt für alle zurück in die Seitenleiste. Mitglieder können wieder schreiben."
      : priv
        ? "Du verlässt den Kanal, er verschwindet aus deiner Seitenleiste. In einen privaten Kanal kommst du nur mit einer neuen Einladung zurück."
        : "Du verlässt den Kanal, er verschwindet aus deiner Seitenleiste.";

/** The channel header's ••• (Buzz ChannelHeaderMenu): details, leave, archive; what Alex may do, read fresh. */
export function ChannelMenu({ ch, onLeft, onCanvas, setNote }: { ch: Ch; onLeft: () => void; onCanvas?: () => void; setNote: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<BuzzDetails | null>(null);
  const [dlg, setDlg] = useState<null | "details" | Verb>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  useEffect(() => {
    if (open) void buzzDetails(ch.c, ch.id).then(setD, () => setD(null));
  }, [open, ch.c, ch.id]);
  if (ch.dm) return null;
  const pick = (x: typeof dlg) => (setOpen(false), setDlg(x));
  return (
    <span className="bz-neww" ref={ref}>
      <IconButton icon="dots" size={16} label="Kanalaktionen" on={open} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu label="Kanalaktionen" className="bz-newm end">
          <MenuItem onClick={() => pick("details")}>
            <Icon name="info" size={14} />
            <span className="rd-sp">Kanaldetails</span>
          </MenuItem>
          {/* Buzz channelMenu "View canvas": opens the Canvas also when the channel has none yet. */}
          {onCanvas && (
            <MenuItem onClick={() => (setOpen(false), onCanvas())}>
              <Icon name="doc" size={14} />
              <span className="rd-sp">Canvas ansehen</span>
            </MenuItem>
          )}
          {d?.canArchive && (
            <MenuItem onClick={() => pick(d.archived ? "unarchive" : "archive")}>
              <Icon name="archive" size={14} />
              <span className="rd-sp">{d.archived ? "Archivierung aufheben …" : "Kanal archivieren …"}</span>
            </MenuItem>
          )}
          {ch.member && (
            <MenuItem onClick={() => pick("leave")} disabled={!!d && !d.canLeave} title={d && !d.canLeave ? "Gib zuerst die Inhaberschaft ab, in Buzz." : undefined}>
              <Icon name="leave" size={14} />
              <span className="rd-sp">Kanal verlassen …</span>
            </MenuItem>
          )}
        </Menu>
      )}
      {dlg === "details" && <DetailsDialog ch={ch} onClose={() => setDlg(null)} setNote={setNote} />}
      {dlg && dlg !== "details" && <ConfirmDialog ch={ch} verb={dlg} onClose={() => setDlg(null)} onDone={() => (dlg === "leave" || dlg === "archive") && onLeft()} setNote={setNote} />}
    </span>
  );
}

function ConfirmDialog({ ch, verb, onClose, onDone, setNote }: { ch: Ch; verb: Verb; onClose: () => void; onDone: () => void; setNote: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await buzzLifecycle(ch.c, ch.id, verb);
      setNote(`${VERB[verb].done}: #${ch.name}`);
      onClose();
      onDone();
    } catch (e) {
      setErr(msg(e) || `${VERB[verb].title} hat nicht geklappt.`);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`${VERB[verb].title}: #${ch.name}`} desc={verbText(verb, ch.priv)} onClose={onClose} busy={busy}>
      <Err err={err} />
      <div className="bz-dlg-f">
        <Button size="sm" onClick={onClose} disabled={busy}>
          Abbrechen
        </Button>
        <Button size="sm" variant="primary" onClick={go} disabled={busy}>
          {busy ? "Einen Moment …" : VERB[verb].button}
        </Button>
      </div>
    </Dialog>
  );
}

/** Buzz ChannelSettingsPanel: name, description, access, archived, created, members, id; owners and admins edit. */
function DetailsDialog({ ch, onClose, setNote }: { ch: Ch; onClose: () => void; setNote: (t: string) => void }) {
  const [d, setD] = useState<BuzzDetails | null>(null);
  const [edit, setEdit] = useState<{ name: string; about: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => void buzzDetails(ch.c, ch.id).then(setD, (e) => setErr(msg(e))), [ch.c, ch.id]);
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setErr(null);
    try {
      await buzzEditDetails(ch.c, ch.id, edit);
      setNote("Kanaldetails gespeichert.");
      setD(await buzzDetails(ch.c, ch.id));
      setEdit(null);
    } catch (e) {
      setErr(msg(e));
    }
    setBusy(false);
  };
  const sub = d ? [d.priv ? "Privat" : "Öffentlich", d.archived && "Archiviert", d.created && `Angelegt am ${deFormat(new Date(d.created * 1000), { day: "numeric", month: "long", year: "numeric" })}`].filter(Boolean).join(" · ") : "";
  return (
    <Dialog title={edit ? "Kanaldetails bearbeiten" : `#${d?.name ?? ch.name}`} desc={edit ? undefined : sub} onClose={onClose} busy={busy}>
      {edit ? (
        <>
          <label className="bz-dlg-l">
            Name
            <input autoFocus className="bz-dlg-q" value={edit.name} maxLength={140} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </label>
          <label className="bz-dlg-l">
            Beschreibung
            <textarea className="bz-dlg-note" rows={3} value={edit.about} maxLength={1000} onChange={(e) => setEdit({ ...edit, about: e.target.value })} />
          </label>
        </>
      ) : (
        d && (
          <dl className="bz-det">
            <dt>Beschreibung</dt>
            <dd>{d.about || <span className="bz-meta">Keine Beschreibung</span>}</dd>
            <dt>Mitglieder</dt>
            <dd className="rd-num">{d.members.length}</dd>
            <dt>Zugang</dt>
            <dd>{d.priv ? "Privat: nur wer hinzugefügt wird" : "Öffentlich: alle in der Community können mitschreiben"}</dd>
            <dt>Deine Rolle</dt>
            <dd>{d.role === "owner" ? "Inhaber" : d.role === "admin" ? "Admin" : d.role ? "Mitglied" : "Nicht im Kanal"}</dd>
            <dt>Kanal-ID</dt>
            <dd className="bz-det-id">{d.id}</dd>
          </dl>
        )
      )}
      <Err err={err} />
      <div className="bz-dlg-f">
        {edit ? (
          <>
            <Button size="sm" onClick={() => setEdit(null)} disabled={busy}>
              Abbrechen
            </Button>
            <Button size="sm" variant="primary" onClick={save} disabled={busy || !edit.name.replace(/^[#\s]+|\s+$/g, "")}>
              {busy ? "Speichert …" : "Änderungen speichern"}
            </Button>
          </>
        ) : (
          <>
            {d?.canEdit && (
              <Button size="sm" onClick={() => setEdit({ name: d.name, about: d.about })}>
                Bearbeiten
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={onClose}>
              Fertig
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Instead of the composer: an archived channel is read only; an open one Alex is not in offers "Beitreten". */
export function ChannelBar({ ch, setNote }: { ch: Ch; setNote: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (ch.archived)
    return (
      <p className="bz-chbar" role="status">
        <Icon name="archive" size={14} />
        Dieser Kanal ist archiviert und nur lesbar.
      </p>
    );
  if (ch.member || ch.dm || ch.priv) return null;
  return (
    <p className="bz-chbar" role="status">
      <span className="rd-sp">Tritt dem Kanal bei, um zu schreiben.</span>
      <Button
        size="sm"
        variant="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await buzzLifecycle(ch.c, ch.id, "join");
            setNote(`Du bist jetzt in #${ch.name}.`);
          } catch (e) {
            setNote(msg(e));
          }
          setBusy(false);
        }}
      >
        {busy ? "Tritt bei …" : "Beitreten"}
      </Button>
    </p>
  );
}
