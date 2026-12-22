// Navigation form: the navbar on top (default, Alex 22 Dec: the only form he uses) or the collapsed rail on the left,
// switched with ⌘⇧S (also Ansicht → "Navigation oben/links"). Kept per device (localStorage), so it survives a
// restart; a stored "left" stays valid. Without a stored value (or without storage) it is "top".
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export type NavMode = "left" | "top";
const KEY = "jeff.nav";
const subs = new Set<() => void>();
export const readNavMode = (): NavMode => {
  try {
    return localStorage.getItem(KEY) === "left" ? "left" : "top";
  } catch {
    return "top";
  }
};
let mode: NavMode = readNavMode();

export const useNavMode = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => mode);

export function setNavMode(next: NavMode) {
  if (next === mode) return;
  const apply = () => {
    mode = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* not remembered */
    }
    subs.forEach((f) => f());
  };
  // A soft change of form: the browser cross-fades the old and the new layout (View Transitions), so the list
  // never jumps. Without it, or with reduced motion, it changes at once.
  const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
  if (vt && !matchMedia("(prefers-reduced-motion: reduce)").matches) vt.call(document, () => flushSync(apply));
  else apply();
}

export const toggleNavMode = () => setNavMode(mode === "top" ? "left" : "top");

/** The Bereich's context column: shown only from 1101px (views.css) and while the navbar's switch is on (the rail
 *  has no switch). Not shown, its cards are folds in the middle and the switch does not look on (Alex, 22 Dec). */
export const SIDE_MIN_WIDTH = 1101;
export const sideColumnShown = (width: number, top: boolean, off: boolean) => width >= SIDE_MIN_WIDTH && !(top && off);
