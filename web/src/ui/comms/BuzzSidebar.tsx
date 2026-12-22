// Buzz's sidebar in Jeff (DESIGN.md §9, docs/buzz-parity.md): cards on the ground in the order Alex keeps in
// Buzz Desktop: Favoriten, his workspaces ("Gruppen"), Kanäle, Direktnachrichten. Everything he changes here is
// written to the same records Buzz Desktop uses (lib/buzzSidebar.ts → server/buzz/sidebar), so both always show
// the same order. Card height, unreads first and folding stay on this device, as in Buzz.
// Every change is reachable three ways: drag and drop, the right-click menu, and the "…" button (keyboard).
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { buzzDirectory, useTypers, type BuzzChannel, type BuzzDirPerson } from "../../lib/buzz.ts";
import { ALL_ROWS, DEFAULT_ROWS, DAY, buildCards, buzzSidebarDo, dropPins, homeOf, moveCard, newWorkspaceId, prefKey, readPins, readView, stepCard, useBuzzSidebar, writeView, type Card, type FilterMode, type Row, type SidebarOp, type ViewState } from "../../lib/buzzSidebar.ts";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import { Field, Icon, IconButton, cx } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { FilterGuide, HitRow, queryWords, useBuzzSearch } from "./BuzzSearch.tsx";
import type { BuzzHit } from "../../lib/buzz.ts";

export type SideCh = BuzzChannel & { c: string };
const DRAG_ROW = "application/x-jeff-buzz-row";
const DRAG_CARD = "application/x-jeff-buzz-card";

