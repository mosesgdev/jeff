// An artifact card in the chat: a file the agent made (::artifact{…} or a MEDIA: path with a known
// extension, lib/answer.ts). Type tile, title, one meta line (Art · Größe · Uhrzeit · Version), and the
// actions: Öffnen (the artifact pane beside the session), Herunterladen, Im Finder (Mac app only).
// A draft sits in the tint until Alex approves it (DESIGN.md §2.4).
import { createContext, useContext, useEffect, useState } from "react";
import { shell } from "../../../lib/api.ts";
import { KIND_LABEL, nameOf, sizeLabel, viewOf, type Artifact } from "../../../lib/answer.ts";
import { cx, IconButton } from "../../ui.tsx";
import { info as toast } from "../../eingang/store.ts";

/** Where an artifact's bytes come from. Hermes files live on mini1 (/api/artifacts); a T3 session's files on
 *  its Mac, through the session's file route (no info, no conversion there). */
export type ArtSrc = { file: (path: string, download?: boolean) => string; info: ((path: string) => string) | null; preview: ((path: string) => string) | null };
const q = (p: string) => `path=${encodeURIComponent(p)}`;
export const HERMES_SRC: ArtSrc = {
  file: (p, dl) => `/api/artifacts/file?${q(p)}${dl ? "&download=1" : ""}`,
  info: (p) => `/api/artifacts/info?${q(p)}`,
  preview: (p) => `/api/artifacts/preview?${q(p)}`,
};
export const t3Src = (sid: string): ArtSrc => ({ file: (p) => `/api/sessions/${encodeURIComponent(sid)}/file?${q(p)}`, info: null, preview: null });

export type ArtifactCtx = { src: ArtSrc; /** Opens the pane; without it, Öffnen opens the file itself. */ open?: (a: Artifact) => void; /** The one open in the pane. */ openKey?: string | null };
export const ArtifactContext = createContext<ArtifactCtx>({ src: HERMES_SRC });
export const artKey = (a: Pick<Artifact, "path" | "version">) => a.path + "\n" + a.version;

export type ArtInfo = { size: number; mtime: number; type: string; preview?: boolean };
/** null = loading or unknown, "missing" = refused or gone. */
export type ArtState = ArtInfo | "missing" | null;
const infos = new Map<string, Promise<ArtState>>();
export function loadInfo(url: string, fresh = false): Promise<ArtState> {
  let p = fresh ? undefined : infos.get(url);
  if (!p) {
    p = fetch(url).then<ArtState, ArtState>(
      (r) => {
        if (r.ok) return r.json() as Promise<ArtInfo>;
        // Not there (yet: the agent may still be writing it): ask again after a while.
        setTimeout(() => infos.delete(url), 10_000);
        return r.status === 403 || r.status === 404 ? ("missing" as const) : null;
      },
      () => (infos.delete(url), null), // offline: ask again next time
    );
    infos.set(url, p);
  }
  return p;
}
export function useArtifactInfo(path: string, src: ArtSrc, fixed?: ArtState): ArtState {
  const url = src.info?.(path) ?? null;
  const [st, setSt] = useState<ArtState>(fixed ?? null);
  useEffect(() => {
    if (fixed !== undefined || !url) return;
    let live = true;
    let t: number | undefined;
    // A file not there yet (the agent may still be writing it): ask again every 10 s, a minute long.
    const ask = (n: number, fresh: boolean) =>
      void loadInfo(url, fresh).then((x) => {
        if (!live) return;
        setSt(x);
        if (x === "missing" && n < 6) t = window.setTimeout(() => ask(n + 1, true), 10_000);
      });
    ask(0, false);
    return () => void ((live = false), window.clearTimeout(t));
  }, [url, fixed]);
  return fixed !== undefined ? fixed : st;
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const fileName = (a: Artifact) => nameOf(a.path);

export function downloadArtifact(a: Artifact, src: ArtSrc) {
  const el = document.createElement("a");
  el.href = src.file(a.path, true);
  el.download = fileName(a);
  document.body.appendChild(el);
  el.click();
  el.remove();
}
/** The Mac app saves it to Downloads and shows it in Finder (the file itself sits on mini1). */
export const canReveal = () => !!shell()?.files?.reveal;
export function revealArtifact(a: Artifact, src: ArtSrc) {
  const files = shell()?.files;
  if (!files) return;
  files.reveal(src.file(a.path, true), fileName(a)).then(
    (p) => p || toast("Datei nicht erreichbar."),
    () => toast("Datei nicht erreichbar."),
  );
}

export const metaLine = (a: Artifact, st: ArtState) =>
  st === "missing" ? `${KIND_LABEL[a.kind]} · nicht erreichbar` : [KIND_LABEL[a.kind], st && sizeLabel(st.size), st && hhmm(st.mtime), a.version].filter(Boolean).join(" · ");

/** The type tile: a sheet with a folded corner and the extension in mono; pictures show themselves. */
export function ArtTile({ a, src }: { a: Artifact; src?: string }) {
  const [bad, setBad] = useState(false);
  const pic = !!src && !bad && viewOf(a) === "image";
  return (
    <span className={cx("rd-art-tile", pic && "pic")} aria-hidden>
      {pic ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} /> : <i />}
      <b>{(a.ext || "datei").slice(0, 4)}</b>
    </span>
  );
}

/** One artifact. `state` and `className` are for the Bauteile page (a fixed state, forced hover/focus). */
export function ArtifactCard({ a, state, className, disabled }: { a: Artifact; state?: ArtState; className?: string; disabled?: boolean }) {
  const ctx = useContext(ArtifactContext);
  const st = useArtifactInfo(a.path, ctx.src, state);
  const gone = st === "missing" || !!disabled;
  const open = !!ctx.openKey && ctx.openKey === artKey(a);
  const view = viewOf(a);
  const doOpen = () => {
    if (ctx.open) return ctx.open(a);
    if (view === "pdf" || view === "image") window.open(ctx.src.file(a.path), "_blank", "noreferrer");
    else downloadArtifact(a, ctx.src);
  };
  return (
    <div className={cx("rd-art", open && "open", a.draft && "draft", gone && "gone", className)} role="group" aria-label={`${KIND_LABEL[a.kind]}: ${a.title}`}>
      <button type="button" className="rd-art-main" onClick={doOpen} disabled={gone} aria-label={`${a.title} öffnen`} title={a.path}>
        <ArtTile a={a} src={st !== "missing" && !disabled ? ctx.src.file(a.path) : undefined} />
        <span className="rd-art-tx">
          <span className="rd-art-n">{a.title}</span>
          <span className="rd-art-m">{metaLine(a, disabled ? "missing" : st)}</span>
        </span>
      </button>
      {a.draft && <span className="rd-art-draft">Entwurf</span>}
      {!gone && (
        <span className="rd-art-acts">
          <IconButton icon="ext" label="Öffnen" size={14} onClick={doOpen} />
          <IconButton icon="download" label="Herunterladen" size={14} onClick={() => downloadArtifact(a, ctx.src)} />
          {canReveal() && <IconButton icon="folder" label="Im Finder zeigen" size={14} onClick={() => revealArtifact(a, ctx.src)} />}
        </span>
      )}
    </div>
  );
}
