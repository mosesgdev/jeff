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

/** The Bereich's context column (Alex, 22 Dec, like the project sidebar of Claude Desktop). From 1101px it stands
 *  beside the middle while the navbar's switch is on (jeff.side.off; the rail has no switch). Up to 1100px it starts
 *  closed and the same switch opens it as a sheet over the content from the right (`sheet`, never remembered, so the
 *  choice for wide windows stays). Its cards never move into the middle. */
export const SIDE_MIN_WIDTH = 1101;
export type SideShow = "column" | "sheet" | null;
export const sideShown = (width: number, top: boolean, off: boolean, sheet: boolean): SideShow =>
  width >= SIDE_MIN_WIDTH ? (top && off ? null : "column") : sheet ? "sheet" : null;

/** A project with its coordinator on (Alex, 23 Dec: "Das ist nur ein Chat. Wo ist meine Sidebar?"): its column
 *  (Sessions, Artefakte, Kontext) belongs to the view. It stands beside the conversation from 900px (320px wide up
 *  to 1100), on by default; its own choice (`jeff.side.coord.off`), so an old jeff.side.off never hides it here.
 *  Narrower it is the sheet from the right, as elsewhere. */
export const COORD_SIDE_MIN_WIDTH = 900;
/** With the browser open beside the conversation the column stays only from here (Alex, 27 Dec: chat, page and column
 *  never lie on each other): the chat keeps its 360px and the page about 480px. Narrower the column folds away until the
 *  browser closes, as the Bereich list does beside a session; the switch then opens it as the sheet. */
export const COORD_SIDE_BROWSER_MIN_WIDTH = 1280;
export const coordSideShown = (width: number, off: boolean, sheet: boolean): SideShow => (width >= COORD_SIDE_MIN_WIDTH ? (off ? null : "column") : sheet ? "sheet" : null);
