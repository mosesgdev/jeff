// Buzz's Saved page in Jeff (docs/buzz-parity.md "Gespeichert"; Buzz bundled/reminders RemindersPage.tsx, model.ts,
// RemindMenu.tsx, ItemEditor.tsx; Apache 2.0, commit a3811ada2c63, see NOTICE). Alex's saved messages (NIP-ER,
// kind 30300, encrypted to himself), the same list Buzz Desktop and the phone show: filters Alle and the three
// labels with their counts, then Erledigt; pending items in "Jetzt fällig" (oldest due first) and "Später"
// (scheduled soonest first, then undated newest first); Erledigt one row per message, newest first. A row: done
// (or restore), who and where, the message's text, its note, the label, the due time (presets, own time and note,
// remove), and "…" (open, label, dismiss, delete). Deleting waits 15 s for "Rückgängig", as in Buzz.
// Every change is Alex's click; the server reads the item's newest version first and writes nothing over an item
// it cannot read.
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { buzzSaved, buzzSavedChange, buzzSavedDelete, type BuzzSavedItem } from "../../lib/buzz.ts";
import { onLive } from "../../lib/live.ts";
import { plain } from "../../lib/buzzSnippet.ts";
import { deFormat } from "../../lib/dates.ts";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import { Button, Icon, IconButton, cx } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { Dialog } from "./BuzzChannelActs.tsx";
import { hhmm } from "./shared.tsx";

/** Buzz's labels (model.ts DEFAULT_LABELS): by who owes whom. */
export const SAVED_LABELS = [
  { id: "to-do", name: "To-do", hint: "Du schuldest jemandem etwas", color: "todo" },
  { id: "follow-up", name: "Nachfassen", hint: "Jemand schuldet dir etwas", color: "follow" },
  { id: "keep", name: "Behalten", hint: "Später lesen oder nachschlagen", color: "keep" },
] as const;
const labelOf = (it: { label?: string }) => SAVED_LABELS.find((l) => l.id === it.label);

/** Buzz's "Remind me" presets (model.ts TIME_PRESETS): in 30 minutes, 1 and 3 hours, tomorrow and next Monday at 9. */
const at9 = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
};
export const REMIND: { label: string; at: () => number }[] = [
  { label: "In 30 Minuten", at: () => Date.now() + 30 * 60_000 },
  { label: "In 1 Stunde", at: () => Date.now() + 3600_000 },
  { label: "In 3 Stunden", at: () => Date.now() + 3 * 3600_000 },
  { label: "Morgen um 9:00", at: () => at9(1) },
  { label: "Nächsten Montag um 9:00", at: () => at9(((8 - new Date().getDay()) % 7) || 7) },
];
/** The time beside a preset: the clock today, else the weekday and the clock. */
export const hint = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? hhmm(t) : deFormat(new Date(t), { weekday: "short" }) + " " + hhmm(t));

/** "14:30", "morgen 9:00", "Mo 9:00" within a week, else "3. Jan. 9:00" (Buzz dueDateLabel). */
export function dueLabel(sec: number, nowMs = Date.now()) {
  const t = sec * 1000;
  const d = new Date(t), today = new Date(nowMs);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `heute ${hhmm(t)}`;
  if (days === 1) return `morgen ${hhmm(t)}`;
  if (days === -1) return `gestern ${hhmm(t)}`;
  if (days > 1 && days < 7) return `${deFormat(d, { weekday: "short" })} ${hhmm(t)}`;
  return `${deFormat(d, { day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })} ${hhmm(t)}`;
}
const ago = (sec: number, nowMs: number) => {
  const m = Math.max(0, Math.round((nowMs / 1000 - sec) / 60));
  return m < 1 ? "gerade eben" : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : `vor ${Math.round(m / 1440)} T.`;
};

