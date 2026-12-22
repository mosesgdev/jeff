// A person's profile preview as Buzz Desktop has it (src/features/profiles/ProfilePeek.tsx, ProfileLocalTime.tsx,
// local-time.ts, src/features/identity/PublicKeyPanel.tsx; Apache 2.0, commit a3811ada2c63, see NOTICE): pointing at
// a name or face for a moment (or a click, or Enter) shows the picture with presence, the name, the status, the
// person's local time from their profile's own time zone, the about, "Nachricht" and "npub kopieren".
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { npubEncode } from "nostr-tools/nip19";
import { buzzSetStatus, type BuzzPerson } from "../../lib/buzz.ts";
import { Dialog } from "./BuzzChannelActs.tsx";
import { Button, cx } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";

/** Minutes the zone is ahead of UTC at `at` (Buzz local-time.ts utcOffset). */
function utcOffset(timeZone: string, at: Date): number | undefined {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
    const m = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name ?? "");
    if (!m) return;
    const min = Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
    return m[1] === "-" ? -min : min;
  } catch {
    return;
  }
}

/** "14:05 Ortszeit · 1 Std. später", or undefined without a usable zone (Buzz localTimeLabel). */
export function localTime(tz: string | undefined, now = new Date(), here = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!tz) return;
  let clock: string;
  try {
    clock = new Intl.DateTimeFormat("de-AT", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(now);
  } catch {
    return;
  }
  const a = utcOffset(tz, now), b = utcOffset(here, now);
  if (a === undefined || b === undefined || a === b) return `${clock} Ortszeit`;
  const d = a - b, h = Math.floor(Math.abs(d) / 60), m = Math.abs(d) % 60;
  const span = h && m ? `${h} Std. ${m} Min.` : h ? `${h} Std.` : `${m} Min.`;
  return `${clock} Ortszeit · ${span} ${d > 0 ? "später" : "früher"}`;
}

const PRESENCE = { online: "Online", away: "Abwesend" } as const;

/** A name or face that opens the person's preview: after a moment of pointing, on click, or with Enter. */
export function PeekTrigger({ c, pk, person, me, className, label, onMessage, canStatus, setNote, children }: { c: string; pk: string; person: BuzzPerson | undefined; me: boolean; className?: string; label: string; onMessage?: () => void; /** Alex may set his own status (his key) */ canStatus?: boolean; setNote: (t: string) => void; children: ReactNode }) {
  const [status, setStatus] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (on: boolean, ms: number) => (clearTimeout(t.current), (t.current = setTimeout(() => setOpen(on), ms)));
  useEffect(() => () => clearTimeout(t.current), []);
  return (
    <>
      <button ref={ref} type="button" className={cx("bz-peekt", className)} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onMouseEnter={() => !open && later(true, 450)} onMouseLeave={() => later(false, open ? 220 : 0)} onClick={() => (clearTimeout(t.current), setOpen(!open))}>
        {children}
      </button>
      {open && <ProfilePeek pk={pk} person={person} me={me} anchor={ref.current} onEnter={() => clearTimeout(t.current)} onLeave={() => later(false, 220)} onClose={(back) => (clearTimeout(t.current), setOpen(false), back && ref.current?.focus())} onMessage={onMessage} onStatus={me && canStatus ? () => (setOpen(false), setStatus(true)) : undefined} setNote={setNote} />}
      {status && <StatusDialog c={c} cur={person?.status} onClose={() => setStatus(false)} setNote={setNote} />}
    </>
  );
}

function ProfilePeek({ pk, person, me, anchor, onEnter, onLeave, onClose, onMessage, onStatus, setNote }: { pk: string; person: BuzzPerson | undefined; me: boolean; anchor: HTMLElement | null; onEnter: () => void; onLeave: () => void; onClose: (back: boolean) => void; onMessage?: () => void; onStatus?: () => void; setNote: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node) && onClose(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), onClose(true));
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => (clearInterval(id), document.removeEventListener("pointerdown", down, true), document.removeEventListener("keydown", key, true));
  }, [anchor]);
  // Below the name when there is room, else above; inside the window.
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect(), el = ref.current;
    if (!r || !el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    setPos({ left: Math.max(8, Math.min(innerWidth - w - 8, r.left)), top: r.bottom + 6 + h < innerHeight - 8 ? r.bottom + 6 : Math.max(8, r.top - 6 - h) });
  }, [anchor]);
  const name = person?.name ?? pk.slice(0, 8);
  const st = person?.status;
  const time = localTime(person?.tz, now);
  const copy = () => navigator.clipboard.writeText(npubEncode(pk)).then(() => setNote("npub kopiert."), (x) => setNote(`Kopieren ging nicht: ${x?.message ?? x}`));
  const node = (
    <div ref={ref} className="bz-peek rd-pop" role="dialog" aria-label={`Profil von ${name}`} style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="bz-peek-h">
        <BuzzFace name={name} picture={person?.picture} bot={person?.bot} presence={person?.presence} size={48} />
        <div className="bz-peek-id">
          <p className="bz-peek-n rd-tr">
            {name}
            {person?.bot && <span className="bz-meta"> · Agent</span>}
            {me && <span className="bz-meta"> · du</span>}
          </p>
          {person?.presence && <p className={cx("bz-peek-p", person.presence)}>{PRESENCE[person.presence]}</p>}
          {time && <p className="bz-peek-t rd-num">{time}</p>}
        </div>
      </div>
      {st && (st.emoji || st.text) && (
        <p className="bz-peek-st">
          <span className="bz-peek-se">{st.emojiUrl ? <img src={st.emojiUrl} alt={st.emoji} /> : st.emoji || "💬"}</span>
          <span>{st.text}</span>
        </p>
      )}
      {person?.about && <p className="bz-peek-a">{person.about}</p>}
      <div className="bz-peek-f">
        {onMessage && !me && (
          <Button size="sm" icon="talk" onClick={() => (onClose(false), onMessage())}>
            Nachricht
          </Button>
        )}
        {onStatus && (
          <Button size="sm" onClick={onStatus}>
            {st && (st.emoji || st.text) ? "Status ändern" : "Status setzen"}
          </Button>
        )}
        <Button size="sm" variant="quiet" icon="clipboard" onClick={() => void copy()}>
          npub kopieren
        </Button>
      </div>
    </div>
  );
  const root = typeof document !== "undefined" ? document.querySelector(".rd-root") : null;
  return root ? createPortal(node, root) : node;
}

