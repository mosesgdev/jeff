// A message's attachments laid out as Buzz Desktop does (docs/buzz-parity.md, Phase 2 "Medien"):
//  - pictures and videos after the text: one alone up to 360×320 (never enlarged), two or more with a picture as
//    Buzz's masonry (PhotoMasonry.tsx: a 240px box, one row or two justified rows, the rest as "+N" on the last tile);
//  - "Bild ausblenden" folds the group to its label (kept per message on this device, CollapsibleMediaGroup.tsx);
//  - a click opens the viewer, which pages through the message's pictures and videos (MediaReviewViewer.tsx);
//  - files and voice notes as a row of cards under the bubble, ahead of the link cards (PreviewRail.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { BUZZ_MEDIA, buzzMediaSrc, type BuzzMsg } from "../../lib/buzz.ts";
import { masonry, masonryLimit, tileRatio } from "../../lib/buzzMasonry.ts";
import { Icon, IconButton, cx } from "../ui.tsx";
import { kindOf, nameOf } from "./BuzzMd.tsx";

export type Att = { url: string; name: string; kind: "image" | "video" | "audio" | "file"; w?: number; h?: number; size?: number; type?: string };

const ATTACH = /!?\[([^\]\n]*)\]\(<?(https:\/\/[\w.-]+(?::\d+)?\/media\/[0-9a-f]{64}\.[a-z0-9]{1,8})>?\)/gi;

/** The text without its relay attachments, and the attachments in order (with what the imeta tags say). */
export function splitAttachments(text: string, files: BuzzMsg["files"] = []): { text: string; media: Att[]; files: Att[] } {
  const all: Att[] = [];
  const rest = text.replace(ATTACH, (whole, label: string, url: string) => {
    if (!BUZZ_MEDIA.test(url) || all.some((a) => a.url === url)) return all.some((a) => a.url === url) ? "" : whole;
    const meta = files.find((f) => f.url === url);
    const name = meta?.name || nameOf(url, label);
    const [w, h] = (meta?.dim ?? "").split("x").map(Number);
    all.push({ url, name, kind: kindOf(url, name), ...(w && h ? { w, h } : {}), ...(meta?.size ? { size: meta.size } : {}), ...(meta?.m ? { type: meta.m } : {}) });
    return "";
  });
  if (!all.length) return { text, media: [], files: [] };
  return {
    text: rest.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim(),
    media: all.filter((a) => a.kind === "image" || a.kind === "video"),
    files: all.filter((a) => a.kind === "audio" || a.kind === "file"),
  };
}

