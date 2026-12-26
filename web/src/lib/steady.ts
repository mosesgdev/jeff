// Nothing jumps (DESIGN.md "Nichts springt"): lines that come and go above a list without moving what the eye and the
// pointer rest on. useFading keeps a line that left for as long as it fades; useSteady makes up with the scroll
// position for what was added or taken away above.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export const FADE_MS = 150;

/** `items` plus the ones that just left, in their old place and marked `out`, until they faded. */
export function useFading<T>(items: readonly T[], id: (t: T) => string, ms = FADE_MS): { item: T; out: boolean }[] {
  const last = useRef<{ item: T; out: boolean }[]>([]);
  const [, again] = useState(0);
  const here = new Set(items.map(id));
  const shown = items.map((item) => ({ item, out: false }));
  last.current.forEach((x, i) => !here.has(id(x.item)) && shown.splice(Math.min(i, shown.length), 0, { item: x.item, out: true }));
  useLayoutEffect(() => void (last.current = shown));
  const going = shown.filter((x) => x.out).map((x) => id(x.item)).join("\n");
  useEffect(() => {
    if (!going) return;
    const t = setTimeout(() => {
      last.current = last.current.filter((x) => !x.out);
      again((n) => n + 1);
    }, ms);
    return () => clearTimeout(t);
  }, [going, ms]);
  return shown;
}

/** How to make up for `d` px that came (or went, negative) above: the new scroll position, and the room to add at the
 *  top or bottom where the list cannot scroll that far. */
export function makeUp(scroll: number, max: number, d: number): { scroll: number; top: number; bottom: number } {
  const want = scroll + d;
  return { scroll: Math.max(0, want), top: Math.max(0, -want), bottom: Math.max(0, want - max) };
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Moves `els` from `y` px off to where they are now. */
const glide = (els: Iterable<Element>, y: number) => {
  if (!y || still()) return;
  for (const e of els) e.animate([{ transform: `translateY(${y}px)` }, { transform: "none" }], { duration: FADE_MS, easing: "cubic-bezier(.2,0,0,1)" });
};

/** Keeps `body` (what stands under the changing part) in place in its scroll box while the pointer is over it or it is
 *  scrolled; `key` says that something above changed. Room that scrolling cannot make up for is held open at the top or
 *  the bottom and given back once the pointer leaves. At the top without the pointer, `body` glides to its new place. */
export function useSteady(body: RefObject<HTMLElement | null>, boxSelector: string, key: string) {
  const at = useRef<number | null>(null);
  /** Added while the list stood at its top: scrolled away again when the pointer leaves. */
  const owed = useRef(0);
  /** Where the list stood before the change: the browser's own anchoring may have moved it by the time we look. */
  const was = useRef(0);
  const measure = (el: HTMLElement, box: Element) => el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  useLayoutEffect(() => {
    const el = body.current;
    const box = el?.closest<HTMLElement>(boxSelector);
    if (!el || !box) return;
    // From here on this does it, not the browser's own anchoring.
    box.style.overflowAnchor = "none";
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => (box.style.overflowAnchor = "")));
    const to = measure(el, box);
    const d = at.current == null ? 0 : to - at.current;
    at.current = to;
    if (!d) return () => cancelAnimationFrame(raf);
    const from = was.current;
    const over = box.matches(":hover");
    if (!over && from < 1) (box.scrollTop = 0), glide([el], -d);
    else {
      // How far it could scroll; below 0 for a list shorter than its box.
      const max = to + el.offsetHeight + (parseFloat(getComputedStyle(box).paddingBottom) || 0) - box.clientHeight;
      const m = makeUp(from, max, d);
      if (over) {
        const pad = (side: "paddingTop" | "paddingBottom", more: number) => more && (el.style[side] = `${(parseFloat(el.style[side]) || 0) + more}px`);
        // A list that held room open at its top fills that first.
        const held = parseFloat(el.style.paddingTop) || 0;
        if (d > 0 && held) {
          const use = Math.min(held, d);
          el.style.paddingTop = held - use ? `${held - use}px` : "";
          const r = makeUp(from, max - use, d - use);
          pad("paddingBottom", r.bottom);
          box.scrollTop = r.scroll;
        } else {
          pad("paddingTop", m.top);
          pad("paddingBottom", m.bottom);
          box.scrollTop = m.scroll;
        }
        owed.current = from <= owed.current + 0.5 ? box.scrollTop : 0;
      } else box.scrollTop = m.scroll;
    }
    was.current = box.scrollTop;
    return () => cancelAnimationFrame(raf);
  }, [key]);
  useEffect(() => {
    const el = body.current;
    const box = el?.closest<HTMLElement>(boxSelector);
    if (!el || !box) return;
    const scrolled = () => (was.current = box.scrollTop);
    const leave = () => {
      const top = parseFloat(el.style.paddingTop) || 0;
      const back = owed.current && Math.abs(box.scrollTop - owed.current) < 1;
      if (!top && !el.style.paddingBottom && !back) return void (owed.current = 0);
      const scroll = box.scrollTop;
      el.style.paddingTop = el.style.paddingBottom = "";
      if (back) box.scrollTop = 0;
      owed.current = 0;
      const moved = scroll - box.scrollTop;
      if (box.firstElementChild) glide([box.firstElementChild], -moved);
      glide([el], top);
    };
    box.addEventListener("pointerleave", leave);
    box.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      box.removeEventListener("pointerleave", leave);
      box.removeEventListener("scroll", scrolled);
    };
  }, []);
}
