// Buzz's Activity in Jeff (docs/buzz-parity.md "Aktivität"; Buzz bundled/inbox InboxPage.tsx, InboxFilters.tsx,
// InboxRow.tsx, reaction-rows.ts): DMs, mentions, replies in threads Alex follows or takes part in, and reactions to
// his messages, newest first. Filters as in Buzz: the kind (Alle, Threads, Erwähnungen, DMs, Reaktionen), from whom
// (alle, Menschen, Agenten) and "Ungelesen", kept on this device. A row opens its conversation beside the list,
// where the normal composer answers. Right-click or "…": read/unread and follow/unfollow the thread.
// The Eingang stays Jeff's to-do list (reply drafts, done, later) from the same server state: reading here counts
// there, and this page adds no counter of its own to the app.
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { buzzActivity, buzzFollow, buzzRead, buzzUnread, onBuzzMsg, type BuzzActivityItem, type BuzzActor } from "../../lib/buzz.ts";
import { onLive } from "../../lib/live.ts";
import { plain } from "../../lib/buzzSnippet.ts";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import { Button, Icon, IconButton, Menu, MenuItem, Switch, Tabs, cx, useDismiss } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { dayLabel, hhmm } from "./shared.tsx";

export type ActivityView = "all" | "threads" | "mentions" | "dms" | "reactions";
export type ActivitySender = "everyone" | "humans" | "agents";
type Filter = { view: ActivityView; sender: ActivitySender; unread: boolean };
const FILTER_KEY = "jeff.buzz.activity.filter";
const VIEWS: [ActivityView, string][] = [
  ["all", "Alle"],
  ["threads", "Threads"],
  ["mentions", "Erwähnungen"],
  ["dms", "DMs"],
  ["reactions", "Reaktionen"],
];
const SENDERS: [ActivitySender, string][] = [
  ["everyone", "Allen"],
  ["humans", "Menschen"],
  ["agents", "Agenten"],
];
const KIND_OF: Record<Exclude<ActivityView, "all">, BuzzActivityItem["kind"]> = { threads: "thread", mentions: "mention", dms: "dm", reactions: "reaction" };

function readFilter(): Filter {
  try {
    const f = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}");
    return { view: VIEWS.some(([v]) => v === f.view) ? f.view : "all", sender: SENDERS.some(([v]) => v === f.sender) ? f.sender : "everyone", unread: f.unread === true };
  } catch {
    return { view: "all", sender: "everyone", unread: false };
  }
}

/** The list, kept current from the live stream (new messages, read state, follow choices). */
export function useActivity() {
  const [items, setItems] = useState<BuzzActivityItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    buzzActivity().then(
      (r) => (setItems(r.items), setError(null)),
      (e) => setError(String(e?.message ?? e)),
    );
  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const soon = () => (t && clearTimeout(t), (t = setTimeout(load, 400)));
    const offs = [onLive("buzz.read", soon), onLive("buzz.react", soon), onBuzzMsg(soon)];
    return () => {
      offs.forEach((f) => f());
      if (t) clearTimeout(t);
    };
  }, []);
  return { items, error, reload: load, setItems };
}

const when = (at: number) => {
  const day = dayLabel(at * 1000);
  if (day === "Heute") return hhmm(at * 1000);
  if (day === "Gestern") return day;
  const d = new Date(at * 1000);
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
};
const names = (people: BuzzActor[]) => {
  const n = people.map((p) => p.name);
  if (n.length > 3) return `${n[0]}, ${n[1]} und ${n.length - 2} weitere`;
  return n.length === 3 ? `${n[0]}, ${n[1]} und ${n[2]}` : n.join(" und ");
};
/** Where a row's message is: "DM" when the sender is the only other one there, else the DM's names or the channel. */
const where = (it: BuzzActivityItem) => (it.dm ? (it.channel === it.msg.from ? "DM" : `DM · ${it.channel}`) : `#${it.channel}`);
const preview = (it: BuzzActivityItem) => plain(it.msg.text).trim() || (it.msg.files?.length ? "Anhang" : "");
/** The thread a row can follow: a thread row's root, a reply's thread, a channel message's own (never a DM's). */
const followRoot = (it: BuzzActivityItem) => (it.dm ? null : (it.root ?? (it.kind === "mention" ? it.msg.id : null)));