const ext = (s: string) => /\.([a-z0-9]{1,8})$/i.exec(s.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? "";
export const fileSize = (n?: number) => (!n ? "" : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB` : `${(n / 1024 ** 3).toFixed(1).replace(".", ",")} GB`);

/* ---------- hiding a group, per message, on this device (Buzz collapsed-media.ts: at most 500 kept) ---------- */
const HIDE_KEY = "jeff.buzz.collapsedMedia";
const hiddenKeys = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(HIDE_KEY) ?? "[]");
  } catch {
    return [];
  }
};
const groupKey = (mid: string, first: string) => JSON.stringify([mid, first]);
function useHidden(key: string) {
  const [on, setOn] = useState(() => hiddenKeys().includes(key));
  const set = (v: boolean) => {
    const keys = hiddenKeys().filter((k) => k !== key);
    if (v) keys.push(key);
    localStorage.setItem(HIDE_KEY, JSON.stringify(keys.slice(-500)));
    setOn(v);
  };
  return [on, set] as const;
}

const label = (items: Att[]) => {
  const imgs = items.filter((a) => a.kind === "image").length;
  if (items.length === 1) return imgs ? "Bild" : "Video";
  return imgs === items.length ? `${items.length} Bilder` : imgs === 0 ? `${items.length} Videos` : `${items.length} Bilder und Videos`;
};

/** Pictures and videos of one message. */
export function MediaGroup({ mid, items }: { mid: string; items: Att[] }) {
  const [hidden, setHidden] = useHidden(groupKey(mid, items[0]?.url ?? ""));
  const [view, setView] = useState<number | null>(null);
  if (!items.length) return null;
  const name = label(items);
  if (hidden)
    return (
      <button type="button" className="bz-mhide off" onClick={() => setHidden(false)} aria-expanded={false}>
        <Icon name="right" size={14} />
        {name}
      </button>
    );
  const grid = items.length > 1 && items.some((a) => a.kind === "image");
  return (
    <div className="bz-media" role="group" aria-label={name}>
      <button type="button" className="bz-mhide" onClick={() => setHidden(true)} aria-expanded={true}>
        <Icon name="down" size={14} />
        {name} ausblenden
      </button>
      {grid ? <Masonry items={items} open={setView} /> : items.map((a, i) => <Single key={a.url} a={a} open={() => setView(i)} />)}
      {view !== null && <Viewer items={items} at={view} onClose={() => setView(null)} />}
    </div>
  );
}

/** One picture: up to 360 wide and 320 high, never enlarged; without its size 360×320 with the picture inside. */
function Single({ a, open }: { a: Att; open: () => void }) {
  const src = buzzMediaSrc(a.url, { name: a.name });
  if (a.kind === "video") return <video className="bz-mvid" src={src} controls playsInline preload="metadata" aria-label={a.name} style={a.w && a.h ? { aspectRatio: `${a.w} / ${a.h}` } : undefined} />;
  const style: CSSProperties = a.w && a.h ? { width: Math.min(360, a.w, (320 * a.w) / a.h), aspectRatio: `${a.w} / ${a.h}` } : {};
  return (
    <button type="button" className="bz-mone" style={style} onClick={open} aria-label={`${a.name} groß ansehen`}>
      <Pic a={a} />
    </button>
  );
}

function Pic({ a, fit }: { a: Att; fit?: "cover" }) {
  const [ready, setReady] = useState(false);
  return <img className={cx("bz-mpic", fit, ready && "ready")} src={buzzMediaSrc(a.url, { name: a.name })} alt={a.name} loading="lazy" decoding="async" onLoad={() => setReady(true)} />;
}

/** Buzz PhotoMasonry: tiles placed by offset in a 240px box whose width follows the photos (at most the column). */
function Masonry({ items, open }: { items: Att[]; open: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number; gap: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const gap = Number.parseFloat(getComputedStyle(el).rowGap) || 0;
      setBox((b) => (b && b.width === r.width && b.height === r.height ? b : { width: r.width, height: r.height, gap }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ratios = useMemo(() => items.map((a) => tileRatio(a.kind === "video" ? "video" : "image", a.w, a.h)), [items]);
  const layout = useMemo(() => (box && box.width > 0 ? masonry(ratios, box.width, box) : null), [ratios, box]);
  const tried = ratios.slice(0, masonryLimit);
  const placed = new Map<number, { top: number; left: number; width: number; height: number }>();
  let top = 0;
  for (const row of layout?.rows ?? []) {
    let left = 0;
    row.indexes.forEach((i, k) => {
      const width = row.widths[k] ?? 0;
      placed.set(i, { top, left, width, height: row.height });
      left += width + (box?.gap ?? 0);
    });
    top += row.height + (box?.gap ?? 0);
  }
  const last = layout?.rows.at(-1)?.indexes.at(-1);
  return (
    <div ref={ref} className="bz-masonry" style={{ "--masonry-ratios": tried.reduce((s, r) => s + r, 0), "--masonry-gaps": tried.length - 1 } as CSSProperties}>
      {[...placed].map(([i, p]) => {
        const a = items[i];
        const more = layout!.hidden > 0 && i === last ? items.length - i : 0;
        return (
          <button key={a.url} type="button" className="bz-mtile" style={p} onClick={() => open(i)} aria-label={more ? `Alle ${items.length} ansehen, ab ${i + 1}` : `${a.name} groß ansehen`}>
            {a.kind === "video" ? <video src={buzzMediaSrc(a.url, { name: a.name })} muted playsInline preload="metadata" /> : <Pic a={a} fit="cover" />}
            {a.kind === "video" && !more && (
              <span className="bz-mplay" aria-hidden="true">
                <Icon name="play" size={16} />
              </span>
            )}
            {more > 0 && <span className="bz-mmore">+{more}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Buzz MediaReviewViewer, in short: the message's pictures and videos one at a time on black, ‹ › and ←/→ to page
 *  (no wrap-around), "2 / 5", download, Esc or a click beside it closes; focus goes back where it was. */
export function Viewer({ items, at, onClose }: { items: Att[]; at: number; onClose: () => void }) {
  const [i, setI] = useState(at);
  const back = useRef<Element | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    back.current = document.activeElement;
    box.current?.focus();
    return () => (back.current as HTMLElement | null)?.focus?.();
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose());
      else if (e.key === "ArrowLeft") (e.preventDefault(), setI((x) => Math.max(0, x - 1)));
      else if (e.key === "ArrowRight") (e.preventDefault(), setI((x) => Math.min(items.length - 1, x + 1)));
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [items.length]);
  const a = items[i];
  const src = buzzMediaSrc(a.url, { name: a.name });
  const root = document.querySelector(".rd-root") ?? document.body;
  return createPortal(
    <div className="rd bz-view" role="dialog" aria-modal="true" aria-label={a.name} ref={box} tabIndex={-1} onMouseDown={(e) => e.target === e.currentTarget && e.button === 0 && onClose()}>
      <header className="bz-view-h">
        <span className="rd-tr">{a.name}</span>
        <span className="rd-sp" />
        <a className="rd-ib" href={buzzMediaSrc(a.url, { name: a.name, download: true })} download={a.name} aria-label={a.kind === "video" ? "Video herunterladen" : "Bild herunterladen"} data-tip="Herunterladen">
          <Icon name="download" size={16} />
        </a>
        <IconButton icon="x" size={16} label="Schließen (Esc)" onClick={onClose} />
      </header>
      <div className="bz-view-s" onMouseDown={(e) => e.target === e.currentTarget && e.button === 0 && onClose()}>
        {a.kind === "video" ? <video key={a.url} src={src} controls autoPlay playsInline /> : <img key={a.url} src={src} alt={a.name} />}
      </div>
      {items.length > 1 && (
        <div className="bz-view-bar">
          <IconButton icon="left" size={18} label="Vorheriges" disabled={i === 0} onClick={() => setI(i - 1)} />
          <span className="rd-num" aria-live="polite">
            {i + 1} / {items.length}
          </span>
          <IconButton icon="right" size={18} label="Nächstes" disabled={i === items.length - 1} onClick={() => setI(i + 1)} />
        </div>
      )}
    </div>,
    root,
  );
}

/** Files and voice notes as Buzz's small cards (58px high, up to 384 wide): a 48px tile, the name, type and size. */
export function FileCards({ files }: { files: Att[] }) {
  return (
    <>
      {files.map((f) => {
        const e = ext(f.url) || ext(f.name);
        const opens = e === "pdf";
        const meta = [e ? e.toUpperCase() : "Datei", fileSize(f.size)].filter(Boolean).join(" · ");
        if (f.kind === "audio")
          return (
            <div key={f.url} className="bz-fcard aud">
              <span className="bz-ftile">
                <Icon name="wave" size={20} />
              </span>
              <span className="bz-fx">
                <span className="bz-fn rd-tr">{f.name}</span>
                <audio src={buzzMediaSrc(f.url, { name: f.name })} controls preload="metadata" aria-label={f.name} />
              </span>
            </div>
          );
        return (
          <a key={f.url} className="bz-fcard" href={buzzMediaSrc(f.url, { name: f.name, download: !opens })} target={opens ? "_blank" : undefined} rel="noreferrer" download={opens ? undefined : f.name} title={f.name}>
            <span className="bz-ftile">
              <Icon name="doc" size={20} />
            </span>
            <span className="bz-fx">
              <span className="bz-fn rd-tr">{f.name}</span>
              <span className="bz-fm">{meta}</span>
            </span>
            <Icon name={opens ? "ext" : "download"} size={16} />
          </a>
        );
      })}
    </>
  );
}

/** "Alle Bilder herunterladen" (Buzz MediaDownloadAction, for two or more pictures): one after another. */
export async function downloadAll(items: Att[]) {
  for (const a of items.filter((x) => x.kind === "image")) {
    const l = document.createElement("a");
    l.href = buzzMediaSrc(a.url, { name: a.name, download: true });
    l.download = a.name;
    document.body.append(l);
    l.click();
    l.remove();
    await new Promise((r) => setTimeout(r, 400));
  }
}
