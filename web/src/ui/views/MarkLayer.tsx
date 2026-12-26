// Marking a place in an open document (DESIGN.md "Stelle markieren"): the annotate mode of the browser pane, for a
// picture, a PDF and the HTML preview. Alex drags a frame, writes a note, collects it or sends it; the popover, its words
// and the card in the composer are the browser's (lib/quotes.ts, ui.tsx QuoteLayer). The layer lies over the viewer:
// scrolling passes through to it, a frame moves along with what it marks. Esc: first the popover, then the mode.
import { useEffect, useRef, useState, type RefObject } from "react";
import { shell } from "../../lib/api.ts";
import { MIN_FRAME, frameOf, markQuote, mostOf, overlap, placeIn, setEndMark, type MarkDoc } from "../../lib/mark.ts";
import type { PickFields, Rect } from "../../lib/pick.ts";
import { dropOffer, offerPick, useOffer } from "../../lib/quotes.ts";
import { cx, useLeaving } from "../ui.tsx";
import type { PdfApi } from "./PdfView.tsx";

const MAX_SIDE = 900;
const MAX_BYTES = 100 * 1024;
/** A crop as a JPEG data URL under 100 KB, like the browser pane's (app/annotate.cjs compress). */
function crop(from: CanvasImageSource, r: Rect): string | null {
  const c = document.createElement("canvas");
  let k = Math.min(1, MAX_SIDE / Math.max(r.width, r.height));
  for (let i = 0; i < 6; i++, k *= 0.75) {
    c.width = Math.max(1, Math.round(r.width * k));
    c.height = Math.max(1, Math.round(r.height * k));
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(from, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.65, 0.5]) {
      const url = c.toDataURL("image/jpeg", q);
      if (url.length * 0.75 <= MAX_BYTES) return url;
    }
  }
  return null;
}
const rectOf = (e: Element): Rect => {
  const r = e.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};
const drawn = () => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));

/** Whether a place can be marked in this kind of file here. The HTML preview is sealed (no scripts, no same-origin):
 *  only the Mac app can take its picture. */
export const canMark = (kind: string) => kind === "image" || kind === "pdf" || (kind === "html" && !!shell()?.capture);

type Target = { path: string; kind: MarkDoc["kind"]; pdf: RefObject<PdfApi | null> };
/** What stands under the frame `sel` (screen), as a quote; null when it misses the file. */
async function pickAt(sel: Rect, body: HTMLElement, t: Target): Promise<PickFields | null> {
  if (t.kind === "image") {
    const img = body.querySelector("img");
    if (!img) return null;
    const shown = rectOf(img);
    const size = { width: img.naturalWidth || shown.width, height: img.naturalHeight || shown.height };
    const r = placeIn(sel, shown, size);
    return r && markQuote({ path: t.path, kind: "image" }, r, size, crop(img, r));
  }
  if (t.kind === "pdf") {
    const p = mostOf(sel, t.pdf.current?.pages() ?? []);
    const r = p && placeIn(sel, p.shown, p.size);
    if (!p || !r) return null;
    const px = p.canvas && placeIn(sel, p.shown, p.canvas);
    const text = await t.pdf.current!.textIn(p.n, r).catch(() => "");
    return markQuote({ path: t.path, kind: "pdf", page: p.n, pages: t.pdf.current!.count, text }, r, p.size, px && crop(p.canvas!, px));
  }
  const frame = body.querySelector("iframe");
  const shown = frame && rectOf(frame);
  const seen = shown && overlap(sel, shown);
  if (!shown || !seen) return null;
  return markQuote({ path: t.path, kind: "html" }, { ...seen, x: seen.x - shown.x, y: seen.y - shown.y }, shown, (await shell()?.capture?.(seen)) ?? null);
}