export function BuzzActivity({ selected, onOpen, setNote, act }: { selected: string | null; onOpen: (it: BuzzActivityItem) => void; setNote: (t: string) => void; act: ReturnType<typeof useActivity> }) {
  const [f, setF] = useState<Filter>(readFilter);
  const set = (p: Partial<Filter>) => setF((x) => {
    const n = { ...x, ...p };
    localStorage.setItem(FILTER_KEY, JSON.stringify(n));
    return n;
  });
  const { items, error, reload, setItems } = act;
  const ctx = useContextMenu();
  const human = (p: { bot: boolean }) => (f.sender === "humans" ? !p.bot : f.sender === "agents" ? p.bot : true);
  const rows = useMemo(
    () =>
      (items ?? []).filter((it) => {
        if (f.view !== "all" && it.kind !== KIND_OF[f.view]) return false;
        if (f.unread && !it.unread) return false;
        return it.kind === "reaction" ? (it.by ?? []).some(human) : human(it.msg);
      }),
    [items, f],
  );
  // Reads and follows change the row at once; the live reload confirms it.
  const patch = (key: string, p: Partial<BuzzActivityItem>) => setItems((l) => l?.map((x) => (x.key === key ? { ...x, ...p } : x)) ?? l);
  const markRead = (it: BuzzActivityItem) => {
    patch(it.key, { unread: false, more: 0 });
    const o = it.kind === "dm" ? { channel: it.ch } : it.kind === "thread" ? { root: it.root! } : { msg: it.msg.id };
    buzzRead(it.community, o).catch((e) => (setNote(`Ging nicht: ${e.message ?? e}`), void reload()));
  };
  const markUnread = (it: BuzzActivityItem) => {
    patch(it.key, { unread: true });
    buzzUnread(it.community, it.msg.id).catch((e) => (setNote(`Ging nicht: ${e.message ?? e}`), void reload()));
  };
  const follow = (it: BuzzActivityItem, root: string, on: boolean) => {
    patch(it.key, { following: on });
    buzzFollow(it.community, root, on).then(
      (r) => r.note && setNote(r.note),
      (e) => (setNote(`Ging nicht: ${e.message ?? e}`), void reload()),
    );
  };
  const menu = (it: BuzzActivityItem): CtxItem[] => {
    const root = followRoot(it);
    const following = it.following ?? false;
    return [
      ...(it.kind === "reaction" ? [] : [it.unread ? { label: "Als gelesen markieren", icon: "check" as const, run: () => markRead(it) } : { label: "Als ungelesen markieren", icon: "unread" as const, run: () => markUnread(it) }]),
      ...(root ? [{ label: following ? "Thread nicht mehr folgen" : "Thread folgen", icon: following ? ("bellOff" as const) : ("bell" as const), run: () => follow(it, root, !following) }] : []),
    ];
  };
  const filtered = f.view !== "all" || f.sender !== "everyone" || f.unread;
  const caughtUp = f.unread && f.view === "all" && f.sender === "everyone";
  return (
    <div className="bz-act">
      <header className="bz-rh bz-act-h">
        <span className="bz-title">Aktivität</span>
      </header>
      <div className="bz-act-f">
        <Tabs value={f.view} options={VIEWS} onChange={(view) => set({ view })} />
        <FromMenu value={f.sender} onChange={(sender) => set({ sender })} />
        <Switch on={f.unread} onChange={(unread) => set({ unread })} label="Ungelesen" className="bz-act-sw" />
      </div>
      <div className="bz-act-l" role="list" aria-label="Aktivität">
        {items === null && !error ? (
          <p className="bz-act-q" role="status">
            Lade Aktivität …
          </p>
        ) : error && !items ? (
          <div className="bz-act-e" role="alert">
            <p>Aktivität ließ sich nicht laden.</p>
            <Button size="sm" onClick={() => void reload()}>
              Erneut versuchen
            </Button>
          </div>
        ) : !rows.length ? (
          <div className="bz-act-e" role="status">
            <Icon name={caughtUp ? "check" : "bell"} size={20} />
            <p className="bz-act-et">{f.view === "reactions" && f.sender === "everyone" ? "Noch keine Reaktionen." : caughtUp ? "Alles gelesen" : f.unread ? "Nichts Ungelesenes in dieser Ansicht" : "Keine Aktivität in dieser Ansicht"}</p>
            <p className="bz-act-ed">{f.view === "reactions" ? "Reagiert jemand auf deine Nachrichten, steht es hier." : caughtUp ? "Neue Antworten, Erwähnungen und DMs erscheinen hier." : "Erwähnungen, Direktnachrichten und Antworten in Threads, an denen du teilnimmst, erscheinen hier."}</p>
            {filtered && (
              <Button size="sm" onClick={() => set(caughtUp ? { unread: false } : { view: "all", sender: "everyone", unread: false })}>
                {caughtUp ? "Alles anzeigen" : "Filter zurücksetzen"}
              </Button>
            )}
          </div>
        ) : (
          rows.map((it) => <Row key={it.key} it={it} on={selected === it.key} onOpen={() => onOpen(it)} onRead={() => markRead(it)} onMenu={(e) => ctx.show(e, menu(it))} onMenuAt={(el) => ctx.showAt(el, menu(it), true)} />)
        )}
      </div>
      {ctx.node}
    </div>
  );
}

