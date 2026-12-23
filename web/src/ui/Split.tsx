// The thread pane: one pattern for every list that opens a thread (a Bereich's sessions, a Buzz channel's
// threads). The list stays on the left and narrows to a column, the thread opens on the right with its own
// close. Esc closes the thread. On a narrow window the thread takes the whole stage. See DESIGN.md, "Thread pane".
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "./ui.tsx";
import { claimSide } from "./sideButton.ts";
import { PANE_EVENT, dragDivider, paneOpen, saveWidth, savedWidth } from "./grip.ts";

const LIST_W = "jeff-split-list";
/** The list's narrowest width (tokens.css --list-min): titles keep at least 24 letters a line. */
const LIST_MIN = 280;
/** The session row's floor beside a pane: chat 360 + area 360 + divider; below it the area lies over the chat as a
 *  sheet (views.css @container sesrow 731px). */
const ROW_MIN = 732;
/** The list's divider. */
const GRIP = 12;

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
  // Room (Alex, 23 Dec): beside a pane the list, its divider and the session row (chat >= 360px + area, the row's
  // floor ROW_MIN, views.css @container) must fit side by side; the list gives up to LIST_MIN first (CSS), then it folds
  // away instead of the chat disappearing. Wider again, it comes back by itself if Alex had it open.
  const [tight, setTight] = useState(false);
  // any Nebenbereich showing beside the thread (browser, terminal, sub-sessions, ...): hidden ones stay mounted
  const [side, setSide] = useState(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const room = () => {
      const w = el.clientWidth;
      setTight(w > 0 && w < LIST_MIN + GRIP + ROW_MIN);
      // the list never takes the room a Nebenbereich would need beside the chat: it is that narrow already, so opening
      // one moves nothing (shell.css, views.css --list-fit; UX-Rundgang "Chat bleibt stehen")
      if (w > 0) el.style.setProperty("--list-fit", `${Math.max(LIST_MIN, w - GRIP - ROW_MIN)}px`);
    };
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
  // Folded for room, "Liste zeigen" lays the list over the chat's edge ("peek") instead of pushing the chat away; a
  // pick in it, a click beside it or Esc lays it back.
  const [peek, setPeek] = useState(false);
  useEffect(() => void (!folded && setPeek(false)), [folded]);
  useEffect(() => {
    if (!peek) return;
    const el = row.current?.querySelector<HTMLElement>(":scope > .rd-split-l");
    const out = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node)) setPeek(false);
    };
    const pick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a, button, [role=button], [data-side-row]")) setTimeout(() => setPeek(false), 0);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setPeek(false);
    };
    document.addEventListener("pointerdown", out, true);
    el?.addEventListener("click", pick);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", out, true);
      el?.removeEventListener("click", pick);
      window.removeEventListener("keydown", esc, true);
    };
  }, [peek]);
  // With room, the list glides back in (views.css: flex-basis 220ms, its rows keep their width meanwhile).
  const showList = useCallback(() => (tight ? setPeek(true) : setKeep(true)), [tight]);
  // folded, the rail's sidebar button brings the list back (sideButton.ts)
  useEffect(() => (folded && !peek ? claimSide({ label: "Liste zeigen", rank: 1, run: showList }) : undefined), [folded, peek, showList]);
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
    <div ref={row} className={cx("rd-split", open && "open", folded && "folded", peek && "peek", className)} style={listWidth ? ({ "--split-list": `${listWidth}px` } as CSSProperties) : undefined}>
      <div className="rd-split-l">{list}</div>
      {open && <div className="rd-grip rd-split-grip" role="separator" aria-orientation="vertical" aria-label={folded ? "Liste aufziehen" : "Breite ziehen (Doppelklick: Standard)"} data-tip={folded ? "Liste aufziehen" : undefined} onPointerDown={down} onDoubleClick={reset} />}
      {open && (
        <section className="rd-split-r">
          <SplitCtx.Provider value={{ folded: folded && !peek, unfold: showList }}>{pane}</SplitCtx.Provider>
        </section>
      )}
    </div>
  );
}
