// The document viewer (DESIGN.md, "Dokumenten-Viewer"): a file Jeff made or a Bereich holds, read in Jeff
// instead of downloaded. A click on a file opens it here; only the arrow downloads. It sits in the pane beside
// a session (SessionPane.tsx), as the thread pane of a Bereich (its "Dokumente"), or, where neither exists,
// over the page (DocOverlay). The renderer follows the name (lib/doc.ts): Markdown rendered like the chat
// (with its source one click away), text and code in monospace, CSV as a table, PDF with pdf.js (PdfView.tsx),
// HTML in a sandboxed frame (no scripts, no same-origin), pictures and videos as they are, anything else a
// quiet page with the download. Beside a session a place in a picture, a PDF or an HTML preview can be marked and
// commented (MarkLayer.tsx, ⌘D).
import { Children, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Components } from "streamdown/core";
import { Markdown } from "../../lib/sd.ts";
import { createPortal } from "react-dom";
import { docKind, extOf, frontMatter, isText, parseCsv, TEXT_MAX } from "../../lib/doc.ts";
import { Frame } from "../Frame.tsx";
import { Icon, IconButton, Segmented, useLeaving } from "../ui.tsx";
import { MD, MediaSrcContext } from "./chat/Rich.tsx";
import { MarkLayer, canMark } from "./MarkLayer.tsx";
import { PdfView, type PdfApi } from "./PdfView.tsx";

