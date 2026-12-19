// Navigation form (Alex, 19 Dec): the collapsed rail on the left (default) or the navbar on top, switched with ⌘⇧S
// (also Ansicht → "Navigation oben/links"). Kept per device (localStorage), so it survives a restart.
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export type NavMode = "left" | "top";
const KEY = "jeff.nav";
const subs = new Set<() => void>();
const read = (): NavMode => {
  try {
    return localStorage.getItem(KEY) === "top" ? "top" : "left";
  } catch {
    return "left";
  }
};
let mode: NavMode = read();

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
