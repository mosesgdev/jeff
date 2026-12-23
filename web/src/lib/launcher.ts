// The navbar's search field is the Mac launcher (⌘Space, mac/): the shell opens its panel (app/launcher.cjs). Without
// one that answers (launcher not running, older shell, a plain browser tab) the field is what ⌘J is: Jeff's page with
// the cursor in its text field.
import { useEffect, useState } from "react";
import { shell } from "./api.ts";

/** The running launcher ({ shortcut }, "" = taken by another app), or null. Asked again when the window comes back. */
export function useLauncher(): { shortcut: string } | null {
  const [on, setOn] = useState<{ shortcut: string } | null>(null);
  useEffect(() => {
    const l = shell()?.launcher;
    if (!l) return;
    let gone = false;
    const ask = () => void l.status().then((s) => gone || setOn((x) => (x?.shortcut === s?.shortcut ? x : s)), () => gone || setOn(null));
    ask();
    window.addEventListener("focus", ask);
    return () => ((gone = true), window.removeEventListener("focus", ask));
  }, []);
  return on;
}

/** Opens the launcher; `other` runs when none did. */
export async function openLauncher(other: () => void) {
  const l = shell()?.launcher;
  if (!l || !(await l.open().catch(() => false))) other();
}

// ---- the cursor in Jeff's text field (⌘J) ----
let wanted = 0;
const FOCUS = "jeff-ask-focus";
/** Asks Jeff's page for its cursor: at once when it is open, else as soon as it shows. */
export const askFocus = () => ((wanted = Date.now()), void window.dispatchEvent(new Event(FOCUS)));
/** On Jeff's page (`on`): takes a request, once, at most 3 s old. */
export function useAskFocus(on: boolean, field: () => HTMLElement | null | undefined) {
  useEffect(() => {
    if (!on) return;
    const take = () => {
      if (Date.now() - wanted > 3000) return;
      const el = field();
      if (el) (wanted = 0), el.focus({ preventScroll: true });
    };
    take();
    window.addEventListener(FOCUS, take);
    return () => window.removeEventListener(FOCUS, take);
  }, [on]);
}
