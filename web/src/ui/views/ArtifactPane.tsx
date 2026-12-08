// The artifact pane beside a session (SessionPane.tsx): one file the agent made, previewed in place.
// Header: switcher, title, version choice, Herunterladen, Im Finder (Mac app), Schließen (Esc).
//   HTML      read as text into a sandboxed iframe (allow-scripts only, no same-origin): it runs, but never
//             as Jeff, never with Jeff's cookies or API.
//   PDF       the browser's own viewer; pictures as they are; Markdown rendered.
//   docx/pptx/xlsx  converted to PDF on the server when LibreOffice is there, else a file card.
import { useEffect, useState, type ReactNode } from "react";
import { KIND_LABEL, nameOf, sizeLabel, versionsOf, viewOf, type Artifact } from "../../lib/answer.ts";
import { Button, IconButton } from "../ui.tsx";
import { ArtTile, artKey, canReveal, downloadArtifact, loadInfo, revealArtifact, type ArtSrc, type ArtState } from "./chat/Artifact.tsx";
import { Md } from "./chat/Rich.tsx";

const hhmm = (ms: number) => new Date(ms).toLocaleString("de-DE", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

export function ArtifactPane({ a, list, src, sw, onPick, onClose }: { a: Artifact; list: Artifact[]; src: ArtSrc; sw: ReactNode; onPick: (a: Artifact) => void; onClose: () => void }) {
  const versions = versionsOf(a, list).filter((v) => v.version || v.path === a.path);
  const [st, setSt] = useState<ArtState>(null);
  useEffect(() => {
    let live = true;
    setSt(null);
    const u = src.info?.(a.path);
    if (u) void loadInfo(u, true).then((x) => live && setSt(x));
    return () => void (live = false);
  }, [a.path, src]);
  return (
    <>
      <div className="rd-pane-h rd-art-h">
        {sw}
        <span className="rd-art-pt rd-tr" title={a.path}>
          {a.title}
        </span>
        {versions.length > 1 ? (
          <label className="rd-art-ver">
            <select
              aria-label="Version"
              value={artKey(a)}
              onChange={(e) => {
                const v = versions.find((x) => artKey(x) === e.target.value);
                if (v) onPick(v);
              }}
            >
              {versions.map((v) => (
                <option key={artKey(v)} value={artKey(v)}>
                  {v.version || nameOf(v.path)}
                </option>
              ))}
            </select>
          </label>
        ) : a.version ? (
          <span className="rd-art-ver">{a.version}</span>
        ) : null}
        {a.draft && <span className="rd-art-draft">Entwurf</span>}
        <span className="rd-sp" />
        <Button size="sm" icon="download" onClick={() => downloadArtifact(a, src)} disabled={st === "missing"}>
          Herunterladen
        </Button>
        {canReveal() && <IconButton icon="folder" label="Im Finder zeigen" onClick={() => revealArtifact(a, src)} disabled={st === "missing"} />}
        <IconButton icon="x" label="Schließen (Esc)" onClick={onClose} />
      </div>
      <div className="rd-pane-body rd-art-view">{st === "missing" ? <FileCard a={a} src={src} st={st} /> : <Preview key={artKey(a)} a={a} src={src} st={st} />}</div>
      <div className="rd-art-foot">
        <span>{KIND_LABEL[a.kind]}</span>
        <span>aus dieser Session</span>
        <span className="rd-sp" />
        {st && st !== "missing" && <span className="rd-mono">{hhmm(st.mtime)}</span>}
        {st && st !== "missing" && <span className="rd-mono">{sizeLabel(st.size)}</span>}
      </div>
    </>
  );
}

/** Text of a file (HTML, Markdown), or false when it is not there. */
function useText(url: string) {
  const [t, setT] = useState<string | null | false>(null);
  useEffect(() => {
    let live = true;
    setT(null);
    fetch(url).then(
      (r) => (r.ok ? r.text().then((x) => live && setT(x)) : live && setT(false)),
      () => live && setT(false),
    );
    return () => void (live = false);
  }, [url]);
  return t;
}

function Preview({ a, src, st }: { a: Artifact; src: ArtSrc; st: ArtState }) {
  const view = viewOf(a);
  if (view === "html") return <HtmlView a={a} src={src} />;
  if (view === "markdown" || view === "text") return <TextView a={a} src={src} md={view === "markdown"} />;
  if (view === "pdf") return <iframe className="rd-art-frame" src={src.file(a.path)} title={a.title} />;
  if (view === "image")
    return (
      <div className="rd-art-pic">
        <img src={src.file(a.path)} alt={a.title} />
      </div>
    );
  if (view === "office" && src.preview && st && st !== "missing" && st.preview) return <OfficeView a={a} src={src} st={st} />;
  return <FileCard a={a} src={src} st={st} />;
}

function HtmlView({ a, src }: { a: Artifact; src: ArtSrc }) {
  const t = useText(src.file(a.path));
  if (t === null) return <p className="rd-i3 rd-pane-wait">Lädt …</p>;
  if (t === false) return <FileCard a={a} src={src} st="missing" />;
  // sandbox without allow-same-origin: an opaque origin, so the page cannot reach Jeff or its storage.
  return <iframe className="rd-art-frame" sandbox="allow-scripts" srcDoc={t} title={a.title} referrerPolicy="no-referrer" />;
}

function TextView({ a, src, md }: { a: Artifact; src: ArtSrc; md: boolean }) {
  const t = useText(src.file(a.path));
  if (t === null) return <p className="rd-i3 rd-pane-wait">Lädt …</p>;
  if (t === false) return <FileCard a={a} src={src} st="missing" />;
  return (
    <div className="rd-art-scroll">
      <div className="rd-art-page md">{md ? <Md text={t} /> : <pre>{t}</pre>}</div>
    </div>
  );
}

/** docx/pptx/xlsx as a PDF the server made; while it converts, a quiet line; if it fails, the file card. */
function OfficeView({ a, src, st }: { a: Artifact; src: ArtSrc; st: ArtState }) {
  const url = src.preview!(a.path);
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setOk(null);
    // Ask once (the server converts and caches), then show the same URL in the viewer.
    fetch(url, { headers: { Range: "bytes=0-0" } }).then(
      (r) => live && setOk(r.ok),
      () => live && setOk(false),
    );
    return () => void (live = false);
  }, [url]);
  if (ok === null) return <p className="rd-i3 rd-pane-wait">Vorschau wird erstellt …</p>;
  if (!ok) return <FileCard a={a} src={src} st={st} note="Keine Vorschau möglich." />;
  return <iframe className="rd-art-frame" src={url} title={a.title} />;
}

/** No preview: the file as a card with its one action. */
function FileCard({ a, src, st, note }: { a: Artifact; src: ArtSrc; st: ArtState; note?: string }) {
  const gone = st === "missing";
  return (
    <div className="rd-art-none">
      <ArtTile a={a} />
      <p className="rd-art-n">{nameOf(a.path)}</p>
      <p className="rd-art-m">
        {gone ? "Die Datei ist nicht erreichbar." : (note ?? (viewOf(a) === "office" ? "Keine Vorschau: LibreOffice fehlt auf dem Server." : "Für diese Datei gibt es keine Vorschau."))}
        {!gone && st ? ` ${sizeLabel(st.size)}.` : ""}
      </p>
      {!gone && (
        <Button size="sm" icon="download" onClick={() => downloadArtifact(a, src)}>
          Herunterladen
        </Button>
      )}
    </div>
  );
}