/** "Von" (Buzz's From): whose activity the list shows. Filled while it narrows the list. */
function FromMenu({ value, onChange }: { value: ActivitySender; onChange: (v: ActivitySender) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const label = `Von ${SENDERS.find(([v]) => v === value)![1]}`;
  return (
    <span className="bz-act-from" ref={ref}>
      <button type="button" className={cx("bz-act-fb", value !== "everyone" && "on")} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        Von
        <Icon name="down" size={14} />
      </button>
      {open && (
        <Menu label="Von" className="bz-act-fm">
          {SENDERS.map(([v, l]) => (
            <MenuItem key={v} role="menuitemradio" aria-checked={v === value} onClick={() => (onChange(v), setOpen(false))}>
              <span className="rd-sp">{l}</span>
              {v === value && <Icon name="check" size={14} />}
            </MenuItem>
          ))}
        </Menu>
      )}
    </span>
  );
}

function Row({ it, on, onOpen, onRead, onMenu, onMenuAt }: { it: BuzzActivityItem; on: boolean; onOpen: () => void; onRead: () => void; onMenu: (e: MouseEvent) => void; onMenuAt: (el: HTMLElement) => void }) {
  const rx = it.kind === "reaction";
  const who = rx ? names(it.by ?? []) : it.msg.from;
  const face = rx ? it.by?.[0] : { name: it.msg.from, picture: it.msg.picture, bot: it.msg.bot };
  const label = rx ? `${who} ${(it.by?.length ?? 0) > 1 ? "haben" : "hat"} mit ${(it.emoji ?? []).join(" ")} auf deine Nachricht reagiert` : `${who} in ${where(it)}`;
  return (
    <div className={cx("bz-arow", on && "on", it.unread && "unread")} role="listitem" data-act={it.key} onContextMenu={(e) => (e.preventDefault(), onMenu(e))}>
      <button type="button" className="bz-arow-b" aria-label={`Öffnen: ${label}`} aria-current={on || undefined} onClick={onOpen}>
        <span className="bz-arow-av">
          <BuzzFace name={face?.name ?? "?"} picture={face?.picture} bot={face?.bot} size={32} />
          {it.others.length > 0 && (
            <span className="bz-arow-st" aria-hidden="true">
              {it.others.slice(0, 3).map((p) => (
                <BuzzFace key={p.pubkey} name={p.name} picture={p.picture} bot={p.bot} size={14} />
              ))}
            </span>
          )}
        </span>
        <span className="bz-arow-c">
          <span className="bz-arow-h">
            <span className="bz-arow-n rd-tr">{who}</span>
            {rx ? (
              <span className="bz-arow-rx">
                {(it.by?.length ?? 0) > 1 ? "haben " : "hat "}
                {(it.emoji ?? []).join(" ")}
                {" reagiert"}
              </span>
            ) : (
              <span className="bz-arow-w rd-tr">{it.kind === "thread" ? `Thread in ${where(it)}` : where(it)}</span>
            )}
            <time className="bz-arow-t rd-num" dateTime={new Date(it.at * 1000).toISOString()}>
              {when(it.at)}
            </time>
          </span>
          <span className="bz-arow-p rd-tr">{preview(it)}</span>
          {rx && <span className="bz-arow-w2 rd-tr">in {where(it)}</span>}
          {it.more > 0 && <span className="bz-arow-w2 rd-tr">{`und ${it.more} weitere ${it.more === 1 ? "Nachricht" : "Nachrichten"}${it.others.length ? ` von ${names(it.others)}` : ""}`}</span>}
        </span>
        {it.unread && <span className="bz-arow-dot" aria-label="ungelesen" />}
      </button>
      <span className="bz-arow-a">
        {it.unread && <IconButton icon="check" size={16} label="Als gelesen markieren" onClick={onRead} />}
        <IconButton icon="dots" size={16} label="Aktionen" onClick={(e) => onMenuAt(e.currentTarget)} />
      </span>
    </div>
  );
}
