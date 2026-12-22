// The thread pane: one pattern for every list that opens a thread (a Bereich's sessions, a Buzz channel's
// threads). The list stays on the left and narrows to a column, the thread opens on the right with its own
// close. Esc closes the thread. On a narrow window the thread takes the whole stage. See DESIGN.md, "Thread pane".
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "./ui.tsx";
import { claimSide } from "./sideButton.ts";
import { PANE_EVENT, dragDivider, paneOpen, saveWidth, savedWidth } from "./grip.ts";

const LIST_W = "jeff-split-list";
/** The list's narrowest width (tokens.css --list-min): titles keep at least 24 letters a line. */
const LIST_MIN = 280;

/** For the thread in the pane: is the list folded away, and how to pull it open again (the session's "Liste" button). */
const SplitCtx = createContext<{ folded: boolean; unfold: () => void } | null>(null);
export const useSplit = () => useContext(SplitCtx);

/** `listWidth`: the narrow list's start width in px; unset = as last dragged on this device (localStorage), else 340. */
export function ThreadSplit({ list, pane, onClose, className, listWidth }: { list: ReactNode; pane: ReactNode | null; onClose: () => void; className?: string; listWidth?: number }) {
  const open = !!pane;
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      // A menu, a dialog or a field that handles Esc itself goes first.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.("[role=menu], [role=dialog]")) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose]);
  // While a browser or terminal is open beside the thread, the list folds away to give it room ("fold");
  // dragging the divider out again keeps it open until that pane closes.
  const [fold, setFold] = useState(paneOpen);
  useEffect(() => {
    const f = (e: Event) => setFold((e as CustomEvent<boolean>).detail);
    // A pane that showed from the start announced it before this listener existed.
    setFold(paneOpen());
    window.addEventListener(PANE_EVENT, f);
    return () => window.removeEventListener(PANE_EVENT, f);
  }, []);
  const [keep, setKeep] = useState(false);
  useEffect(() => void (!fold && setKeep(false)), [fold]);
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (listWidth) return;
    const w = savedWidth(LIST_W);
    if (w) row.current?.style.setProperty("--split-list", `${w}px`);
  }, []);
  const folded = open && fold && !keep;
  // folded, the rail's sidebar button brings the list back (sideButton.ts)
  useEffect(() => (folded ? claimSide({ label: "Liste zeigen", rank: 1, run: () => setKeep(true) }) : undefined), [folded]);
  const down = (e: React.PointerEvent) => {
    const el = row.current;
    if (!el) return;
    const left = el.getBoundingClientRect().left;
    // where in the divider the pointer took hold: the list's edge keeps that distance (the divider may straddle the
    // edge, or, beside a session card, be the 12px gap after it)
    const list = el.querySelector<HTMLElement>(":scope > .rd-split-l");
    const off = folded || !list ? 0 : e.clientX - list.getBoundingClientRect().right;
    let w = 0;
    dragDivider(
      e,
      (x) => {
        const raw = x - left - off;
        if (folded && raw > 120) setKeep(true);
        w = Math.round(Math.max(LIST_MIN, Math.min(560, raw)));
        el.style.setProperty("--split-list", `${w}px`);
      },
      () => w && saveWidth(LIST_W, w),
    );
  };
  const reset = () => (saveWidth(LIST_W, null), row.current?.style.removeProperty("--split-list"), setKeep(false));
  return (
    <div ref={row} className={cx("rd-split", open && "open", folded && "folded", className)} style={listWidth ? ({ "--split-list": `${listWidth}px` } as CSSProperties) : undefined}>
      <div className="rd-split-l">{list}</div>
      {open && <div className="rd-grip rd-split-grip" role="separator" aria-orientation="vertical" aria-label={folded ? "Liste aufziehen" : "Breite ziehen (Doppelklick: Standard)"} data-tip={folded ? "Liste aufziehen" : undefined} onPointerDown={down} onDoubleClick={reset} />}
      {open && (
        <section className="rd-split-r">
          <SplitCtx.Provider value={{ folded, unfold: () => setKeep(true) }}>{pane}</SplitCtx.Provider>
        </section>
      )}
    </div>
  );
}
