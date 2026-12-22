// The 1Password button of the browser toolbars (Browser page, session browser pane). The shell runs 1Password's
// real extension (app/onepassword.cjs); the button opens its popup in a small native window under the button,
// as Chrome does at its toolbar icon. Without the extension (no 1Password, a plain browser tab) there is no button.
import { useEffect, useState, type MouseEvent } from "react";
import type { ShellApi } from "../../lib/api.ts";

/** Whether the shell's browser runs 1Password. The extension loads after the window opens: asked again a few times. */
export function useOnePassword(sh: ShellApi | null): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!sh?.browser.onePasswordReady) return;
    let live = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const ask = () => void sh.browser.onePasswordReady!().then((r) => live && r && setReady(true), () => {});
    ask();
    for (const ms of [2000, 6000, 15000]) timers.push(setTimeout(ask, ms));
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
  }, [sh]);
  return ready;
}

/** Click handler: the popup opens under the clicked button (a second click closes it). */
export const openOnePassword = (sh: ShellApi | null) => (e: MouseEvent<HTMLButtonElement>) => {
  const b = e.currentTarget.getBoundingClientRect();
  void sh?.browser.onePassword?.({ x: b.left, y: b.top, width: b.width, height: b.height });
};
