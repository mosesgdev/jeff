// Fokusmodus (Alex, 20 Dec, after Dia's focus mode): ⌘⇧F hides the navigation (rail or navbar) and the side columns,
// the content takes the whole window. Kept per device (localStorage). See DESIGN.md "Navigation".
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

const KEY = "jeff.focus";
const HINTED = "jeff.focus.hinted";
const subs = new Set<() => void>();
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* not remembered */
  }
};
let on = (() => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();
/** The one-time hint: true from the first switch-on on this device until it fades (index.tsx). */
let hint = false;

const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useFocusMode = () => useSyncExternalStore(sub, () => on);
export const useFocusHint = () => useSyncExternalStore(sub, () => hint);
export const isFocusMode = () => on;

export function setFocusMode(next: boolean) {
  if (next === on) return;
  const apply = () => {
    on = next;
    store(KEY, next ? "1" : "0");
    try {
      if (next && localStorage.getItem(HINTED) !== "1") (hint = true, store(HINTED, "1"));
    } catch {
      /* no hint */
    }
    if (!next) hint = false;
    subs.forEach((f) => f());
  };
  // A soft change (≤150 ms): the browser cross-fades the old and the new layout, so nothing jumps. Without View
  // Transitions, or with reduced motion, it changes at once.
  const vt = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;
  if (!vt || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
  const root = document.documentElement;
  root.classList.add("vt-focus");
  void vt
    .call(document, () => flushSync(apply))
    .finished.finally(() => root.classList.remove("vt-focus"));
}

export const toggleFocusMode = () => setFocusMode(!on);
export const endFocusHint = () => {
  if (!hint) return;
  hint = false;
  subs.forEach((f) => f());
};
