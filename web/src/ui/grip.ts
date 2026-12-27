// Draggable dividers between the columns of a work view (Bereich list | session | browser or terminal).
// Widths are CSS variables on the row, kept in localStorage; a double click on a divider resets it.
// While a divider moves, the browser pane's Chromium view steps aside (it would swallow the pointer).
import { useEffect, useState } from "react";

/** Window event: true while a divider is dragged (SessionPane hides the browser view meanwhile). */
export const DRAG_EVENT = "jeff-pane-drag";
/** Window event: true when a browser or terminal pane opens beside a session, false when none is open. */
export const PANE_EVENT = "jeff-pane-open";
/** The last PANE_EVENT's value. A session opened with its pane already showing announces it in its own effect, which
 *  runs before the effect of the thread pane around it subscribes: that one reads this instead of missing it. */
let paneShowing = false;
export const paneOpen = () => paneShowing;
/** Is a browser (or anything in Vollbild) in front beside the conversation? */
export function usePaneOpen() {
  const [on, setOn] = useState(paneOpen);
  useEffect(() => {
    const f = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    // A pane that showed from the start announced it before this listener existed.
    setOn(paneOpen());
    window.addEventListener(PANE_EVENT, f);
    return () => window.removeEventListener(PANE_EVENT, f);
  }, []);
  return on;
}
export function announcePane(on: boolean) {
  paneShowing = on;
  window.dispatchEvent(new CustomEvent(PANE_EVENT, { detail: on }));
}

export const savedWidth = (key: string) => {
  try {
    return Number(localStorage.getItem(key) || 0) || null;
  } catch {
    return null;
  }
};
export const saveWidth = (key: string, w: number | null) => {
  try {
    if (w) localStorage.setItem(key, String(Math.round(w)));
    else localStorage.removeItem(key);
  } catch {
    /* a convenience */
  }
};

/** Follows the pointer from a divider's pointerdown until it is released. */
export function dragDivider(e: React.PointerEvent, move: (x: number) => void, end?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  window.dispatchEvent(new CustomEvent(DRAG_EVENT, { detail: true }));
  document.body.classList.add("rd-dragging");
  // only the divider in hand shows its line (Alex, 23 Dec: not every divider at once, not a folded list's)
  const grip = e.currentTarget as HTMLElement;
  grip.classList.add("is-dragging");
  const mv = (m: PointerEvent) => move(m.clientX);
  const up = () => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", up);
    document.body.classList.remove("rd-dragging");
    grip.classList.remove("is-dragging");
    end?.();
    window.dispatchEvent(new CustomEvent(DRAG_EVENT, { detail: false }));
  };
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", up);
}
