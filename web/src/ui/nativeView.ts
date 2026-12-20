// The browser's tabs are native views (app/browser.cjs): they always lie over the page's HTML, whatever its z-index.
// Two rules keep them from cutting off the app (Alex, 20 Dec: "browser often breaks and cuts off other content"):
//
// 1. followBox: the view sits exactly on its placeholder at all times. Sizes alone (ResizeObserver) miss a box that
//    only moves: the pane sliding in, a divider, the side column, Fokusmodus, a scrolled ancestor. So the place is
//    measured again on every resize, scroll, transition and animation (each frame while one runs) and, as a safety net,
//    twice a second. Sending is cheap: the caller drops a place that did not change.
//
// 2. usePaneCover: while any app overlay (menu, popover, dialog, toast, tooltip, the Fokusmodus bars) overlaps the
//    placeholder, the view steps aside and a snapshot of the tab stands in its place, so the overlay shows whole. One
//    detector for all of them, not a hook per component: it finds overlays in the DOM by role and class (OVERLAY), so a
//    new menu is covered without remembering to register it. Anything else that floats can opt in with
//    `data-over-pane`. Order: snapshot first, shown in the page, then the view hides; on close the view comes back
//    first, then the snapshot goes: no frame without one of the two. The tab only moves aside, so its scroll position
//    and inputs stay. Full-window overlays (FULL: lightbox, GPT Live, document sheet, modal cards) hide the view
//    without a snapshot. Shells without browser.snapshot (older app builds) just hide the view meanwhile.
import { useEffect, useRef, useState } from "react";
import { shell } from "../lib/api.ts";

/** What the app draws over its content. */
export const OVERLAY = [
  "[role=menu]",
  "[role=dialog]",
  "[role=alertdialog]",
  "[role=listbox]",
  "[role=tooltip]",
  ".rd-pop",
  ".rd-qpop",
  ".rd-tt",
  ".rd-toast",
  ".rd-lbox",
  ".rd-doc-over",
  ".rd-umenu",
  ".rd-livefs",
  ".rd-focus-hint",
  ".rd.focus > .tb",
  ".rd.focus > .rd-rail",
  "[data-over-pane]",
].join(",");

/** Full-window overlays (lightbox, GPT Live, the document sheet, modal cards): the view goes away entirely while one
 *  is open, no snapshot (it would only show dimmed behind them, and the capture is not needed). */
export const FULL = [".rd-lbox", ".rd-livefs", ".rd-doc-over", "[aria-modal=true]"].join(",");

/** Does a visible overlay overlap the box? "full" for a full-window one, "part" for a menu, popover, tooltip or toast
 *  whose rect cuts the box, null for none. Overlays inside the box, or holding it, do not count. */
export function overlapping(box: Element): "full" | "part" | null {
  const b = box.getBoundingClientRect();
  if (b.width < 1 || b.height < 1) return null;
  let hit: "full" | "part" | null = null;
  for (const el of document.querySelectorAll(OVERLAY)) {
    if (box.contains(el) || el.contains(box)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05) continue;
    if (el.matches(FULL)) return "full";
    hit = "part";
  }
  return hit;
}

const MOTION = ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"] as const;

/** Calls `send` whenever the box may have moved or changed size; returns the cleanup. */
export function followBox(el: Element, send: () => void): () => void {
  const ro = new ResizeObserver(() => send());
  ro.observe(el);
  ro.observe(document.body);
  // While something moves, every frame (until 120 ms after the last motion event).
  let until = 0;
  let raf = 0;
  const frame = () => {
    raf = 0;
    send();
    if (performance.now() < until) raf = requestAnimationFrame(frame);
  };
  const motion = () => {
    until = performance.now() + 120 + 400;
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const resize = () => send();
  window.addEventListener("resize", resize);
  document.addEventListener("scroll", resize, true);
  for (const ev of MOTION) document.addEventListener(ev, motion, true);
  const iv = setInterval(send, 500);
  return () => {
    ro.disconnect();
    cancelAnimationFrame(raf);
    clearInterval(iv);
    window.removeEventListener("resize", resize);
    document.removeEventListener("scroll", resize, true);
    for (const ev of MOTION) document.removeEventListener(ev, motion, true);
  };
}

/** Watches the box for overlapping overlays. `cover`: the view must step aside now (send bounds null). `shot`: the
 *  snapshot to show in its place (null: none, the stage shows). `onChange` runs when `cover` flips (resend bounds). */
export function usePaneCover(box: React.RefObject<HTMLElement | null>, tab: number | null, onChange: () => void) {
  const [cover, setCover] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  const coverRef = useRef(false);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const tabRef = useRef(tab);
  tabRef.current = tab;

  useEffect(() => {
    const sh = shell();
    const el = box.current;
    if (!sh || !el) return;
    let want: "full" | "part" | null = null;
    let gen = 0;
    // A recent snapshot (taken when the pointer went down or hovered something that opens a menu): a click-opened
    // menu then shows at once, without waiting for the capture.
    let cache: { tab: number; at: number; url: Promise<string | null> } | null = null;
    const snap = (fresh: number) => {
      const t = tabRef.current;
      if (t === null || !sh.browser.snapshot) return null;
      if (cache && cache.tab === t && performance.now() - cache.at < fresh) return cache.url;
      cache = { tab: t, at: performance.now(), url: sh.browser.snapshot(t).catch(() => null) };
      return cache.url;
    };
    const apply = (on: boolean) => {
      if (coverRef.current === on) return;
      coverRef.current = on;
      setCover(on);
      changeRef.current();
    };
    const decoded = (url: string) =>
      new Promise<void>((res) => {
        const im = new Image();
        im.src = url;
        im.decode().then(() => res(), () => res());
      });
    const frames = (n: number) => new Promise<void>((res) => {
      const f = () => (--n <= 0 ? res() : requestAnimationFrame(f));
      requestAnimationFrame(f);
    });
    const check = () => {
      const now = overlapping(el);
      if (now === want) return;
      want = now;
      const g = ++gen;
      if (now === "full") {
        // A full-window overlay: the view simply goes, nothing stands in for it.
        setShot(null);
        return apply(true);
      }
      if (now) {
        // While nothing is shown yet the view may stay; once the snapshot is painted the view goes.
        const p = coverRef.current ? null : snap(1500);
        if (!p) return apply(true);
        void p.then(async (url) => {
          if (g !== gen) return;
          if (url) {
            await decoded(url);
            if (g !== gen) return;
            setShot(url);
            await frames(2);
            if (g !== gen) return;
          }
          apply(true);
        });
      } else {
        apply(false);
        // The view is back on top: the snapshot under it can go.
        void frames(3).then(() => g === gen && setShot(null));
        cache = null;
      }
    };
    let raf = 0;
    const later = () => void (raf ||= requestAnimationFrame(() => ((raf = 0), check())));
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open", "role"] });
    const stop = followBox(el, later);
    // Warm the snapshot where a menu or tip is about to open.
    const warm = (e: Event) => {
      const t = e.target as Element | null;
      if (coverRef.current || !t?.closest || el.contains(t)) return;
      if (e.type === "pointerdown" || t.closest("[aria-haspopup], [data-tip], .tb-sel")) void snap(1000);
    };
    document.addEventListener("pointerdown", warm, true);
    document.addEventListener("pointerover", warm, true);
    check();
    return () => {
      gen++;
      mo.disconnect();
      stop();
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", warm, true);
      document.removeEventListener("pointerover", warm, true);
      coverRef.current = false;
    };
  }, []);
  return { cover, coverRef, shot };
}
