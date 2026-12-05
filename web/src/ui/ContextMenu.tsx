// Right-click menus: one component for every row that has actions (sessions, Buzz threads, mails). It opens
// at the pointer, stays inside the window, closes on a choice, outside click or Esc, and is reachable from the
// keyboard through the row's "…" button (same menu). An item marked `danger` asks once more before it runs.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, Menu, MenuItem, useDismiss, type IconName } from "./ui.tsx";

export type CtxItem =
  | { label: string; icon?: IconName; run: () => void; danger?: string; disabled?: boolean }
  | { sep: true }
  | { heading: string };

type Open = { x: number; y: number; items: CtxItem[] };

export function useContextMenu() {
  const [open, setOpen] = useState<Open | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => (setOpen(null), setConfirm(null));
  useDismiss(!!open, close, ref);
  // Keep the menu inside the window.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(open.x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(open.y, innerHeight - r.height - 8)) });
  }, [open]);

  const show = (e: { clientX: number; clientY: number; preventDefault: () => void }, items: CtxItem[]) => {
    e.preventDefault();
    setConfirm(null);
    setOpen({ x: e.clientX, y: e.clientY, items });
  };
  /** For a "…" button: opens below the button. */
  const showAt = (el: HTMLElement, items: CtxItem[]) => {
    const r = el.getBoundingClientRect();
    setConfirm(null);
    setOpen({ x: r.left, y: r.bottom + 4, items });
  };

  const node: ReactNode = open ? (
    <div ref={ref} style={{ position: "fixed", left: pos?.left ?? open.x, top: pos?.top ?? open.y, visibility: pos ? "visible" : "hidden", zIndex: 80, minWidth: 220 }}>
      <Menu label="Aktionen">
        {open.items.map((it, i) => {
          if ("sep" in it) return i === 0 || "sep" in (open.items[i - 1] ?? {}) ? null : <div key={i} className="rd-sep" />;
          if ("heading" in it)
            return (
              <div key={i} className="rd-lbl">
                {it.heading}
              </div>
            );
          const asking = confirm === i;
          return (
            <MenuItem
              key={i}
              disabled={it.disabled}
              className={it.danger ? "rd-mi-danger" : undefined}
              autoFocus={i === open.items.findIndex((x) => "run" in x && !x.disabled)}
              onClick={() => {
                if (it.danger && !asking) return setConfirm(i);
                close();
                it.run();
              }}
            >
              {it.icon && <Icon name={it.icon} size={14} />}
              <span>{asking ? it.danger : it.label}</span>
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
