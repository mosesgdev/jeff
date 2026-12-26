// The thread pane: one pattern for every list that opens a thread (a Bereich's sessions, a Buzz channel's
// threads). The list stays on the left and narrows to a column, the thread opens on the right with its own
// close. Esc closes the thread. On a narrow window the thread takes the whole stage. See DESIGN.md, "Thread pane".
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { IconButton, Icon, cx, useLeaving } from "./ui.tsx";
import { claimSide } from "./sideButton.ts";
import { PANE_EVENT, dragDivider, paneOpen, saveWidth, savedWidth } from "./grip.ts";

const LIST_W = "jeff-split-list";
/** The list's narrowest width (tokens.css --list-min): titles keep at least 24 letters a line. */
const LIST_MIN = 280;
/** What the session row wants beside a pane (Alex, 23 Dec): the chat its 560px, the divider, the pane at least 640px
 *  (views.css --chat-min). The list stays open only beside that; below it the chat shrinks, down to 360px. */
const ROW_WANT = 560 + 12 + 640;
/** The list overlay's way out (shell.css rd-peek-out). */
const PEEK_OUT = 200;
/** Narrower than this, the chat's strip beside the overlay is covered too. */
const PEEK_STRIP = 200;
/** The list's divider. */
const GRIP = 12;

/** For the thread in the pane: is the list folded away, and how to pull it open again (the session's "Liste" button). */
const SplitCtx = createContext<{ folded: boolean; unfold: () => void; need: number } | null>(null);
export const useSplit = () => useContext(SplitCtx);

const showLabel = (need: number) => (need ? `Liste zeigen, ${need} ${need === 1 ? "braucht" : "brauchen"} dich` : "Liste zeigen");
/** "Liste zeigen" in the head of what is open, while the list beside it is folded away: with the number of lines its
 *  "Braucht dich" has (none: no number). */
export function ListButton() {
  const split = useSplit();
  const n = useLeaving(split?.need || null);
  if (!split?.folded) return null;
  return (
    <IconButton
      icon={
        <>
          <Icon name="rail" size={14} />
          {n.value !== null && (
            <span className={cx("rd-list-n", n.out && "out")} aria-hidden>
              {n.value > 99 ? "99+" : n.value}
            </span>
          )}
        </>
      }
      className="rd-list-btn"
      label={showLabel(split.need)}
      onClick={split.unfold}
    />
  );
}

/** `need`: what waits in the list (needRows), for "Liste zeigen". `listWidth`: the narrow list's start width in px; unset = as last dragged on this device (localStorage), else 340. */
export function ThreadSplit({ list, pane, onClose, className, listWidth, need = 0 }: { list: ReactNode; pane: ReactNode | null; onClose: () => void; className?: string; listWidth?: number; need?: number }) {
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
  // Room (Alex, 23 Dec): beside a pane the chat gets its 560px first, then the list its width, the pane the rest while it
  // keeps 640px (ROW_WANT). Not enough: the list folds away first, only then the chat shrinks (to 360px, views.css).
  // Wider again, the list comes back by itself if Alex had it open.
  const [rowW, setRowW] = useState(0);
  const [listW, setListW] = useState(() => Math.max(LIST_MIN, listWidth ?? savedWidth(LIST_W) ?? 340));
  const tight = rowW > 0 && rowW < listW + GRIP + ROW_WANT;
  // any Nebenbereich showing beside the thread (browser, terminal, sub-sessions, ...): hidden ones stay mounted
  const [side, setSide] = useState(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const room = () => setRowW(el.clientWidth);
    // no layout read here: this runs on every change in the chat
    const pane = () => setSide(!!el.querySelector(":scope > .rd-split-r .rd-pane:not([hidden])"));
    room();
    pane();
    const ro = new ResizeObserver(room);
    ro.observe(el);
    const mo = new MutationObserver(pane);
    mo.observe(el, { subtree: true, childList: true, attributeFilter: ["hidden"] });
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
  const folded = open && ((fold && !keep) || (side && tight));
  // Folded for room, "Liste zeigen" lays the list over the chat ("peek") instead of pushing the chat away: the chat
  // behind is dimmed and out of reach (scrim, inert); a pick in the list, a click on the scrim or Esc lays it back, with
  // its own 200ms way out ("out").
  const [peek, setPeek] = useState<false | "in" | "out">(false);
  useEffect(() => void (!folded && setPeek(false)), [folded]);
  const layBack = useCallback(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setPeek(false);
    setPeek((p) => (p ? "out" : p));
  }, []);
  useEffect(() => {
    if (peek !== "out") return;
    const t = setTimeout(() => setPeek(false), PEEK_OUT);
    return () => clearTimeout(t);
  }, [peek]);
  useEffect(() => {
    if (peek !== "in") return;
    const el = row.current?.querySelector<HTMLElement>(":scope > .rd-split-l");
    const out = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node)) layBack();
    };
    const pick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a, button, [role=button], [data-side-row]")) setTimeout(layBack, 0);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      layBack();
    };
    document.addEventListener("pointerdown", out, true);
    el?.addEventListener("click", pick);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", out, true);
      el?.removeEventListener("click", pick);
      window.removeEventListener("keydown", esc, true);
    };
  }, [peek, layBack]);
  // With room, the list glides back in (views.css: flex-basis 220ms, its rows keep their width meanwhile).
  const showList = useCallback(() => {
    if (!tight) return setKeep(true);
    // a strip of chat under 200px beside the overlay would read as a cut-off second column: then the overlay reaches
    // to the chat's right edge (the pane's divider); wider, the list keeps its width and the dimmed chat shows behind it
    const el = row.current;
    const col = el?.querySelector<HTMLElement>(":scope > .rd-split-r .rd-ses-col");
    if (el && col) {
      const right = col.getBoundingClientRect().right - el.getBoundingClientRect().left;
      if (right - listW < PEEK_STRIP) el.style.setProperty("--peek-w", `${Math.round(right)}px`);
      else el.style.removeProperty("--peek-w");
    }
    setPeek("in");
  }, [tight, listW]);
  // folded, the rail's sidebar button brings the list back (sideButton.ts)
  useEffect(() => (folded && !peek ? claimSide({ label: showLabel(need), rank: 1, run: showList }) : undefined), [folded, peek, showList, need]);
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
      () => w && (saveWidth(LIST_W, w), setListW(w)),
    );
  };
  const reset = () => (saveWidth(LIST_W, null), row.current?.style.removeProperty("--split-list"), setListW(Math.max(LIST_MIN, listWidth ?? 340)), setKeep(false));
  return (
    <div ref={row} className={cx("rd-split", open && "open", folded && "folded", peek && "peek", peek === "out" && "peek-out", className)} style={listWidth ? ({ "--split-list": `${listWidth}px` } as CSSProperties) : undefined}>
      <div className="rd-split-l">{list}</div>
      {open && <div className="rd-grip rd-split-grip" role="separator" aria-orientation="vertical" aria-label={folded ? "Liste aufziehen" : "Breite ziehen (Doppelklick: Standard)"} data-tip={folded ? "Liste aufziehen" : undefined} onPointerDown={down} onDoubleClick={reset} />}
      {open && (
        <section className="rd-split-r" inert={!!peek}>
          <SplitCtx.Provider value={{ folded: folded && !peek, unfold: showList, need }}>{pane}</SplitCtx.Provider>
        </section>
      )}
      {peek && <div className="rd-split-scrim" aria-hidden="true" onPointerDown={layBack} />}
    </div>
  );
}
