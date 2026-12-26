// A PDF in the document viewer (DESIGN.md "Dokumenten-Viewer"), drawn with pdf.js (Mozilla, Apache-2.0) instead of
// Chromium's own viewer: that one is closed to the app (no page, no scroll position, no picture), and marking a place
// needs all three. Pages under each other, as wide as the pane (zoom in the header); the text can be selected, links work.
// Only pages near the view are drawn. What pdf.js cannot open (a password) goes back to Chromium's viewer (onFail).
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import jbig2 from "pdfjs-dist/wasm/jbig2.wasm?url";
import openjpeg from "pdfjs-dist/wasm/openjpeg.wasm?url";
import qcms from "pdfjs-dist/wasm/qcms_bg.wasm?url";
import { overlap } from "../../lib/mark.ts";
import type { Rect } from "../../lib/pick.ts";

type Lib = typeof import("pdfjs-dist");
let lib: Promise<Lib> | null = null;
/** pdf.js, loaded with the first PDF. */
const pdfjs = () => (lib ??= import("pdfjs-dist").then((l) => ((l.GlobalWorkerOptions.workerSrc = workerUrl), l)));

const WASM: Record<string, string> = { "jbig2.wasm": jbig2, "openjpeg.wasm": openjpeg, "qcms_bg.wasm": qcms };
/** The decoders for scanned pages, under the names the build gave them. */
class Decoders {
  async fetch({ filename }: { filename: string }) {
    const url = WASM[filename];
    if (!url) throw new Error(`pdf.js: ${filename} fehlt`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

export type PdfPage = { n: number; shown: Rect; size: { width: number; height: number }; canvas: HTMLCanvasElement | null };
export type PdfApi = { count: number; pages: () => PdfPage[]; /** The words inside `r` (points) of page `n`. */ textIn: (n: number, r: Rect) => Promise<string> };

/** The widest a page gets at 100%. */
const MAX_W = 960;
const PAD = 16;

export function PdfView({ src, name, zoom, api, onFail, onLink }: { src: string; name: string; zoom: number; api: Ref<PdfApi>; onFail: () => void; onLink?: (url: string) => void }) {
  const [doc, setDoc] = useState<{ d: PDFDocumentProxy; pages: PDFPageProxy[]; lib: Lib } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    let live = true;
    let task: ReturnType<Lib["getDocument"]> | null = null;
    setDoc(null);
    pdfjs()
      .then(async (l) => {
        if (!live) return;
        // enableHWA: pages on GPU canvases. On pdf.js' default, a canvas in main memory, the first stroke froze the whole
        // page for 5.7 s in Chrome 159 on mini1 (26 Dec; an empty page with such a canvas does the same).
        task = l.getDocument({ url: src, useWorkerFetch: false, BinaryDataFactory: Decoders, wasmUrl: "/", isEvalSupported: false, enableHWA: true } as Parameters<Lib["getDocument"]>[0]);
        const d = await task.promise;
        const pages = await Promise.all(Array.from({ length: d.numPages }, (_, i) => d.getPage(i + 1)));
        if (live) setDoc({ d, pages, lib: l });
      })
      .catch(() => live && fail.current());
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [src]);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth));
    setRoom(el.clientWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const width = Math.round(Math.max(120, Math.min(MAX_W, room - 2 * PAD)) * zoom);
  // A new width keeps the line in the middle of the view where it was.
  const before = useRef(0);
  useLayoutEffect(() => {
    const sc = box.current?.parentElement;
    if (sc && before.current && before.current !== width) sc.scrollTop = ((sc.scrollTop + sc.clientHeight / 2) * width) / before.current - sc.clientHeight / 2;
    before.current = width;
  }, [width]);
  useImperativeHandle(
    api,
    () => ({
      count: doc?.pages.length ?? 0,
      pages: () =>
        [...(box.current?.querySelectorAll<HTMLElement>(".rd-pdf-p") ?? [])].map((el, i) => {
          const r = el.getBoundingClientRect();
          const v = doc!.pages[i].getViewport({ scale: 1 });
          return { n: i + 1, shown: { x: r.left, y: r.top, width: r.width, height: r.height }, size: { width: v.width, height: v.height }, canvas: el.querySelector("canvas") };
        }),
      textIn: async (n, r) => {
        const p = doc!.pages[n - 1];
        const v = p.getViewport({ scale: 1 });
        const { items } = await p.getTextContent();
        return items
          .flatMap((t) => {
            if (!("str" in t) || !t.str.trim()) return [];
            const m = doc!.lib.Util.transform(v.transform, t.transform);
            const h = Math.hypot(m[2], m[3]) || t.height;
            return overlap(r, { x: m[4], y: m[5] - h, width: t.width || 1, height: h }) ? [t.str] : [];
          })
          .join(" ");
      },
    }),
    [doc],
  );
  return (
    <div ref={box} className="rd-pdf" role="document" aria-label={name}>
      {!doc && <p className="rd-doc-wait">Lädt …</p>}
      {doc?.pages.map((p, i) => <Page key={i} n={i + 1} of={doc.pages.length} page={p} doc={doc.d} lib={doc.lib} width={width} onLink={onLink} />)}
    </div>
  );
}

type Link = { key: string; url?: string; dest?: unknown; r: Rect };

function Page({ n, of, page, doc, lib, width, onLink }: { n: number; of: number; page: PDFPageProxy; doc: PDFDocumentProxy; lib: Lib; width: number; onLink?: (url: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(n === 1);
  const [links, setLinks] = useState<Link[]>([]);
  const base = page.getViewport({ scale: 1 });
  const scale = width / base.width;
  useEffect(() => {
    const io = new IntersectionObserver((es) => setNear(es.at(-1)!.isIntersecting), { root: el.current!.closest(".rd-doc-b"), rootMargin: "800px 0px" });
    io.observe(el.current!);
    return () => io.disconnect();
  }, []);
  // Drawn beside and swapped in when ready: a new width never flashes white.
  useEffect(() => {
    if (!near) return void holder.current?.replaceChildren();
    let task: ReturnType<PDFPageProxy["render"]> | null = null;
    const first = !holder.current?.firstChild;
    const t = setTimeout(
      () => {
        const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(16e6 / (width * scale * base.height)));
        const viewport = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        task = page.render({ canvas, viewport });
        task.promise.then(() => holder.current?.replaceChildren(canvas), () => {});
      },
      first ? 0 : 160,
    );
    return () => (clearTimeout(t), task?.cancel());
  }, [near, page, width]);
  useEffect(() => {
    if (!near) return void text.current?.replaceChildren();
    const box = text.current!;
    const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: box, viewport: page.getViewport({ scale: 1 }) });
    layer.render().catch(() => {});
    return () => (layer.cancel(), box.replaceChildren());
  }, [near, page]);
  useEffect(() => {
    if (!near || links.length) return;
    let live = true;
    void page.getAnnotations().then((as: { id: string; subtype: string; url?: string; dest?: unknown; rect: number[] }[]) => {
      if (!live) return;
      setLinks(
        as.flatMap((a): Link[] => {
          if (a.subtype !== "Link" || (!a.dest && !/^(https?|mailto):/.test(a.url ?? ""))) return [];
          const [x1, y1] = base.convertToViewportPoint(a.rect[0], a.rect[1]);
          const [x2, y2] = base.convertToViewportPoint(a.rect[2], a.rect[3]);
          return [{ key: a.id, ...(a.url ? { url: a.url } : { dest: a.dest }), r: { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x1 - x2), height: Math.abs(y1 - y2) } }];
        }),
      );
    }, () => {});
    return () => void (live = false);
  }, [near, page]);
  const go = async (dest: unknown) => {
    const d = (typeof dest === "string" ? await doc.getDestination(dest) : dest) as unknown[] | null;
    if (!d?.[0]) return;
    const i = typeof d[0] === "number" ? d[0] : await doc.getPageIndex(d[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
    el.current?.parentElement?.querySelectorAll(".rd-pdf-p")[i]?.scrollIntoView({ block: "start" });
  };
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <div ref={el} className="rd-pdf-p" data-page={n} aria-label={`Seite ${n} von ${of}`} style={{ width, height: base.height * scale }}>
      <div ref={holder} className="rd-pdf-c" aria-hidden />
      <div ref={text} className="rd-pdf-t" style={{ "--total-scale-factor": scale } as React.CSSProperties} />
      {links.map((l) => (
        <a
          key={l.key}
          className="rd-pdf-a"
          href={l.url ?? "#"}
          target="_blank"
          rel="noreferrer"
          aria-label={l.url ?? "Zur Stelle im Dokument"}
          data-tip={l.url}
          style={{ left: pct(l.r.x, base.width), top: pct(l.r.y, base.height), width: pct(l.r.width, base.width), height: pct(l.r.height, base.height) }}
          onClick={(e) => {
            if (l.dest) return e.preventDefault(), void go(l.dest);
            if (!onLink || !/^https?:/.test(l.url!) || e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            onLink(l.url!);
          }}
        />
      ))}
    </div>
  );
}
