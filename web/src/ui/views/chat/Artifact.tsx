// An artifact card in the chat: a Claude artifact (a page published with Claude Code's Artifact tool, a
// claude.ai/artifact link; parsed in lib/answer.ts). Sheet tile, title, one meta line (Art · claude.ai),
// and the actions Öffnen (the browser pane beside the session, as T3 shows artifacts in a browser) and
// Link kopieren. Jeff serves nothing itself: the page lives on claude.ai, private to Alex' account.
import { createContext, useContext } from "react";
import { kindLabel, type Artifact } from "../../../lib/answer.ts";
import { info as toast } from "../../eingang/store.ts";
import { cx, IconButton } from "../../ui.tsx";

/** `open`: the session puts the link in its browser pane; without it, Öffnen opens a new tab. */
export type ArtifactCtx = { open?: (a: Artifact) => void };
export const ArtifactContext = createContext<ArtifactCtx>({});

export const openArtifactTab = (a: Artifact) => void window.open(a.url, "_blank", "noreferrer");
const copyLink = (a: Artifact) => void navigator.clipboard.writeText(a.url).then(() => toast("Link kopiert."), () => toast(a.url));

const TILE: Record<string, string> = { document: "doc", presentation: "deck", spreadsheet: "tab", site: "web", image: "bild", pdf: "pdf", email: "mail", dashboard: "dash", diagram: "diag" };

/** The type tile: a sheet with a folded corner and a short kind in mono. */
function ArtTile({ a }: { a: Artifact }) {
  return (
    <span className="rd-art-tile" aria-hidden>
      <i />
      <b>{TILE[a.kind] ?? "art"}</b>
    </span>
  );
}

/** One artifact. `className` forces a state on the Bauteile page; `disabled` is the off state. */
export function ArtifactCard({ a, className, disabled }: { a: Artifact; className?: string; disabled?: boolean }) {
  const ctx = useContext(ArtifactContext);
  const open = () => (ctx.open ? ctx.open(a) : openArtifactTab(a));
  return (
    <div className={cx("rd-art", disabled && "gone", className)} role="group" aria-label={`${kindLabel(a.kind)}: ${a.title}`}>
      <button type="button" className="rd-art-main" onClick={open} disabled={disabled} aria-label={`${a.title} öffnen`} data-tip={a.url}>
        <ArtTile a={a} />
        <span className="rd-art-tx">
          <span className="rd-art-n">{a.title}</span>
          <span className="rd-art-m">{kindLabel(a.kind)} · claude.ai</span>
        </span>
      </button>
      {!disabled && (
        <span className="rd-art-acts">
          <IconButton icon="ext" label="Öffnen" size={14} onClick={open} />
          <IconButton icon="files" label="Link kopieren" size={14} onClick={() => copyLink(a)} />
        </span>
      )}
    </div>
  );
}
