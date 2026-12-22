// Message actions after Buzz Desktop (docs/buzz-parity.md, Phase 2): the forwarded-message card
// (ForwardedMessage.tsx), the forward dialog (ForwardMessage.tsx) and the pinned messages (pins-panel.tsx).
// Every write here is one click of Alex's on the exact text shown: the forward dialog shows the note and the
// copy before "Weiterleiten an …".
import { useEffect, useMemo, useRef, useState } from "react";
import { buzzForward, buzzPin, buzzPins, type BuzzChannel, type BuzzMsg, type BuzzPerson } from "../../lib/buzz.ts";
import { Button, Icon, IconButton, cx, useDismiss } from "../ui.tsx";
import { BuzzMd } from "./BuzzMd.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { hhmm } from "./shared.tsx";
import { deFormat } from "../../lib/dates.ts";

type Ch = BuzzChannel & { c: string };
const when = (at: number) => deFormat(new Date(at * 1000), { day: "numeric", month: "short" }) + ", " + hhmm(at * 1000);

/** Buzz ForwardedMessage: "Weitergeleitet", the original's face, name, time and place, its text (long ones fold),
 *  and a way to the original when it is in a conversation Jeff can open. */
export function ForwardCard({ f, people, me, onOpen, mentions, preview }: { f: NonNullable<BuzzMsg["forward"]>; people: Record<string, BuzzPerson>; me: string | null; onOpen?: () => void; /** the original's p tags, when Jeff has it */ mentions?: readonly string[]; /** in the forward dialog: no way to the original */ preview?: boolean }) {
  const [more, setMore] = useState(false);
  const long = f.text.length > 400 || f.text.split("\n").length > 8;
  const name = f.workflow ? `Workflow · ${f.name}` : (people[f.author]?.name ?? f.name);
  const place = f.chName === undefined ? "Privates Gespräch" : f.chDm ? "Direktnachricht" : `#${f.chName}`;
  return (
    <section className="bz-fwd" aria-label={`Weitergeleitet von ${name}`}>
      <span className="bz-fwd-l">
        <Icon name="forward" size={12} />
        Weitergeleitet
      </span>
      <div className="bz-fwd-h">
        <BuzzFace name={name} picture={f.picture ?? people[f.author]?.picture} bot={people[f.author]?.bot} size={20} />
        <span className="bz-fwd-n">{name}</span>
        <span className="bz-fwd-m rd-num">{when(f.at)}</span>
        <span className="bz-fwd-m">
          {f.chName === undefined && <Icon name="key" size={11} />}
          {place}
        </span>
      </div>
      <div className={cx("bz-fwd-t mo-text md", long && !more && "fold")}>
        <BuzzMd text={f.text} mentions={mentions} people={people} me={me} />
      </div>
      {(long || !preview) && <div className="bz-fwd-f">
        {long && (
          <button type="button" className="bz-fwd-a" onClick={() => setMore(!more)}>
            {more ? "Weniger anzeigen" : "Ganze Nachricht anzeigen"}
          </button>
        )}
        {preview ? null : onOpen ? (
          <button type="button" className="bz-fwd-a" onClick={onOpen}>
            Original öffnen
          </button>
        ) : (
          <span className="bz-fwd-m">Original nicht erreichbar</span>
        )}
      </div>}
    </section>
  );
}

/** Buzz pins panel, as a popover under the header's pin button: newest pin first; each card goes to its message
 *  or is unpinned there. */