/** Ticket ids and the like (IM-1429, PR-12) never break at their hyphen: each one is kept on one line. */
const TOKEN = /([A-Za-z][\w]*-[\w*#.]+(?:-[\w*#.]+)*)/;
const keepTokens = (children: ReactNode): ReactNode =>
  Children.map(children, (c) =>
    typeof c !== "string" ? c : c.split(TOKEN).map((part, i) => (i % 2 ? <span key={i} className="rd-nobr">{part}</span> : part)),
  );
/** The chat's Markdown parts, with table cells that keep tokens whole (the table scrolls sideways instead). */
const DOC_MD: Components = {
  ...MD,
  td: ({ children, style }) => <td style={style}>{keepTokens(children)}</td>,
  th: ({ children, style }) => <th style={style}>{keepTokens(children)}</th>,
};

type Text = { s: "loading" } | { s: "ok"; text: string } | { s: "big"; size: number } | { s: "bad" };

const mb = (n: number) => `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;

/** The body of a text file, fetched once; larger than TEXT_MAX it is not read at all. */
function useText(src: string, on: boolean): Text {
  const [t, setT] = useState<Text>({ s: "loading" });
  useEffect(() => {
    if (!on) return;
    setT({ s: "loading" });
    const c = new AbortController();
    (async () => {
      const r = await fetch(src, { signal: c.signal });
      if (!r.ok) return setT({ s: "bad" });
      const len = Number(r.headers.get("content-length") ?? 0);
      if (len > TEXT_MAX) return c.abort(), setT({ s: "big", size: len });
      const text = await r.text();
      setT(text.length > TEXT_MAX ? { s: "big", size: text.length } : { s: "ok", text });
    })().catch(() => !c.signal.aborted && setT({ s: "bad" }));
    return () => c.abort();
  }, [src, on]);
  return t;
}

/** Whether a file answers at all (PDF: a frame would show the error page otherwise). */
function useReachable(src: string, on: boolean) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!on) return;
    setOk(null);
    const c = new AbortController();
    fetch(src, { headers: { Range: "bytes=0-0" }, signal: c.signal })
      .then((r) => (void r.body?.cancel(), setOk(r.ok)))
      .catch(() => !c.signal.aborted && setOk(false));
    return () => c.abort();
  }, [src, on]);
  return ok;
}

function CopyIcon({ text }: { text: () => string }) {
  const [done, setDone] = useState(false);
  const t = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <IconButton
      icon={done ? "check" : "files"}
      label={done ? "Kopiert" : "Inhalt kopieren"}
      onClick={() =>
        navigator.clipboard.writeText(text()).then(() => {
          setDone(true);
          window.clearTimeout(t.current);
          t.current = window.setTimeout(() => setDone(false), 1400);
        }, () => {})
      }
    />
  );
}

/** The download, as a link (its own hit area), sized like the icon buttons beside it. */
export function DownloadIcon({ href, name }: { href: string; name: string }) {
  return (
    <a className="rd-ib" href={href} download={name} aria-label="Herunterladen" data-tip="Herunterladen" onClick={(e) => e.stopPropagation()}>
      <Icon name="download" size={14} />
    </a>
  );
}

function CsvTable({ text }: { text: string }) {
  const rows = useMemo(() => parseCsv(text.replace(/\n+$/, "")), [text]);
  const [head, ...body] = rows;
  const more = body.length > 2000;
  return (
    <div className="rd-doc-csv">
      <table>
        {head && (
          <thead>
            <tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {body.slice(0, 2000).map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {more && <p className="rd-doc-note">Die ersten 2000 von {body.length} Zeilen. Den Rest zeigt die Datei.</p>}
    </div>
  );
}

/** Markdown with its front matter as a quiet key/value block above the text. */
function MdDoc({ text, resolve }: { text: string; resolve?: DocProps["resolve"] }) {
  const { meta, body } = useMemo(() => frontMatter(text), [text]);
  return (
    <MediaSrcContext.Provider value={resolve ?? null}>
      {meta.length > 0 && (
        <dl className="rd-doc-meta">
          {meta.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <Markdown text={body} components={DOC_MD} />
    </MediaSrcContext.Provider>
  );
}

function Empty({ children, download, name }: { children: ReactNode; download: string; name: string }) {
  return (
    <div className="rd-empty rd-doc-empty">
      <Icon name="doc" size={22} />
      <p>{children}</p>
      <a className="rd-btn" href={download} download={name}>
        <Icon name="download" size={14} />
        Herunterladen
      </a>
    </div>
  );
}

export type DocProps = {
  /** The file's path as Jeff names it (title on the name). */
  path: string;
  /** The file inline (no download dialog). */
  src: string;
  /** The same file as a download. */
  download: string;
  /** Before the name in the header (the pane switcher). */
  head?: ReactNode;
  /** Before the close (the pane's Vollbild switch). */
  tools?: ReactNode;
  onClose: () => void;
  /** A web link in a Markdown file: where it opens (the browser pane); without it a new window. */
  onLink?: (url: string) => void;
  /** Absolute image paths inside Markdown. */
  resolve?: ((src: string, download?: boolean) => string) | null;
  /** The composer a marked place goes to (its data-cid). Without one nothing can be marked here. */
  composer?: () => string;
};

const ZOOM = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export function DocView({ path, src, download, head, tools, onClose, onLink, resolve, composer }: DocProps) {
  const name = path.split("/").pop() || path;
  const kind = docKind(name);
  const text = useText(src, isText(kind));
  const reach = useReachable(src, kind === "pdf");
  const [mode, setMode] = useState<"view" | "src">("view");
  const [mediaBad, setMediaBad] = useState(false);
  const [chromium, setChromium] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [marking, setMarking] = useState(false);
  const layer = useLeaving(marking || null);
  const box = useRef<HTMLDivElement>(null);
  const pdf = useRef<PdfApi>(null);
  useEffect(() => (setMode("view"), setMediaBad(false), setChromium(false), setZoom(1), setMarking(false)), [src]);
  const ext = extOf(name);
  const bad = (text.s === "bad" && isText(kind)) || reach === false || mediaBad;
  const link = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || a.hasAttribute("download") || !onLink || e.button !== 0 || e.metaKey || e.ctrlKey) return;
    if (!/^https?:\/\//.test(a.getAttribute("href") ?? "")) return;
    e.preventDefault();
    onLink(a.href);
  };

  let body: ReactNode;
  if (bad) body = <Empty download={download} name={name}>{name} ist nicht erreichbar (verschoben, gelöscht oder nicht freigegeben).</Empty>;
  else if (kind === "none") body = <Empty download={download} name={name}>Keine Vorschau für {ext ? `.${ext}` : "diese Datei"}</Empty>;
  else if (kind === "pdf") body = !reach ? <p className="rd-doc-wait">Lädt …</p> : chromium ? <Frame className="rd-doc-frame" src={src} title={name} /> : <PdfView src={src} name={name} zoom={zoom} api={pdf} onFail={() => setChromium(true)} onLink={onLink} />;
  else if (kind === "image") body = <div className="rd-doc-media"><img src={src} alt={name} onError={() => setMediaBad(true)} /></div>;
  else if (kind === "video") body = <div className="rd-doc-media"><video src={src} controls preload="metadata" onError={() => setMediaBad(true)} /></div>;
  else if (text.s === "loading") body = <p className="rd-doc-wait">Lädt …</p>;
  else if (text.s === "big") body = <Empty download={download} name={name}>{name} ist {mb(text.size)} groß. Jeff zeigt Text bis {mb(TEXT_MAX)}.</Empty>;
  else if (text.s === "ok") {
    if (kind === "md" && mode === "view")
      body = (
        <div className="rd-doc-read rd-jt md">
          <MdDoc text={text.text} resolve={resolve} />
        </div>
      );
    else if (kind === "csv" && mode === "view") body = <CsvTable text={text.text} />;
    else if (kind === "html" && mode === "view") body = <iframe className="rd-doc-frame rd-doc-html" sandbox="" srcDoc={text.text} title={name} />;
    else body = <pre className="rd-doc-pre">{text.text}</pre>;
  }
  const canSrc = (kind === "md" || kind === "csv" || kind === "html") && text.s === "ok";
  const inFrame = (kind === "pdf" && chromium) || (kind === "html" && mode === "view");
  const markable = !!composer && !bad && canMark(kind) && !(kind === "pdf" && (chromium || !reach)) && !(kind === "html" && (mode !== "view" || text.s !== "ok"));
  useEffect(() => void (!markable && setMarking(false)), [markable]);
  useEffect(() => {
    if (!markable) return;
    const k = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== "d") return;
      e.preventDefault();
      setMarking((m) => !m);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [markable]);
  const step = (d: 1 | -1) => setZoom((z) => ZOOM[Math.max(0, Math.min(ZOOM.length - 1, ZOOM.indexOf(z) + d))]);
  return (
    <div className="rd-doc">
      <div className="rd-pane-h rd-doc-h">
        {head}
        <span className="rd-doc-name rd-tr" title={path}>
          {name}
        </span>
        {canSrc && <Segmented label="Ansicht" value={mode} onChange={setMode} options={[["view", "Vorschau"], ["src", "Quelltext"]]} />}
        {kind === "pdf" && !bad && !chromium && (
          <>
            <IconButton icon="minus" label="Kleiner" disabled={zoom === ZOOM[0]} onClick={() => step(-1)} />
            <IconButton icon="plus" label="Größer" disabled={zoom === ZOOM.at(-1)} onClick={() => step(1)} />
          </>
        )}
        {markable && <IconButton icon="pick" label={marking ? "Markieren beenden (Esc)" : "Stelle markieren und kommentieren (⌘D)"} on={marking} onClick={() => setMarking(!marking)} />}
        {text.s === "ok" && !bad && <CopyIcon text={() => text.text} />}
        <DownloadIcon href={download} name={name} />
        {tools}
        <IconButton icon="x" label="Schließen (Esc)" onClick={onClose} />
      </div>
      <div className="rd-pane-body rd-doc-w">
        <div ref={box} className={"rd-doc-b" + (inFrame ? " is-frame" : "")} onClick={link}>
          {body}
        </div>
        {layer.value && markable && <MarkLayer out={layer.out} body={box} target={{ path, kind: kind as "image" | "pdf" | "html", pdf }} to={composer!} onEnd={() => setMarking(false)} />}
      </div>
    </div>
  );
}

/** Where no pane exists (Fokus, a meeting): the viewer over the page, Esc or the cross closes it. */
export function DocOverlay(p: DocProps) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), e.preventDefault(), p.onClose());
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [p.onClose]);
  return createPortal(
    <div className="rd rd-doc-over" onClick={p.onClose}>
      <div className="rd-doc-sheet" role="dialog" aria-label={p.path.split("/").pop()} onClick={(e) => e.stopPropagation()}>
        <DocView {...p} />
      </div>
    </div>,
    document.body,
  );
}