export function BuzzSidebar({ chans, communities, open, onOpen, onGo, onPerson, tools, activity, saved, setNote }: { chans: SideCh[]; communities: { id: string; label: string }[]; open: SideCh | undefined; onOpen: (c: SideCh) => void; onGo: (c: string, m: BuzzHit) => void; /** a person from the directory: their DM or a new message (Buzz message-person.ts) */ onPerson?: (c: string, p: BuzzDirPerson) => void; /** beside the search field: Buzz's "New" */ tools?: ReactNode; /** Buzz's Activity, at the top of the cards */ activity?: { on: boolean; unread: number; onOpen: () => void }; /** Buzz's Saved, below it; the count is what is due now */ saved?: { on: boolean; due: number; onOpen: () => void }; setNote: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const [act, setAct] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  // Channels and people by name, only when the query is a name (no operator): Buzz's Channels and People.
  const named = /(^|\s)(from|in|after|before|on|during):/i.test(q) ? "" : q.trim().toLowerCase().replace(/^[#@]/, "");
  const results = named ? chans.filter((c) => c.member && c.name.toLowerCase().includes(named)).sort((a, b) => b.lastAt - a.lastAt) : null;
  const rooms = results?.filter((c) => !c.dm).slice(0, 6) ?? [];
  const people = results?.filter((c) => c.dm).slice(0, 6) ?? [];
  // People from the community's directory (Buzz people-rank.ts), those without a DM shown above.
  const [dir, setDir] = useState<{ c: string; p: BuzzDirPerson }[]>([]);
  useEffect(() => {
    if (!onPerson || named.length < 2) return setDir([]);
    let live = true;
    const t = setTimeout(() => void Promise.all(communities.map((cm) => buzzDirectory(cm.id, named).then((r) => r.people.map((p) => ({ c: cm.id, p })), () => []))).then((all) => live && setDir(all.flat())), 200);
    return () => ((live = false), clearTimeout(t));
  }, [named, communities.map((x) => x.id).join()]);
  const dirPeople = dir.filter(({ c, p }) => !people.some((x) => x.c === c && x.members?.length === 2 && x.members.includes(p.pubkey))).slice(0, Math.max(0, 6 - people.length));
  const found = useBuzzSearch(q, communities.map((x) => x.id));
  const words = useMemo(() => queryWords(q), [q]);
  const searching = !!q.trim();
  const multi = communities.length > 1;
  const clear = () => (setQ(""), setAct(0));
  // One list for the arrow keys: channels, people, messages, in the order shown.
  const flat: (() => void)[] = [...rooms.map((c) => () => (onOpen(c), clear())), ...people.map((c) => () => (onOpen(c), clear())), ...dirPeople.map(({ c, p }) => () => (onPerson?.(c, p), clear())), ...found.hits.map((m) => () => onGo(m.c, m))];
  // ⌘⇧K goes to the search field (Buzz uses ⌘K; in Jeff ⌘K is the Eingang).
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") (e.preventDefault(), field.current?.focus(), field.current?.select());
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") return q ? clear() : field.current?.blur();
    if (!searching || !flat.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAct((a) => (a + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (e.key === "Enter") (e.preventDefault(), flat[Math.min(act, flat.length - 1)]());
  };
  useEffect(() => setAct(0), [q]);
  // Buzz's scroll fade, "scrolled" (components.css --scroll-fade-start/-end): an edge with cards past it feathers
  // over 16px instead of cutting a card through a row; a list at rest keeps its first row crisp.
  const cards = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<"" | "start" | "end" | "both">("");
  useEffect(() => {
    const el = cards.current;
    if (!el) return;
    const check = () => {
      const top = el.scrollTop > 1, end = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      setMore(top && end ? "both" : top ? "start" : end ? "end" : "");
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const k of el.children) ro.observe(k);
    const mo = new MutationObserver(() => (check(), [...el.children].forEach((k) => ro.observe(k))));
    mo.observe(el, { childList: true });
    el.addEventListener("scroll", check, { passive: true });
    return () => (ro.disconnect(), mo.disconnect(), el.removeEventListener("scroll", check));
  }, []);
  let n = 0;
  const msgNote = found.ambiguous === "from" ? "Diese Person ist nicht eindeutig. Mehr vom Namen tippen." : found.ambiguous === "in" ? "Diesen Kanal gibt es so nicht." : found.busy ? "Sucht …" : "Keine Nachrichten gefunden.";
  return (
    <aside className="bz-side" aria-label="Buzz">
      <div className="bz-sh">
        <Field ref={field} className="bz-search" placeholder="Suchen (⌘⇧K)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} aria-label="Nachrichten, Kanäle und Personen suchen" />
        {tools}
      </div>
      <div className="bz-cards" data-fade={more || undefined} ref={cards}>
        {searching ? (
          <>
            {rooms.length > 0 && (
              <div className="bz-card">
                <p className="bz-ch-h">Kanäle</p>
                {rooms.map((c) => (
                  <RowButton key={c.c + c.id} ch={c} on={act === n++} muted={false} onOpen={() => (onOpen(c), clear())} />
                ))}
              </div>
            )}
            {(people.length > 0 || dirPeople.length > 0) && (
              <div className="bz-card">
                <p className="bz-ch-h">Personen</p>
                {people.map((c) => (
                  <RowButton key={c.c + c.id} ch={c} on={act === n++} muted={false} onOpen={() => (onOpen(c), clear())} />
                ))}
                {dirPeople.map(({ c, p }) => (
                  <div key={c + p.pubkey} className={cx("bz-row", act === n++ && "on")}>
                    <button type="button" className="bz-rowb" onClick={() => (onPerson?.(c, p), clear())}>
                      <BuzzFace name={p.name} picture={p.picture} bot={p.bot} size={20} />
                      <span className="rd-tr rd-sp">{p.name}</span>
                      <span className="bz-meta">{p.bot ? "Agent" : "Neue Nachricht"}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="bz-card" aria-live="polite" aria-busy={found.busy}>
              <p className="bz-ch-h">Nachrichten{found.busy && found.hits.length > 0 && <span className="bz-hit-busy"> · sucht …</span>}</p>
              {found.hits.length ? found.hits.map((m) => <HitRow key={m.c + m.id} m={m} words={words} on={act === n++} onOpen={() => onGo(m.c, m)} />) : <p className="bz-hit-none">{msgNote}</p>}
            </div>
          </>
        ) : focus ? (
          <FilterGuide onPick={(op) => setQ((x) => (x ? x.trimEnd() + " " : "") + op + " ")} />
        ) : (
          <>
            {activity && (
              <div className="bz-card bz-actc">
                <div className={cx("bz-row", activity.on && "on", activity.unread > 0 && !activity.on && "u")}>
                  <button type="button" className="bz-rowb" onClick={activity.onOpen} aria-current={activity.on ? "page" : undefined}>
                    <Icon name="bell" size={16} />
                    <span className="rd-tr rd-sp">Aktivität</span>
                    {activity.unread > 0 && !activity.on && (
                      <span className="bz-n rd-num" aria-label={`${activity.unread} ungelesen`}>
                        {activity.unread}
                      </span>
                    )}
                  </button>
                </div>
                {saved && (
                  <div className={cx("bz-row", saved.on && "on", saved.due > 0 && !saved.on && "u")}>
                    <button type="button" className="bz-rowb" onClick={saved.onOpen} aria-current={saved.on ? "page" : undefined}>
                      <Icon name="bookmark" size={16} />
                      <span className="rd-tr rd-sp">Gespeichert</span>
                      {saved.due > 0 && !saved.on && (
                        <span className="bz-n rd-num" aria-label={`${saved.due} fällig`}>
                          {saved.due}
                        </span>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
            {communities.map((cm) => <CommunityCards key={cm.id} c={cm.id} label={multi ? cm.label : null} chans={chans.filter((x) => x.c === cm.id && x.member && !x.archived)} open={open?.c === cm.id ? open : undefined} onOpen={onOpen} setNote={setNote} />)}
          </>
        )}
      </div>
    </aside>
  );
}

function CommunityCards({ c, label, chans, open, onOpen, setNote }: { c: string; label: string | null; chans: SideCh[]; open: SideCh | undefined; onOpen: (c: SideCh) => void; setNote: (t: string) => void }) {
  const [s, setS] = useBuzzSidebar(c);
  const [view, setViewState] = useState<ViewState>(readView);
  const setView = (f: (v: ViewState) => ViewState) =>
    setViewState((v) => {
      const n = f(v);
      writeView(n);
      return n;
    });
  const [pins, setPins] = useState(() => readPins(c));
  const [all, setAll] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<{ kind: "row" | "card"; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const ctx = useContextMenu();
  const prefs = s?.prefs ?? null;
  const writable = !!s?.writable && !busy;
  const byId = useMemo(() => new Map(chans.map((x) => [x.id, x])), [chans]);
  const rows: Row[] = useMemo(() => chans.map((x) => ({ id: x.id, name: x.name, dm: x.dm, unread: x.unread ?? 0, lastAt: x.lastAt, needs: !!x.needs })), [chans]);
  const muted = useMemo(() => new Set(prefs?.muted ?? []), [prefs]);
  const pinsShown = !prefs?.starred.length && pins.size > 0;
  const cards = useMemo(
    () => buildCards(rows, prefs, s?.cardOrder ?? [], { open: open?.id, pins, muted, unreadsFirst: (k) => !view.unreadsFirstOff[`${c}|${k}`] }),
    [rows, prefs, s?.cardOrder, open?.id, pins, muted, view.unreadsFirstOff],
  );
  const shownKeys = cards.map((k) => k.key);
  const fullOrder = s?.cardOrder?.length ? s.cardOrder : shownKeys;
  // Escape leaves "Alle anzeigen" (Buzz: Back or Escape returns to the main sidebar).
  useEffect(() => {
    if (!all) return;
    const k = (e: globalThis.KeyboardEvent) => e.key === "Escape" && !(e.target as HTMLElement)?.closest("input, textarea, [role=menu]") && setAll(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [all]);

  const why = s?.error ?? (s?.pending ? s.note ?? "Nur lesbar: Buzz hat die Gruppen noch nicht eingerichtet. Einmal in Buzz Desktop die Seitenleiste ändern, dann geht es auch hier." : !s?.loaded ? "Die Ordnung aus Buzz lädt noch." : null);
  /** One change, as Alex asked for it; the server reads the fresh state in Buzz first and confirms after. */
  const run = async (op: SidebarOp, done?: string) => {
    if (!s?.writable) return setNote(why ?? "Die Ordnung aus Buzz ist gerade nicht änderbar.");
    setBusy(true);
    try {
      setS(await buzzSidebarDo(c, op));
      if (done) setNote(done);
    } catch (e: any) {
      setNote(`Nicht geändert: ${e.message ?? e}`);
    } finally {
      setBusy(false);
    }
  };
  /** Jeff's old local pins become Buzz favorites at Alex's first own change to his favorites, not before. */
  const adopt = async (keep: (id: string) => boolean) => {
    if (!pinsShown) return true;
    const ids = [...pins].filter(keep);
    if (ids.length) {
      setBusy(true);
      try {
        setS(await buzzSidebarDo(c, { op: "adoptStars", channelIds: ids }));
      } catch (e: any) {
        setNote(`Favoriten nicht übernommen: ${e.message ?? e}`);
        return false;
      } finally {
        setBusy(false);
      }
    }
    dropPins(c);
    setPins(new Set());
    return true;
  };
  const moveTo = async (row: Row, card: string) => {
    if (homeOf(row, prefs, pinsShown ? pins : new Set()) === card) return;
    if (!(await adopt((id) => id !== row.id))) return;
    const name = card === "starred" ? "Favoriten" : card === "channels" || card === "dms" ? null : prefs?.sections.find((x) => `group:${x.id}` === card)?.name;
    await run(card === "starred" ? { op: "move", channelId: row.id, starred: true } : card.startsWith("group:") ? { op: "move", channelId: row.id, sectionId: card.slice(6) } : { op: "move", channelId: row.id }, name ? `${row.name} liegt jetzt in ${name}.` : `${row.name} ist zurück an seinem Platz.`);
  };
  const createAndMove = (row: Row | null, name: string) =>
    row
      ? adopt((id) => id !== row.id).then((ok) => (ok ? run({ op: "move", channelId: row.id, createSection: { id: newWorkspaceId(), name } }, `Gruppe ${name} angelegt.`) : undefined))
      : run({ op: "create", id: newWorkspaceId(), name }, `Gruppe ${name} angelegt.`);
  const reorder = (keys: string[]) => run({ op: "order", keys });

  const rowMenu = (row: Row): CtxItem[] => {
    const home = homeOf(row, prefs, pinsShown ? pins : new Set());
    const isMuted = muted.has(row.id);
    const ws = prefs?.sections ?? [];
    const off = !s?.writable;
    const items: CtxItem[] = [
      { label: home === "starred" ? "Aus Favoriten entfernen" : "Zu Favoriten", icon: "pin", disabled: off, run: () => (home === "starred" ? adopt((id) => id !== row.id).then((ok) => (ok && prefs?.starred.includes(row.id) ? run({ op: "move", channelId: row.id, starred: false }) : undefined)) : moveTo(row, "starred")) },
      { heading: "Verschieben nach" },
      ...ws.map((w): CtxItem => ({ label: `${w.icon ? w.icon + " " : ""}${w.name}${home === `group:${w.id}` ? "  ✓" : ""}`, disabled: off || home === `group:${w.id}`, run: () => void moveTo(row, `group:${w.id}`) })),
      ...(off ? [] : [{ label: "Neue Gruppe …", icon: "plus" as const, ask: "Name der neuen Gruppe", submit: (t: string) => createAndMove(row, t) }]),
      ...(home.startsWith("group:") ? [{ label: `Aus ${ws.find((w) => `group:${w.id}` === home)?.name ?? "Gruppe"} entfernen`, disabled: off, run: () => void moveTo(row, row.dm ? "dms" : "channels") }] : []),
      { sep: true },
      { label: isMuted ? "Stummschaltung aufheben" : "Stummschalten", icon: isMuted ? "bell" : "micOff", disabled: off, run: () => void run({ op: "mute", channelId: row.id, muted: !isMuted }, isMuted ? `${row.name} ist wieder laut.` : `${row.name} ist stumm: nur noch Erwähnungen zählen.`) },
    ];
    if (off && why) items.unshift({ heading: why });
    return items;
  };

  const cardMenu = (card: Card): CtxItem[] => {
    const pk = prefKey(card.key);
    const sort = prefs?.sort?.[pk] === "recent" ? "recent" : "alpha";
    const filter: FilterMode = prefs?.filters?.[pk] ?? "all";
    const win = prefs?.activeWindowSeconds?.[pk] ?? 30 * DAY;
    const off = !s?.writable;
    const uf = !view.unreadsFirstOff[`${c}|${card.key}`];
    const mark = (on: boolean, t: string) => (on ? `${t}  ✓` : t);
    const items: CtxItem[] = [
      { heading: "Sortieren" },
      { label: mark(sort === "recent", "Zuletzt aktiv"), disabled: off || sort === "recent", run: () => void run({ op: "sort", group: pk, mode: "recent" }) },
      { label: mark(sort === "alpha", "A–Z"), disabled: off || sort === "alpha", run: () => void run({ op: "sort", group: pk, mode: "alpha" }) },
      { label: mark(uf, "Ungelesene zuerst"), run: () => setView((v) => { const u = { ...v.unreadsFirstOff }; if (uf) u[`${c}|${card.key}`] = true; else delete u[`${c}|${card.key}`]; return { ...v, unreadsFirstOff: u }; }) },
      { heading: "Filter" },
      { label: mark(filter === "all", "Alle"), disabled: off || filter === "all", run: () => void run({ op: "filter", group: pk, mode: "all", activeWindowSeconds: null }) },
      { label: mark(filter === "unreads", "Ungelesen"), disabled: off || filter === "unreads", run: () => void run({ op: "filter", group: pk, mode: "unreads" }) },
      ...[7, 30, 90].map((d): CtxItem => ({ label: mark(filter === "active" && win === d * DAY, `Aktiv in ${d} Tagen`), disabled: off || (filter === "active" && win === d * DAY), run: () => void run({ op: "filter", group: pk, mode: "active", activeWindowSeconds: d * DAY }) })),
      { sep: true },
      { label: "Nach oben", icon: "up", disabled: off || shownKeys[0] === card.key, run: () => { const o = stepCard(fullOrder, shownKeys, card.key, -1); if (o) void reorder(o); } },
      { label: "Nach unten", icon: "down", disabled: off || shownKeys.at(-1) === card.key, run: () => { const o = stepCard(fullOrder, shownKeys, card.key, 1); if (o) void reorder(o); } },
    ];
    if (card.workspace) {
      const w = card.workspace;
      items.push(
        { sep: true },
        ...(off ? [] : [{ label: "Umbenennen …", icon: "edit" as const, ask: w.name, submit: (t: string) => run({ op: "rename", sectionId: w.id, name: t, expectedName: w.name }) }, { label: w.icon ? "Icon ändern …" : "Icon wählen …", icon: "smile" as const, ask: "Ein Emoji, z. B. 🏠", submit: (t: string) => run({ op: "rename", sectionId: w.id, icon: t.trim().slice(0, 16) }) }]),
        ...(w.icon ? [{ label: "Icon entfernen", disabled: off, run: () => void run({ op: "rename", sectionId: w.id, icon: null }) }] : []),
        { label: "Gruppe löschen", icon: "trash", danger: `${w.name} wirklich löschen? Die Kanäle bleiben.`, disabled: off, run: () => void run({ op: "remove", sectionId: w.id }, `Gruppe ${w.name} gelöscht. Ihre Kanäle sind wieder an ihrem Platz.`) },
      );
    }
    if (!off) items.push({ sep: true }, { label: "Neue Gruppe …", icon: "plus", ask: "Name der neuen Gruppe", submit: (t) => createAndMove(null, t) });
    if (off && why) items.unshift({ heading: why });
    return items;
  };

  // ---- drag and drop (rows into cards, cards among cards) ----
  const dragStart = (e: DragEvent, kind: "row" | "card", id: string) => {
    if (!s?.writable) return e.preventDefault();
    e.dataTransfer.setData(kind === "row" ? DRAG_ROW : DRAG_CARD, id);
    e.dataTransfer.effectAllowed = "move";
    setDrag({ kind, id });
  };
  const dragEnd = () => (setDrag(null), setOver(null));
  const dropOn = (card: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (over !== card) setOver(card);
    },
    onDragLeave: (e: DragEvent) => !(e.currentTarget as Node).contains(e.relatedTarget as Node) && over === card && setOver(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const d = drag;
      dragEnd();
      if (!d) return;
      if (d.kind === "row") {
        const r = rows.find((x) => x.id === d.id);
        if (r) void moveTo(r, card);
      } else if (d.id !== card) void reorder(moveCard(fullOrder, d.id, card));
    },
  });

  const openRow = (r: Row) => {
    const ch = byId.get(r.id);
    if (ch) onOpen(ch);
  };
  const rowEl = (r: Row, card: Card) => (
    <RowButton
      key={r.id}
      ch={byId.get(r.id)!}
      on={open?.id === r.id}
      muted={muted.has(r.id)}
      dragging={drag?.kind === "row" && drag.id === r.id}
      draggable={!!s?.writable}
      onDragStart={(e) => dragStart(e, "row", r.id)}
      onDragEnd={dragEnd}
      onOpen={() => openRow(r)}
      onMenu={(e) => ctx.show(e, rowMenu(r))}
      onMenuAt={(el) => ctx.showAt(el, rowMenu(r), true)}
      card={card.key}
    />
  );

  if (all) {
    const card = cards.find((k) => k.key === all);
    if (!card) return null;
    return (
      <div className="bz-card bz-all">
        <div className="bz-ch-h">
          <IconButton icon="left" label="Zurück (Esc)" onClick={() => setAll(null)} />
          <span className="rd-tr rd-sp">{card.icon ? `${card.icon} ` : ""}{card.title}</span>
          <span className="bz-cnt rd-num">{card.rows.length}</span>
        </div>
        <div className="bz-rows">{card.rows.map((r) => rowEl(r, card))}</div>
        {ctx.node}
      </div>
    );
  }

  return (
    <>
      {label && <p className="bz-comm">{label}</p>}
      {s?.error && (
        <p className="bz-warn" role="status">
          {s.error}
        </p>
      )}
      {cards.map((card) => {
        const folded = !!view.folded[`${c}|${card.key}`];
        const size = view.size[`${c}|${card.key}`] ?? DEFAULT_ROWS;
        const empty = !card.rows.length;
        // An empty Favoriten card only shows while something is dragged, as a place to drop it.
        if (card.key === "starred" && empty && !(drag?.kind === "row")) return null;
        // Buzz (SidebarCardResize.tsx clip): the open conversation never hides past the edge; it shows as one
        // more row under the last one, until another is opened.
        const at = open ? card.rows.findIndex((r) => r.id === open.id) : -1;
        const shown = folded ? [] : at >= size ? [...card.rows.slice(0, size), card.rows[at]] : card.rows.slice(0, size);
        const more = folded ? 0 : card.rows.length - shown.length;
        // Buzz (SidebarCardResize waitingPastEdge): rows past the edge that wait on Alex (unmuted, a DM, a mention or
        // a followed thread) take the foot's place from "Alle anzeigen" as "N weitere ungelesen"; a click opens the
        // card just far enough to show the lowest one.
        const shownIds = new Set(shown.map((r) => r.id));
        const past = folded ? [] : card.rows.map((r, i) => [r, i] as const).filter(([r]) => !shownIds.has(r.id) && r.needs && !muted.has(r.id));
        const lowest = past.length ? past[past.length - 1][1] : -1;
        const unread = card.rows.reduce((n, r) => n + (muted.has(r.id) ? 0 : r.unread), 0);
        return (
          <section
            key={card.key}
            className={cx("bz-card", over === card.key && "drop", drag?.kind === "card" && drag.id === card.key && "dragging")}
            aria-label={card.title}
            data-card={card.key}
            {...dropOn(card.key)}
          >
            <div
              className="bz-ch-h"
              draggable={!!s?.writable}
              onDragStart={(e) => dragStart(e, "card", card.key)}
              onDragEnd={dragEnd}
              onContextMenu={(e) => ctx.show(e, cardMenu(card))}
            >
              <button type="button" className="bz-fold" aria-expanded={!folded} onClick={() => setView((v) => { const f = { ...v.folded }; if (folded) delete f[`${c}|${card.key}`]; else f[`${c}|${card.key}`] = true; return { ...v, folded: f }; })}>
                {card.icon && <span className="bz-wicon" aria-hidden="true">{card.icon}</span>}
                <span className="rd-tr">{card.title}</span>
                <Icon name={folded ? "right" : "down"} size={11} />
                {folded && unread > 0 && <span className="bz-cnt rd-num">{unread}</span>}
              </button>
              <span className="rd-sp" />
              {card.hidden > 0 && <span className="bz-filt" data-tip={`${card.hidden} ausgeblendet (Filter)`}>Filter</span>}
              <IconButton className="bz-more" icon="dots" label={`${card.title}: Sortieren, Filter, Ordnen`} onClick={(e) => ctx.showAt(e.currentTarget, cardMenu(card), true)} />
            </div>
            {!folded && (
              <div className="bz-rows">
                {shown.map((r) => rowEl(r, card))}
                {empty && <p className="bz-empty">{drag ? "Hierher ziehen" : card.hidden ? "Nichts im Filter" : "Leer: Kanäle hierher ziehen oder über ihr Menü verschieben"}</p>}
              </div>
            )}
            {!folded && (more > 0 || size !== DEFAULT_ROWS) && (
              <div className="bz-foot">
                {past.length > 0 ? (
                  <button type="button" className="bz-link waits" aria-label={`${past.length} weitere ungelesen in ${card.title}`} onClick={() => setView((v) => ({ ...v, size: { ...v.size, [`${c}|${card.key}`]: lowest + 1 >= card.rows.length ? ALL_ROWS : lowest + 1 } }))}>
                    {past.length} weitere ungelesen <span className="bz-dot" aria-hidden="true" />
                  </button>
                ) : (
                  more > 0 && (
                    <button type="button" className="bz-link" onClick={() => setAll(card.key)}>
                      Alle anzeigen <span className="rd-num">{card.rows.length}</span>
                    </button>
                  )
                )}
                <span className="rd-sp" />
                <SizeControl size={size} total={card.rows.length} onSize={(n) => setView((v) => ({ ...v, size: { ...v.size, [`${c}|${card.key}`]: n } }))} />
              </div>
            )}
          </section>
        );
      })}
      {s?.writable && (
        <button type="button" className="bz-new" onClick={(e) => ctx.showAt(e.currentTarget, [{ label: "Neue Gruppe …", icon: "plus", ask: "Name der neuen Gruppe", submit: (t) => createAndMove(null, t) }])}>
          <Icon name="plus" size={13} /> Neue Gruppe
        </button>
      )}
      {ctx.node}
    </>
  );
}

/** The card's height in rows, kept on this device (Buzz: drag its bottom edge). Here: fewer / more, and all. */
function SizeControl({ size, total, onSize }: { size: number; total: number; onSize: (n: number) => void }) {
  return (
    <span className="bz-size">
      <IconButton icon="up" size={12} label="Weniger Zeilen" disabled={size <= 3} onClick={() => onSize(Math.max(3, Math.min(size, total) - 3))} />
      <IconButton icon="down" size={12} label="Mehr Zeilen" disabled={size >= total} onClick={() => onSize(size >= ALL_ROWS ? size : size + 5)} />
    </span>
  );
}

function RowButton({ ch, on, muted, dragging, draggable, onDragStart, onDragEnd, onOpen, onMenu, onMenuAt, card }: { ch: SideCh; on: boolean; muted: boolean; dragging?: boolean; draggable?: boolean; onDragStart?: (e: DragEvent) => void; onDragEnd?: () => void; onOpen: () => void; onMenu?: (e: React.MouseEvent) => void; onMenuAt?: (el: HTMLElement) => void; card?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const unread = !on && !!ch.unread && !muted;
  // Buzz WorkingAgentsBadge: an agent at work here (its typing pulse, in the channel or any of its threads).
  const working = useTypers(ch.c, (t) => t.ch === ch.id && t.bot).length > 0;
  // Shift+F10 or the menu key open the row's menu from the keyboard, like a right-click.
  const key = (e: KeyboardEvent) => {
    if (onMenuAt && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      onMenuAt(ref.current!);
    }
  };
  return (
    <div ref={ref} className={cx("bz-row", on && "on", unread && "u", muted && "mute", dragging && "dragging")} draggable={draggable} onDragStart={onDragStart} onDragEnd={onDragEnd} onContextMenu={onMenu} data-row={ch.id} data-in={card}>
      <button type="button" className="bz-rowb" onClick={onOpen} onKeyDown={key} aria-current={on ? "true" : undefined}>
        {ch.dm ? <BuzzFace name={ch.name} picture={ch.picture} size={20} /> : <span className="bz-hash" aria-hidden="true">#</span>}
        <span className="rd-tr rd-sp">{ch.name}</span>
        {muted && <Icon name="micOff" size={12} />}
        {working && (
          <span className="bz-wbadge" role="img" aria-label={`Ein Agent arbeitet in ${ch.dm ? ch.name : "#" + ch.name}`}>
            <span className="bz-dots">
              <span />
              <span />
              <span />
            </span>
          </span>
        )}
        {!on && !!ch.unread && <span className={cx("bz-n rd-num", muted && "q")} aria-label={`${ch.unread} ungelesen`}>{ch.unread}</span>}
      </button>
      {onMenuAt && <IconButton className="bz-rmore" icon="dots" size={13} label={`${ch.name}: Aktionen`} onClick={(e) => onMenuAt(e.currentTarget.parentElement as HTMLElement)} />}
    </div>
  );
}