export function MarkLayer({ body, target, to, out, onEnd }: { /** The mode has ended, the layer fades out. */ out: boolean; body: RefObject<HTMLDivElement | null>; target: Target; /** The composer it belongs to. */ to: () => string; onEnd: () => void }) {
  const layer = useRef<HTMLDivElement>(null);
  // The frame, in the coordinates of the scrolled content, so it stays on what it marks.
  const [frame, setFrame] = useState<Rect | null>(null);
  const shown = useLeaving(frame);
  const [busy, setBusy] = useState(false);
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const from = useRef<{ x: number; y: number } | null>(null);
  const offer = useOffer();
  const mine = useRef(false);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (out) return;
    // One step per press: an open note first, then the mode. The pane's own Esc (SessionPane.tsx) asks for the same.
    const back = () => (mine.current ? dropOffer() : end.current());
    setEndMark(back);
    const key = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      if (e.key !== "Escape" || e.defaultPrevented || t?.closest?.(".rd-qpop, [role=menu], [role=dialog]") || (t?.closest?.("input, textarea") && !t.closest(".rd-pane"))) return;
      e.preventDefault();
      back();
    };
    window.addEventListener("keydown", key, true);
    return () => (window.removeEventListener("keydown", key, true), setEndMark(null));
  }, [out]);
  useEffect(() => {
    const el = body.current!;
    const on = () => setScroll({ x: el.scrollLeft, y: el.scrollTop });
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, []);
  // The popover closed (collected, sent or dropped): the frame goes, the mode stays on.
  useEffect(() => {
    if (offer?.pick || !mine.current) return;
    mine.current = false;
    setFrame(null);
  }, [offer]);
  // Its size changed under the frame: it no longer marks what it did.
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (!mine.current && !from.current) return;
      if (mine.current) dropOffer();
      from.current = null;
      setFrame(null);
    });
    ro.observe(body.current!);
    return () => ro.disconnect();
  }, []);
  // The wheel belongs to the file. The sealed preview scrolls itself: the layer lets go for as long as it turns.
  useEffect(() => {
    const el = layer.current!;
    let t = 0;
    const wheel = (e: WheelEvent) => {
      if (target.kind !== "html") return body.current?.scrollBy(e.deltaX, e.deltaY);
      if (mine.current) return;
      el.style.pointerEvents = "none";
      clearTimeout(t);
      t = window.setTimeout(() => (el.style.pointerEvents = ""), 400);
    };
    el.addEventListener("wheel", wheel, { passive: true });
    return () => (clearTimeout(t), el.removeEventListener("wheel", wheel));
  }, [target.kind]);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = body.current!.getBoundingClientRect();
    return { x: e.clientX - r.left + body.current!.scrollLeft, y: e.clientY - r.top + body.current!.scrollTop };
  };
  const done = async (r: Rect) => {
    const b = body.current!.getBoundingClientRect();
    const sel = { ...r, x: r.x + b.left - body.current!.scrollLeft, y: r.y + b.top - body.current!.scrollTop };
    setBusy(true);
    // The frame is not part of the picture of the window.
    if (target.kind === "html") await drawn();
    const p = await pickAt(sel, body.current!, target).catch(() => null);
    setBusy(false);
    if (!p) return setFrame(null);
    mine.current = true;
    offerPick(p, { x: sel.x + sel.width / 2, y: sel.y, yb: sel.y + sel.height }, to());
  };
  const hidden = busy && target.kind === "html" ? "hidden" : undefined;
  return (
    <div
      ref={layer}
      className={cx("rd-mark", out && "out")}
      inert={out}
      role="application"
      aria-label="Rahmen um eine Stelle ziehen, Esc beendet"
      onPointerDown={(e) => {
        if (e.button !== 0 || busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = at(e);
        setFrame(null);
      }}
      onPointerMove={(e) => from.current && setFrame(frameOf(from.current, at(e)))}
      onPointerUp={(e) => {
        const a = from.current;
        from.current = null;
        if (!a) return;
        const r = frameOf(a, at(e));
        if (r.width < MIN_FRAME || r.height < MIN_FRAME) return setFrame(null);
        void done(r);
      }}
      onPointerCancel={() => ((from.current = null), setFrame(null))}
    >
      {shown.value && <div className={cx("rd-mark-f", shown.out && "out")} style={{ transform: `translate(${shown.value.x - scroll.x}px, ${shown.value.y - scroll.y}px)`, width: shown.value.width, height: shown.value.height, visibility: hidden }} />}
      <p className={cx("rd-mark-h", frame && "out")} style={{ visibility: hidden }}>Rahmen um eine Stelle ziehen</p>
    </div>
  );
}
