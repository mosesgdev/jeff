// Right-click menus: one component for every row that has actions (sessions, Buzz threads, mails). It opens
// at the pointer, stays inside the window, closes on a choice, outside click or Esc, and is reachable from the
// keyboard through the row's "…" button (same menu). An item marked `danger` asks once more before it runs.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Field, Icon, Menu, MenuItem, useDismiss, type IconName } from "./ui.tsx";

/** `ask`: the item turns into a one-line field in place (its value is the placeholder); Enter hands the text to
 *  `submit` (the menu closes once it resolves to something other than null), Esc goes back to the item. */
export type CtxItem =
  | { label: string; icon?: IconName; run: () => void; danger?: string; disabled?: boolean; /** its hotkey, quiet at the end */ kbd?: string }
  | { label: string; icon?: IconName; ask: string; submit: (text: string) => Promise<unknown> }
  | { sep: true }
  | { heading: string }
  /** A block filled from data that may still be loading (a session's projects): built again whenever `watch`
   *  fires while the menu is open, so a menu opened before the data came fills in instead of staying short. */
  | { live: () => CtxItem[]; watch: (fn: () => void) => () => void };

/** The items as shown: live blocks built now. */
export const flatItems = (items: CtxItem[]): Exclude<CtxItem, { live: unknown }>[] => items.flatMap((it) => ("live" in it ? flatItems(it.live()) : [it]));

/** The field an `ask` item (or a menu row like "Neues Projekt") turns into: Enter submits, Esc cancels only the field. */
export function AskField({ placeholder, submit, onCancel, className }: { placeholder: string; submit: (text: string) => Promise<unknown>; onCancel: () => void; className?: string }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={className ?? "rd-ask"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.trim()) return onCancel();
        if (busy) return;
        setBusy(true);
        void submit(v.trim()).finally(() => setBusy(false));
      }}
    >
      <Field
        autoFocus
        value={v}
        disabled={busy}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), onCancel())}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </form>
  );
}

type Open = { x: number; y: number; items: CtxItem[]; end?: boolean };

export function useContextMenu() {
  const [open, setOpen] = useState<Open | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // The "…" button that opened the menu gets the focus back when it closes (Esc, a pick), unless the click went elsewhere.
  const opener = useRef<HTMLElement | null>(null);
  // A closing menu stays 100ms as it was and fades (softer than its 120ms entrance), then goes.
  const [leaving, setLeaving] = useState<{ open: Open; pos: { left: number; top: number } } | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const close = () => {
    const { open, pos } = now.current; // useDismiss keeps the close of the render that opened the menu
    if (open && pos) {
      setLeaving({ open, pos });
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
      leaveTimer.current = setTimeout(() => setLeaving(null), 100);
    }
    setOpen(null), setConfirm(null), setAsking(null);
    const a = document.activeElement;
    if (opener.current && (!a || a === document.body || ref.current?.contains(a))) opener.current.focus();
    opener.current = null;
  };
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const now = useRef({ open, pos });
  now.current = { open, pos };
  useDismiss(!!open, close, ref);
  // Live blocks: rebuilt while open when their data changes. A grown menu forgets a half-done confirm or field
  // (its index moved) and is placed again.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const offs = open.items.flatMap((it) => ("live" in it ? [it.watch(() => setTick((n) => n + 1))] : []));
    return () => offs.forEach((f) => f());
  }, [open]);
  const flat = open ? flatItems(open.items) : null;
  const size = flat?.length ?? 0;
  const seen = useRef(size);
  useEffect(() => {
    if (seen.current !== size) setConfirm(null), setAsking(null);
    seen.current = size;
  }, [size]);
  // Keep the menu inside the window; taller than the window, it scrolls (max-height below).
  useLayoutEffect(() => {
    if (!open || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    const x = open.end ? open.x - r.width : open.x;
    setPos({ left: Math.max(8, Math.min(x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(open.y, innerHeight - r.height - 8)) });
  }, [open, size]);
  // The menu is placed hidden first, so autoFocus finds nothing: focus its first usable item once it shows.
  useEffect(() => {
    if (pos && ref.current && !ref.current.contains(document.activeElement)) ref.current.querySelector<HTMLElement>(".rd-mi:not(:disabled)")?.focus();
  }, [pos]);

  const show = (e: { clientX: number; clientY: number; preventDefault: () => void }, items: CtxItem[]) => {
    e.preventDefault();
    opener.current = null;
    setConfirm(null);
    setAsking(null);
    setLeaving(null);
    setOpen({ x: e.clientX, y: e.clientY, items });
  };
  /** For a "…" button: opens below the button (`end`: its right edge on the button's, for a button at the right edge). */
  const showAt = (el: HTMLElement, items: CtxItem[], end?: boolean) => {
    const r = el.getBoundingClientRect();
    opener.current = el;
    setConfirm(null);
    setAsking(null);
    setLeaving(null);
    setOpen({ x: end ? r.right : r.left, y: r.bottom + 4, items, end });
  };

  // Arrow keys move between the usable items (wrapping), Home/End jump to the first/last.
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (e.target as Element).closest("input, textarea")) return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(".rd-mi:not(:disabled)") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[n].focus();
  };

  void tick;
  const shown = open ?? leaving?.open ?? null;
  const items = shown ? (open ? flat! : flatItems(shown.items)) : [];
  const at = open ? pos : (leaving?.pos ?? null);
  const node: ReactNode = shown ? (
    <div ref={open ? ref : undefined} onKeyDown={onKey} style={{ position: "fixed", left: at?.left ?? shown.x, top: at?.top ?? shown.y, visibility: at ? "visible" : "hidden", zIndex: 80, minWidth: 180 }}>
      <Menu label="Aktionen" className={open ? "rd-ctxm" : "rd-ctxm out"}>
        {items.map((it, i) => {
          if ("sep" in it) return i === 0 || "sep" in (items[i - 1] ?? {}) ? null : <div key={i} className="rd-sep" />;
          if ("heading" in it)
            return (
              <div key={i} className="rd-lbl">
                {it.heading}
              </div>
            );
          if ("ask" in it)
            return asking === i ? (
              <AskField key={i} placeholder={it.ask} submit={(t) => it.submit(t).then((r) => r !== null && close())} onCancel={() => setAsking(null)} />
            ) : (
              <MenuItem key={i} onClick={() => setAsking(i)}>
                {it.icon && <Icon name={it.icon} size={14} />}
                <span>{it.label}</span>
              </MenuItem>
            );
          const sure = confirm === i;
          return (
            <MenuItem
              key={i}
              disabled={it.disabled}
              className={it.danger ? "rd-mi-danger" : undefined}
              autoFocus={i === items.findIndex((x) => "run" in x && !x.disabled)}
              onClick={() => {
                if (it.danger && !sure) return setConfirm(i);
                close();
                it.run();
              }}
            >
              {it.icon && <Icon name={it.icon} size={14} />}
              <span>{sure ? it.danger : it.label}</span>
              {it.kbd && !sure && <kbd className="rd-mi-kbd">{it.kbd}</kbd>}
            </MenuItem>
          );
        })}
      </Menu>
    </div>
  ) : null;

  // Into the app's root: a pane with backdrop-filter (the glass session pane) would otherwise become the
  // menu's containing block and push it out of sight.
  const root = typeof document !== "undefined" ? document.querySelector(".rd-root") : null;
  return { show, showAt, node: node && root ? createPortal(node, root) : node, isOpen: !!open };
}