// Buzz's status editor (user-status StatusEditor): one short line, an emoji, how long it stays.
const UNTIL: [string, string][] = [["", "Nicht löschen"], ["30m", "30 Minuten"], ["1h", "1 Stunde"], ["4h", "4 Stunden"], ["today", "Heute"], ["week", "Diese Woche"]];
const SUGGEST: [string, string][] = [["📅", "In einem Termin"], ["🚗", "Unterwegs"], ["🤒", "Krank"], ["🌴", "Im Urlaub"], ["🏠", "Im Homeoffice"]];
export function untilOf(v: string, now = new Date()): number | null {
  const s = Math.floor(now.getTime() / 1000);
  if (v === "30m") return s + 1800;
  if (v === "1h") return s + 3600;
  if (v === "4h") return s + 4 * 3600;
  const d = new Date(now);
  if (v === "today") return (d.setHours(23, 59, 59, 0), Math.floor(d.getTime() / 1000));
  if (v === "week") return (d.setDate(d.getDate() + ((7 - d.getDay()) % 7)), d.setHours(23, 59, 59, 0), Math.floor(d.getTime() / 1000));
  return null;
}
function StatusDialog({ c, cur, onClose, setNote }: { c: string; cur?: { emoji: string; text: string }; onClose: () => void; setNote: (t: string) => void }) {
  const [emoji, setEmoji] = useState(cur?.emoji ?? "");
  const [text, setText] = useState(cur?.text ?? "");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (clear = false) => {
    setBusy(true);
    setErr(null);
    try {
      await buzzSetStatus(c, clear ? "" : text, clear ? "" : emoji, clear ? null : untilOf(until));
      setNote(clear ? "Status entfernt." : "Status gesetzt.");
      onClose();
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setBusy(false);
    }
  };
  const long = text.trim().length > 100;
  return (
    <Dialog title="Dein Status" desc="Steht neben deinem Namen in Buzz, für alle in der Community." onClose={onClose} busy={busy}>
      <form className="bz-stf" onSubmit={(e) => (e.preventDefault(), void save())}>
        <div className="bz-stf-row">
          <input className="bz-dlg-q bz-stf-e" aria-label="Emoji" placeholder="💬" value={emoji} maxLength={16} onChange={(e) => setEmoji(e.target.value)} />
          <input className="bz-dlg-q bz-stf-t" aria-label="Status" placeholder="Was gibt's?" value={text} autoFocus onChange={(e) => setText(e.target.value)} />
        </div>
        {!text && !emoji && (
          <div className="bz-stf-sug" role="group" aria-label="Vorschläge">
            {SUGGEST.map(([e, t]) => (
              <button key={t} type="button" className="bz-stf-s" onClick={() => (setEmoji(e), setText(t))}>
                <span aria-hidden="true">{e}</span> {t}
              </button>
            ))}
          </div>
        )}
        <label className="bz-stf-u">
          <span>Löschen nach</span>
          <select value={until} onChange={(e) => setUntil(e.target.value)}>
            {UNTIL.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {long && <p className="bz-dlg-err" role="alert">Der Status ist eine kurze Zeile (höchstens 100 Zeichen).</p>}
        {err && <p className="bz-dlg-err" role="alert">{err}</p>}
        <div className="bz-dlg-f">
          {cur && (cur.emoji || cur.text) && (
            <Button size="sm" variant="quiet" className="bz-stf-clear" disabled={busy} onClick={() => void save(true)}>
              Status entfernen
            </Button>
          )}
          <Button size="sm" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button size="sm" variant="primary" type="submit" disabled={busy || long || (!text.trim() && !emoji.trim())}>
            {busy ? "Speichert …" : "Speichern"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
