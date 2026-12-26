// Marking a place in the document viewer (views/DocView.tsx, views/MarkLayer.tsx): from a frame dragged on the screen
// to the same place in the file, and the quote it becomes (lib/pick.ts, the same cards and words as in the browser
// pane). Screen rects are CSS px of the window; scaling, scrolling and Retina are all in the rects, so nothing here
// asks for them. No DOM: tested in mark.test.ts.
import type { PickFields, Rect } from "./pick.ts";
import { pickQuote } from "./pick.ts";

export type Point = { x: number; y: number };
/** A frame this small is a click, not a frame. */
export const MIN_FRAME = 6;

/** The frame between two points, whichever way it was dragged. */
export const frameOf = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

/** What two rects share, or null. */
export function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** `sel` (screen) inside what is shown at `shown` (screen) and is `size` big in its own units: the place in those
 *  units. Null when the frame misses it. */
export function placeIn(sel: Rect, shown: Rect, size: { width: number; height: number }): Rect | null {
  const o = overlap(sel, shown);
  if (!o || !shown.width || !shown.height) return null;
  const kx = size.width / shown.width;
  const ky = size.height / shown.height;
  return { x: (o.x - shown.x) * kx, y: (o.y - shown.y) * ky, width: o.width * kx, height: o.height * ky };
}

/** Over several pages a frame belongs to the one that holds most of it. */
export function mostOf<T extends { shown: Rect }>(sel: Rect, pages: readonly T[]): T | null {
  let best: T | null = null;
  let most = 0;
  for (const p of pages) {
    const o = overlap(sel, p.shown);
    const a = o ? o.width * o.height : 0;
    if (a > most) (most = a), (best = p);
  }
  return best;
}

export type MarkDoc = { path: string; kind: "image" | "pdf" | "html"; page?: number; pages?: number; text?: string };
/** The marked place as quote fields: `rect` and `size` in the file's units (PDF points, else px). */
export function markQuote(doc: MarkDoc, rect: Rect, size: { width: number; height: number }, image: string | null): PickFields {
  const { text, ...d } = doc;
  return pickQuote({ kind: "area", rect, viewport: size, el: null, components: [], source: null, url: "", title: "", image, doc: { ...d, unit: doc.kind === "pdf" ? "pt" : "px", ...(text?.trim() ? { text: text.trim() } : {}) } });
}

/** The marking mode that is on: Esc ends it before the pane closes (SessionPane.tsx). */
let ender: (() => void) | null = null;
export const endMark = () => ender;
export const setEndMark = (f: (() => void) | null) => void (ender = f);
