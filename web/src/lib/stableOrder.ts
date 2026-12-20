// A list's order holds still while Alex works in it (DESIGN.md "Sessionliste: Ordnung", Alex 15 Dec: "the left
// view reloads every time, and the sessions change places"). The order freezes while the list is open (the
// narrow list beside a session) or while the pointer is over it or it scrolls (Jeff's main view, a Bereich's
// list); status, dot and ring still change in place. A new entry comes in at the top of its group, a gone one
// leaves without moving the rest. It sorts again when the hold ends (the split view closes, the pointer leaves).
import { useEffect, useRef, useState } from "react";

/** `items` in the order of `prev` (the ids as last shown); ids `prev` does not know go first, in their own order. */
export function stableOrder<T>(prev: readonly string[] | undefined, items: readonly T[], id: (t: T) => string): T[] {
  if (!prev) return [...items];
  const at = new Map(prev.map((k, i) => [k, i]));
  const fresh = items.filter((t) => !at.has(id(t)));
  const kept = items.filter((t) => at.has(id(t))).sort((a, b) => at.get(id(a))! - at.get(id(b))!);
  return [...fresh, ...kept];
}

/** `arrange(key, items, id)`: while `hold`, every list keeps the order it last showed under its key; otherwise
 *  the order given, which is remembered for the next hold. Idempotent, so a second render changes nothing. */
export function useHeldOrder(hold: boolean) {
  const mem = useRef(new Map<string, string[]>());
  return <T>(key: string, items: readonly T[], id: (t: T) => string): T[] => {
    const out = hold ? stableOrder(mem.current.get(key), items, id) : [...items];
    mem.current.set(key, out.map(id));
    return out;
  };
}

/** True while the pointer is over `el` or it scrolled within the last `ms` (and a moment after the pointer leaves). */
export function useHover(el: HTMLElement | null, ms = 1200): boolean {
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!el) return setHold(false);
    let inside = el.matches(":hover");
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(t);
      t = setTimeout(() => !inside && setHold(false), ms);
    };
    const enter = () => ((inside = true), clearTimeout(t), setHold(true));
    const leave = () => ((inside = false), later());
    const scroll = () => (setHold(true), later());
    setHold(inside);
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("scroll", scroll, { passive: true });
    return () => {
      clearTimeout(t);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("scroll", scroll);
    };
  }, [el, ms]);
  return hold;
}

/** The page's arrival animation (index.tsx, data-arrive on the stage): on only when `page` changes, never when a
 *  session opens or changes beside the list (that replayed the list's rise and blur on every click). */
export function useArrive(page: string, ms = 900): boolean {
  const [arrive, setArrive] = useState(true);
  useEffect(() => {
    setArrive(true);
    const t = setTimeout(() => setArrive(false), ms);
    return () => clearTimeout(t);
  }, [page, ms]);
  return arrive;
}

/** What the side list remembers about the open session (Alex, 20 Dec): whether it was already erledigt when it
 *  opened. Only then does it keep its row (else nobody sees where they are); erledigt beside the list takes the row
 *  away at once, and once it is open again (Wieder öffnen) the mark is gone for good. `off` undefined = not known yet. */
export type OpenedOff = { id: string; off: boolean } | null;
export function openedOff(prev: OpenedOff, id: string | null | undefined, off: boolean | undefined): OpenedOff {
  if (!id || off === undefined) return prev?.id === id ? prev : null;
  if (prev?.id !== id) return { id, off };
  return prev.off && off ? prev : { id, off: false };
}

/** True while the open session `id` was already erledigt when it opened and still is (see openedOff). */
export function useOpenedOff(id: string | null | undefined, off: boolean | undefined): boolean {
  const mem = useRef<OpenedOff>(null);
  mem.current = openedOff(mem.current, id, off);
  return !!mem.current?.off;
}