export function PinsPop({ c, ch, dm, people, me, onGo, onClose, setNote }: { c: string; ch: string; dm: boolean; people: Record<string, BuzzPerson>; me: string | null; onGo: (m: BuzzMsg) => void; onClose: () => void; setNote: (t: string) => void }) {
  const [list, setList] = useState<BuzzMsg[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, ref);
  const load = () => buzzPins(c, ch).then((d) => (setList(d.messages), setErr(null)), (e) => setErr(String(e.message ?? e)));
  useEffect(() => void load(), [c, ch]);
  const unpin = (m: BuzzMsg) => {
    setList((l) => l?.filter((x) => x.id !== m.id) ?? l);
    buzzPin(c, m.id, false).then(
      () => setNote(dm ? "Von der Unterhaltung gelöst." : "Vom Kanal gelöst."),
      (e) => (setNote(`Lösen ging nicht: ${e.message ?? e}`), load()),
    );
  };
  return (
    <div className="bz-pins rd-pop" role="dialog" aria-label="Angeheftete Nachrichten" ref={ref}>
      <h3 className="bz-pins-h">Angeheftet</h3>
      {err ? (
        <div className="bz-pins-e">
          <p>Angeheftete Nachrichten ließen sich nicht laden.</p>
          <Button size="sm" onClick={load}>
            Erneut versuchen
          </Button>
        </div>
      ) : !list ? (
        <p className="bz-pins-e">Lade …</p>
      ) : !list.length ? (
        <div className="bz-pins-e">
          <p className="bz-pins-t">Keine angehefteten Nachrichten</p>
          <p>Hefte eine Nachricht über ihr Menü ⋯ an, damit sie hier bleibt.</p>
        </div>
      ) : (
        <ul className="bz-pins-l">
          {list.map((m) => (
            <li key={m.id} className="bz-pin">
              <div className="bz-pin-h">
                <BuzzFace name={m.from} picture={m.picture} bot={m.bot} size={20} />
                <span className="bz-fwd-n">{m.from}</span>
                <span className="bz-fwd-m rd-num">{when(m.at)}</span>
                <span className="rd-sp" />
                <IconButton icon="right" label="Zur Nachricht" onClick={() => onGo(m)} />
                <IconButton icon="x" label={dm ? "Von der Unterhaltung lösen" : "Vom Kanal lösen"} onClick={() => unpin(m)} />
              </div>
              <div className="bz-pin-t mo-text md">
                <BuzzMd text={m.text || (m.forward ? m.forward.text : "")} mentions={m.mentions} people={people} me={me} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Buzz ForwardMessage: one conversation as the target, an optional note, the copy as it will look, who will be
 *  able to read it, and the send button naming the target. */
export function ForwardDialog({ c, m, chans, people, me, onClose, setNote }: { c: string; m: BuzzMsg; chans: Ch[]; people: Record<string, BuzzPerson>; me: string | null; onClose: () => void; setNote: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [to, setTo] = useState<Ch | null>(null);
  const [note, setNoteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(!busy, onClose, ref);
  const opts = useMemo(() => {
    const k = q.trim().toLowerCase();
    return chans
      .filter((x) => x.c === c && x.member && (!k || x.name.toLowerCase().includes(k)))
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 8);
  }, [chans, c, q]);
  const label = (x: Ch) => (x.dm ? x.name : `#${x.name}`);
  // The copy as Buzz shows it: the original's author and text (a forward passes its original on).
  const f = m.forward ?? { id: m.id, ch: m.ch, author: m.pubkey, name: m.from, at: m.at, text: m.text, picture: m.picture, chName: chans.find((x) => x.c === c && x.id === m.ch)?.name, chDm: chans.find((x) => x.c === c && x.id === m.ch)?.dm };
  const send = async () => {
    if (!to || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await buzzForward(c, m.id, to.id, note);
      setNote(`Weitergeleitet an ${label(to)}.`);
      onClose();
    } catch (e: any) {
      setErr(String(e.message ?? e));
      setBusy(false);
    }
  };
  return (
    <div className="bz-dlg-scrim">
      <div className="bz-dlg rd-pop" role="dialog" aria-modal="true" aria-labelledby="bz-fwd-title" ref={ref}>
        <h3 id="bz-fwd-title" className="bz-dlg-h">
          Nachricht weiterleiten
        </h3>
        <p className="bz-dlg-d">Eine Kopie an einen Kanal oder eine Person schicken, mit Notiz, wenn du magst.</p>
        {to ? (
          <div className="bz-dlg-to">
            <span>An</span>
            <button type="button" className="bz-dlg-chip" onClick={() => setTo(null)} aria-label={`${label(to)} entfernen`}>
              {label(to)}
              <Icon name="x" size={12} />
            </button>
          </div>
        ) : (
          <div className="bz-dlg-pick">
            <input autoFocus className="bz-dlg-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kanal oder Person suchen" aria-label="Ziel suchen" onKeyDown={(e) => e.key === "Enter" && opts[0] && (e.preventDefault(), setTo(opts[0]))} />
            <ul className="bz-dlg-opts" role="listbox" aria-label="Ziele">
              {opts.map((x) => (
                <li key={x.id} role="option" aria-selected={false}>
                  <button type="button" onClick={() => setTo(x)}>
                    {x.dm ? <BuzzFace name={x.name} picture={x.picture} size={18} /> : <span className="bz-dlg-hash">#</span>}
                    {x.name}
                  </button>
                </li>
              ))}
              {!opts.length && <li className="bz-dlg-none">Nichts gefunden.</li>}
            </ul>
          </div>
        )}
        <textarea className="bz-dlg-note" value={note} maxLength={4096} rows={2} onChange={(e) => setNoteText(e.target.value)} placeholder="Notiz (optional)" aria-label="Notiz (optional)" />
        <ForwardCard f={f} people={people} me={me} mentions={m.forward ? undefined : m.mentions} preview />
        {to && <p className="bz-dlg-d">{to.dm ? `${to.name} kann` : `Alle in #${to.name} können`} diese Nachricht lesen, auch wenn sie nicht sehen, woher sie stammt.</p>}
        {err && (
          <p className="bz-dlg-err" role="alert">
            {err}
          </p>
        )}
        <div className="bz-dlg-f">
          <Button size="sm" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button size="sm" variant="primary" onClick={send} disabled={!to || busy}>
            {busy ? "Leitet weiter …" : to ? `Weiterleiten an ${label(to)}` : "Weiterleiten"}
          </Button>
        </div>
      </div>
    </div>
  );
}
