// An iframe of Jeff's own origin (a mail, a PDF) that may leave the page while it still loads, e.g. a mail with slow
// pictures closed again. Chromium reports the load it cuts off as failed, and a Mac app from before 28 Dec answered
// every failed frame by loading its start page (app/keepview.cjs): the view was gone three seconds later. So a frame
// that is still loading is not removed but moved out of sight, finishes there (or fails by itself) and goes then.
// Sandboxed srcdoc frames (widgets, the HTML preview) do not need this: removing them reports nothing (measured in
// Electron 45, app/test/widget-session.e2e.cjs).
import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from "react";

type Mover = Element & { moveBefore?: (el: Element, before: Node | null) => void };

let lot: Mover | null = null;
/** Out of sight, reach and tab order. moveBefore keeps the frame's document (append would load it anew). */
function park(f: HTMLIFrameElement) {
  lot ??= document.body.appendChild(Object.assign(document.createElement("div"), { inert: true, ariaHidden: "true", style: "position:fixed;width:0;height:0;overflow:hidden;visibility:hidden" }));
  if (!f.isConnected || !lot.moveBefore) return;
  if (document.activeElement === f) f.blur();
  lot.moveBefore(f, null);
  f.addEventListener("load", () => f.parentNode === lot && f.remove(), { once: true });
}

export function Frame({ ref, ...p }: ComponentProps<"iframe"> & { ref?: RefObject<HTMLIFrameElement | null> }) {
  // Its own box (without a layout of its own): React then removes the box, not the frame that has moved away.
  const home = useRef<HTMLSpanElement>(null);
  const own = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  useLayoutEffect(() => {
    const f = own.current!;
    // (StrictMode runs this twice in development: the parked frame comes back)
    if (f.parentNode !== home.current) (home.current as Mover).moveBefore?.(f, null);
    const on = () => (loaded.current = true);
    f.addEventListener("load", on);
    return () => {
      f.removeEventListener("load", on);
      if (!loaded.current) park(f);
    };
  }, []);
  // A new document in the same frame loads again.
  useLayoutEffect(() => void (loaded.current = false), [p.src, p.srcDoc]);
  return (
    <span ref={home} style={{ display: "contents" }}>
      <iframe {...p} ref={(el) => ((own.current = el), ref && (ref.current = el), undefined)} />
    </span>
  );
}
