import { useEffect, useRef } from "react";

/**
 * Keeps a message list at its last message: on open and whenever the content grows, until the reader
 * scrolls up; back near the bottom holds again.
 *
 * Content grows in many ways: new messages (DOM), images and previews (load), but also layout alone
 * (fonts, markdown/code styles, CSS that lands late), which a MutationObserver never sees. A
 * ResizeObserver on the box and every child catches all of it.
 *
 * Only real reader input releases the hold (wheel/keys upward, touch or scrollbar drag). Scroll
 * positions alone lie: when the snapshot is swapped for the full transcript the content first shrinks
 * (the browser clamps scrollTop down) and grows again before the scroll event fires, which looked like
 * "the reader scrolled up" and left chats stuck above the last message (Niki 11.11.).
 */
export function useStickToBottom<T extends HTMLElement = HTMLDivElement>(opts: { reset?: unknown; threshold?: number; skip?: () => boolean } = {}) {
  const { reset, threshold = 60 } = opts;
  const box = useRef<T>(null);
  const stuck = useRef(true);
  const userAt = useRef(0); // last time the reader moved the list themselves
  const skip = useRef(opts.skip);
  skip.current = opts.skip;

  const toBottom = () => {
    const el = box.current;
    if (!el || !stuck.current || skip.current?.()) return;
    el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    stuck.current = true;
    userAt.current = 0;
    toBottom();
  }, [reset]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(toBottom);
    ro.observe(el);
    const seen = new WeakSet<Element>();
    const watch = () => {
      for (const c of el.children) if (!seen.has(c)) (seen.add(c), ro.observe(c));
    };
    watch();
    // A new child only needs watching: the ResizeObserver hears it (once when observed, again whenever it grows)
    // after layout, so keeping the bottom costs no forced layout per streamed delta (docs/perf.md).
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    el.addEventListener("load", toBottom, true); // images, iframes, video metadata

    const release = () => {
      stuck.current = false;
      userAt.current = Date.now();
    };
    const moved = () => (userAt.current = Date.now());
    const onWheel = (e: WheelEvent) => (e.deltaY < 0 ? release() : moved());
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("textarea, input, [contenteditable]")) return;
      if (["ArrowUp", "PageUp", "Home"].includes(e.key) || (e.key === " " && e.shiftKey)) release();
      else if (["ArrowDown", "PageDown", "End", " "].includes(e.key)) moved();
    };
    const onDown = (e: PointerEvent) => {
      // A press on the scrollbar (right edge of the box) starts a drag; its scroll events count as reader input.
      if (e.clientX > el.getBoundingClientRect().right - 16) moved();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("keydown", onKey);
    el.addEventListener("touchmove", moved, { passive: true });
    el.addEventListener("pointerdown", onDown);
    return () => {
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener("load", toBottom, true);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("touchmove", moved);
      el.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const onScroll = (e: React.UIEvent<T>) => {
    const el = e.currentTarget;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap < threshold) stuck.current = true;
    else if (Date.now() - userAt.current < 1000) stuck.current = false; // reader moved it (drag, touch, keys)
  };

  return { box, onScroll, toBottom, stuck };
}