/** The list, from the server, again on every change (live "buzz.saved"); `now` ticks every 30 s for due times. */
export function useSaved() {
  const [items, setItems] = useState<BuzzSavedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const load = () =>
    buzzSaved().then(
      (r) => (setItems(r.items), setError(null)),
      (e) => setError(String(e?.message ?? e)),
    );
  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const soon = () => (t && clearTimeout(t), (t = setTimeout(load, 300)));
    const offs = [onLive("buzz.saved", soon), onLive("live.open", soon)];
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      offs.forEach((f) => f());
      if (t) clearTimeout(t);
      clearInterval(tick);
    };
  }, []);
  const due = (items ?? []).filter((x) => x.status === "pending" && x.notBefore !== undefined && x.notBefore * 1000 <= now).length;
  return { items, error, reload: load, setItems, now, due };
}

type Filter = "all" | "to-do" | "follow-up" | "keep" | "completed";
const FILTER_KEY = "jeff.buzz.saved.filter";
const FILTERS: [Filter, string][] = [["all", "Alle"], ...SAVED_LABELS.map((l) => [l.id, l.name] as [Filter, string]), ["completed", "Erledigt"]];
const closed = (it: BuzzSavedItem) => it.status !== "pending";

/** Done and dismissed items, newest first, one per message (Buzz completedItems). */
function completedItems(items: BuzzSavedItem[]) {
  const open = new Set(items.filter((x) => !closed(x) && x.target).map((x) => x.community + x.target!.eventId));
  const seen = new Set<string>();
  return items
    .filter(closed)
    .sort((a, b) => b.createdAt - a.createdAt)
    .filter((x) => {
      if (!x.target) return true;
      const k = x.community + x.target.eventId;
      if (open.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}
/** The closed records behind the rows: a row shows its message's newest close, so the older ones go with it. */
function closedRecords(items: BuzzSavedItem[], rows: BuzzSavedItem[]) {
  const ids = new Set(rows.map((x) => x.community + x.id));
  const msgs = new Set(rows.filter((x) => x.target).map((x) => x.community + x.target!.eventId));
  return items.filter((x) => closed(x) && (ids.has(x.community + x.id) || (x.target && msgs.has(x.community + x.target.eventId))));
}
function groups(items: BuzzSavedItem[], nowMs: number, f: Filter): { label: string; rows: BuzzSavedItem[] }[] {
  if (f === "completed") return [{ label: "Erledigt", rows: completedItems(items) }].filter((g) => g.rows.length);
  const due: BuzzSavedItem[] = [], later: BuzzSavedItem[] = [];
  for (const it of items) {
    if (closed(it) || (f !== "all" && labelOf(it)?.id !== f)) continue;
    (it.notBefore !== undefined && it.notBefore * 1000 <= nowMs ? due : later).push(it);
  }
  due.sort((a, b) => a.notBefore! - b.notBefore!);
  later.sort((a, b) => (a.notBefore !== undefined && b.notBefore !== undefined ? a.notBefore - b.notBefore : a.notBefore !== undefined ? -1 : b.notBefore !== undefined ? 1 : b.createdAt - a.createdAt));
  return [
    { label: "Jetzt fällig", rows: due },
    { label: "Später", rows: later },
  ].filter((g) => g.rows.length);
}

export type SavedOpen = { key: string; community: string; ch: string; root: string | null; msg: { id: string } };
const keyOf = (it: BuzzSavedItem) => `saved:${it.community}:${it.id}`;

export function BuzzSaved({ saved, selected, onOpen, onGo, setNote }: { saved: ReturnType<typeof useSaved>; selected: string | null; onOpen: (o: SavedOpen) => void; onGo: (c: string, m: { id: string; ch: string; root?: string | null }) => void; setNote: (t: string) => void }) {
  const { items, error, reload, setItems, now } = saved;
  const [f, setF] = useState<Filter>(() => {
    const v = localStorage.getItem(FILTER_KEY) as Filter | null;
    return FILTERS.some(([x]) => x === v) ? v! : "all";
  });
  const pick = (v: Filter) => (setF(v), localStorage.setItem(FILTER_KEY, v));
  // Deletions wait 15 s (Buzz scheduleRemoval): the rows are hidden at once, "Rückgängig" brings them back.
  const [held, setHeld] = useState<{ rows: BuzzSavedItem[]; label: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef<() => void>(() => {});
  const hidden = useMemo(() => new Set(held?.rows.map((x) => x.community + x.id)), [held]);
  const shown = useMemo(() => (items ?? []).filter((x) => !hidden.has(x.community + x.id)), [items, hidden]);
  const gs = useMemo(() => groups(shown, now, f), [shown, now, f]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0 };
    for (const it of shown) if (!closed(it)) (c.all++, labelOf(it) && (c[it.label!] = (c[it.label!] ?? 0) + 1));
    return c;
  }, [shown]);
  const completedCount = useMemo(() => completedItems(shown).length, [shown]);
  const ctx = useContextMenu();
  const [editing, setEditing] = useState<BuzzSavedItem | null>(null);

  const fail = (e: unknown) => (setNote(`Ging nicht: ${(e as Error)?.message ?? e}`), void reload());
  const patchLocal = (it: BuzzSavedItem, p: Partial<BuzzSavedItem>) => setItems((l) => l?.map((x) => (x.community === it.community && x.id === it.id ? { ...x, ...p } : x)) ?? l);
  const change = (it: BuzzSavedItem, p: Parameters<typeof buzzSavedChange>[2], local: Partial<BuzzSavedItem>, done?: string) => {
    patchLocal(it, local);
    buzzSavedChange(it.community, it.id, p).then(() => done && setNote(done), fail);
  };
  const markDone = (it: BuzzSavedItem) => change(it, { status: "done" }, { status: "done", notBefore: undefined, createdAt: Math.floor(Date.now() / 1000) }, "Erledigt.");
  const restore = (it: BuzzSavedItem) => change(it, { status: "pending" }, { status: "pending", notBefore: undefined, createdAt: Math.floor(Date.now() / 1000) }, "Wiederhergestellt.");
  const dismiss = (it: BuzzSavedItem) => change(it, { status: "cancelled" }, { status: "cancelled", notBefore: undefined, createdAt: Math.floor(Date.now() / 1000) }, "Verworfen.");
  const relabel = (it: BuzzSavedItem, label: string | null) => change(it, { label }, { label: label ?? undefined });
  const snooze = (it: BuzzSavedItem, at: number | null) =>
    change(it, { notBefore: at === null ? null : Math.floor(at / 1000) }, { notBefore: at === null ? undefined : Math.floor(at / 1000), status: at === null ? it.status : "pending" }, at === null ? "Erinnerung entfernt." : `Erinnert ${dueLabel(Math.floor(at / 1000))}.`);

  const commit = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const h = held;
    if (!h) return;
    setHeld(null);
    const by = new Map<string, string[]>();
    for (const r of h.rows) by.set(r.community, [...(by.get(r.community) ?? []), r.id]);
    for (const [c, ids] of by)
      buzzSavedDelete(c, ids).then((r) => {
        if (r.kept.length) setNote(`${r.kept.length} ${r.kept.length === 1 ? "Eintrag wurde" : "Einträge wurden"} inzwischen geändert und bleiben.`);
        void reload();
      }, fail);
  };
  commitRef.current = commit;
  // Leaving the page or closing Jeff ends the wait: what was deleted is deleted.
  useEffect(() => () => commitRef.current(), []);
  const remove = (rows: BuzzSavedItem[], label: string) => {
    if (held) commit();
    const recs = closedRecords(items ?? [], rows);
    if (!recs.length) return;
    setHeld({ rows: recs, label });
    timer.current = setTimeout(() => commitRef.current(), 15_000);
  };
  const undo = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHeld(null);
  };

  const open = (it: BuzzSavedItem) => it.target && onOpen({ key: keyOf(it), community: it.community, ch: it.target.channelId, root: it.msg?.root ?? null, msg: { id: it.target.eventId } });
  const where = (it: BuzzSavedItem) => (it.ch ? (it.ch.dm ? "DM" : `#${it.ch.name}`) : undefined);
  const labelItems = (it: BuzzSavedItem): CtxItem[] => [
    { heading: "Label" },
    ...SAVED_LABELS.map((l) => ({ label: `${l.name} · ${l.hint}`, icon: it.label === l.id ? ("check" as const) : undefined, disabled: it.label === l.id, run: () => relabel(it, l.id) })),
    ...(labelOf(it) ? [{ sep: true as const }, { label: "Label entfernen", run: () => relabel(it, null) }] : []),
  ];
  const dueItems = (it: BuzzSavedItem): CtxItem[] => [
    { heading: it.status === "pending" && it.notBefore !== undefined ? `Fällig ${dueLabel(it.notBefore, now)}` : "Erinnern" },
    ...REMIND.map((r) => ({ label: r.label, kbd: hint(r.at()), run: () => snooze(it, r.at()) })),
    { sep: true },
    { label: "Eigene Zeit und Notiz …", icon: "edit" as const, run: () => setEditing(it) },
    ...(it.status === "pending" && it.notBefore !== undefined ? [{ label: "Erinnerung entfernen", run: () => snooze(it, null) }] : []),
  ];
  const more = (it: BuzzSavedItem): CtxItem[] => [
    { heading: [it.author?.name, where(it)].filter(Boolean).join(" · ") || "Gespeichert" },
    ...(it.target ? [{ label: "Nachricht öffnen", icon: "ext" as const, run: () => open(it) }] : []),
    ...(it.target ? [{ label: "Unterhaltung öffnen", icon: "talk" as const, run: () => onGo(it.community, { id: it.target!.eventId, ch: it.target!.channelId, root: it.msg?.root ?? null }) }] : []),
    { sep: true },
    ...(f !== "all" ? labelItems(it) : []),
    ...(f !== "all" ? [{ sep: true as const }] : []),
    ...(it.status === "pending" ? [{ label: "Verwerfen", icon: "x" as const, run: () => dismiss(it) }] : []),
    ...(it.status !== "pending" ? [{ label: "Löschen", icon: "trash" as const, run: () => remove([it], "Eintrag gelöscht.") }] : []),
  ];

  const empty =
    f === "completed"
      ? { t: "Nichts erledigt", d: "Was du erledigst oder verwirfst, steht hier." }
      : labelOf({ label: f })
        ? { t: `Nichts in ${labelOf({ label: f })!.name}`, d: `Was du unter ${labelOf({ label: f })!.name} ablegst, steht hier.` }
        : { t: completedCount ? "Alles erledigt" : "Noch nichts gespeichert", d: "Speichere eine Nachricht mit dem Lesezeichen, das beim Darüberfahren erscheint, oder über ihr Menü." };
  return (
    <div className="bz-act bz-sv">
      <header className="bz-rh bz-act-h">
        <span className="bz-title">Gespeichert</span>
      </header>
      <div className="bz-act-f">
        <div className="rd-tabs" role="tablist" aria-label="Gespeichertes filtern">
          {FILTERS.map(([v, l]) => {
            const lab = labelOf({ label: v });
            return (
              <button key={v} type="button" role="tab" aria-selected={v === f} className={v === f ? "on" : undefined} onClick={() => pick(v)}>
                {lab && <span className={cx("bz-sv-dot", lab.color)} aria-hidden="true" />}
                {l}
                {v !== "completed" && <span className="bz-sv-n rd-num">{` ${counts[v] ?? 0}`}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="bz-act-l bz-sv-l">
        {items === null && !error ? (
          <p className="bz-act-q" role="status">
            Lade Gespeichertes …
          </p>
        ) : error && !items ? (
          <div className="bz-act-e" role="alert">
            <p>Gespeichertes ließ sich nicht laden.</p>
            <Button size="sm" onClick={() => void reload()}>
              Erneut versuchen
            </Button>
          </div>
        ) : !gs.length ? (
          <div className="bz-act-e" role="status">
            <Icon name="bookmark" size={20} />
            <p className="bz-act-et">{empty.t}</p>
            <p className="bz-act-ed">{empty.d}</p>
          </div>
        ) : (
          gs.map((g) => (
            <section key={g.label} className="bz-sv-g" aria-label={g.label}>
              <h3 className="bz-sv-gh">
                <span>{g.label}</span>
                <span className="bz-sv-n rd-num">{g.rows.length}</span>
                {f === "completed" && (
                  <Button size="sm" variant="quiet" className="bz-sv-all" onClick={() => remove(g.rows, `${g.rows.length} ${g.rows.length === 1 ? "Eintrag" : "Einträge"} gelöscht.`)}>
                    Alle löschen
                  </Button>
                )}
              </h3>
              <ul className="bz-sv-ul">
                {g.rows.map((it) => (
                  <SavedRow
                    key={it.community + it.id}
                    it={it}
                    now={now}
                    showLabel={f === "all"}
                    on={selected === keyOf(it)}
                    where={where(it)}
                    onOpen={() => open(it)}
                    onToggle={() => (it.status === "pending" ? markDone(it) : restore(it))}
                    onMenu={(e) => ctx.show(e, more(it))}
                    onMore={(el) => ctx.showAt(el, more(it), true)}
                    onLabel={(el) => ctx.showAt(el, labelItems(it), true)}
                    onDue={(el) => ctx.showAt(el, dueItems(it), true)}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
      {held && (
        <div className="rd-toast float bz-sv-undo" role="status">
          <span>{held.label}</span>
          <button type="button" onClick={undo}>
            Rückgängig
          </button>
        </div>
      )}
      {editing && (
        <RemindDialog
          note={editing.note ?? ""}
          at={editing.status === "pending" && editing.notBefore ? editing.notBefore * 1000 : null}
          onClose={() => setEditing(null)}
          onSave={(at, note) => {
            const it = editing;
            setEditing(null);
            change(it, { notBefore: at === null ? null : Math.floor(at / 1000), note, ...(it.status !== "pending" ? { status: "pending" as const } : {}) }, { notBefore: at === null ? undefined : Math.floor(at / 1000), note: note.trim() || undefined, status: "pending" }, "Gespeichert.");
          }}
        />
      )}
      {ctx.node}
    </div>
  );
}

function SavedRow({ it, now, showLabel, on, where, onOpen, onToggle, onMenu, onMore, onLabel, onDue }: { it: BuzzSavedItem; now: number; showLabel: boolean; on: boolean; where?: string; onOpen: () => void; onToggle: () => void; onMenu: (e: MouseEvent) => void; onMore: (el: HTMLElement) => void; onLabel: (el: HTMLElement) => void; onDue: (el: HTMLElement) => void }) {
  const pending = it.status === "pending";
  const sender = it.author?.name ?? "Unbekannt";
  const lab = labelOf(it);
  const text = (it.msg ? plain(it.msg.text).trim() : it.target?.preview) || it.note || "";
  const overdue = pending && it.notBefore !== undefined && it.notBefore * 1000 <= now;
  const dueText = pending && it.notBefore !== undefined ? (overdue ? `Fällig ${dueLabel(it.notBefore, now)}` : dueLabel(it.notBefore, now)) : null;
  const action = !pending ? "Wieder erinnern" : it.notBefore === undefined ? "Erinnerung setzen" : "Später erinnern";
  return (
    <li className={cx("bz-svr", on && "on", !pending && "closed")} data-saved={it.id} data-status={it.status} onContextMenu={(e) => (e.preventDefault(), onMenu(e))}>
      <IconButton className="bz-svr-tg" icon={pending ? "check" : "undo"} size={16} label={pending ? `Erledigt: ${sender}` : `Wiederherstellen: ${sender}`} data-tip={pending ? "Erledigt" : "Wiederherstellen"} onClick={onToggle} />
      <button type="button" className="bz-svr-b" disabled={!it.target} aria-label={`Nachricht öffnen von ${sender}${where ? ` in ${where}` : ""}`} aria-current={on || undefined} onClick={onOpen}>
        <span className="bz-arow-av">
          <BuzzFace name={sender} picture={it.author?.picture} bot={it.author?.bot} size={32} />
        </span>
        <span className="bz-arow-c">
          <span className="bz-arow-h">
            <span className="bz-arow-n rd-tr">{sender}</span>
            {where && <span className="bz-arow-w rd-tr">{where}</span>}
            {!pending && <span className="bz-svr-cl">{`${it.status === "done" ? "Erledigt" : "Verworfen"} · ${ago(it.createdAt, now)}`}</span>}
          </span>
          <span className="bz-svr-p">{text || sender}</span>
          {it.note && it.target && <span className="bz-svr-note rd-tr" title={it.note.length > 200 ? it.note : undefined}>{it.note.length > 200 ? it.note.slice(0, 200).trimEnd() + "…" : it.note}</span>}
        </span>
      </button>
      <span className="bz-svr-a">
        {showLabel && (
          <button type="button" className="bz-svr-chip" aria-label={`${lab?.name ?? "Kein Label"}, Label ändern: ${sender}`} data-tip="Label ändern" onClick={(e) => onLabel(e.currentTarget)}>
            {lab && <span className={cx("bz-sv-dot", lab.color)} aria-hidden="true" />}
            {lab?.name ?? "Kein Label"}
          </button>
        )}
        <button type="button" className={cx("bz-svr-chip", "due", overdue && "over", dueText && "set")} aria-label={`${action}: ${sender}`} data-tip={action} onClick={(e) => onDue(e.currentTarget)}>
          {dueText ? <span className="rd-num">{dueText}</span> : <Icon name="alarm" size={16} />}
        </button>
        <IconButton icon="dots" size={16} label={`Weitere Aktionen: ${sender}`} onClick={(e) => onMore(e.currentTarget)} />
      </span>
    </li>
  );
}

/** Buzz's "Add a note or custom time" (ItemEditor): a day and time, a note; both replace the item's own. */
export function RemindDialog({ at, note: note0, onSave, onClose }: { at: number | null; note: string; onSave: (at: number | null, note: string) => void; onClose: () => void }) {
  const local = (t: number) => {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const [when, setWhen] = useState(at ? local(at) : "");
  const [note, setNoteText] = useState(note0);
  const t = when ? new Date(when).getTime() : null;
  const past = t !== null && t <= Date.now();
  return (
    <Dialog title="Notiz oder eigene Zeit" onClose={onClose}>
      <label className="bz-dlg-l">
        Erinnern am
        <input className="bz-dlg-q rd-num" type="datetime-local" value={when} min={local(Date.now())} onChange={(e) => setWhen(e.target.value)} />
      </label>
      {past && (
        <p className="bz-dlg-err" role="alert">
          Diese Zeit ist schon vorbei.
        </p>
      )}
      <label className="bz-dlg-l">
        Notiz
        <textarea className="bz-dlg-q bz-sv-ta" rows={3} maxLength={4096} value={note} placeholder="Wofür?" onChange={(e) => setNoteText(e.target.value)} />
      </label>
      <div className="bz-dlg-f">
        <Button size="sm" onClick={onClose}>
          Abbrechen
        </Button>
        <Button size="sm" variant="primary" disabled={past} onClick={() => onSave(t, note)}>
          Speichern
        </Button>
      </div>
    </Dialog>
  );
}
