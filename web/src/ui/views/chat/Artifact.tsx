// An artifact card in the chat: a Claude artifact (a page published with Claude Code's Artifact tool, a
// claude.ai/artifact link; parsed in lib/answer.ts). claude.ai logo, title, one meta line (Art · Stand),
// and the actions Öffnen (the browser pane beside the session, as T3 shows artifacts in a browser) and
// Link kopieren. Jeff serves nothing itself: the page lives on claude.ai, private to Alex' account.
import { createContext, useContext } from "react";
import { kindLabel, shownUrl, standLabel, type Artifact } from "../../../lib/answer.ts";
import { info as toast } from "../../eingang/store.ts";
import { cx, IconButton } from "../../ui.tsx";

/** `open`: the session puts the link in its browser pane; without it, Öffnen opens a new tab. */
export type ArtifactCtx = { open?: (a: Artifact) => void };
export const ArtifactContext = createContext<ArtifactCtx>({});

export const openArtifactTab = (a: Artifact) => void window.open(a.url, "_blank", "noreferrer");
const copyLink = (a: Artifact) => void navigator.clipboard.writeText(a.url).then(() => toast("Link kopiert."), () => toast("Kopieren fehlgeschlagen."));

/** The claude.ai logo on a tile: grey at rest, its own colour on hover (DESIGN.md §2.5). */
function ClaudeTile() {
  return (
    <span className="rd-art-logo" aria-hidden>
      <img src="/brand/claude.png" alt="" width={34} height={34} />
    </span>
  );
}

/** One artifact. `className` forces a state on the Bauteile page; `disabled` is the off state. */
export function ArtifactCard({ a, className, disabled }: { a: Artifact; className?: string; disabled?: boolean }) {
  const ctx = useContext(ArtifactContext);
  const open = () => (ctx.open ? ctx.open(a) : openArtifactTab(a));
  return (
    <div className={cx("rd-art", disabled && "gone", className)} role="group" aria-label={`${kindLabel(a.kind)}: ${a.title}`}>
      <button type="button" className="rd-art-main" onClick={open} disabled={disabled} aria-label={`${a.title} öffnen`} data-tip={shownUrl(a.url)}>
        <ClaudeTile />
        <span className="rd-art-tx">
          <span className="rd-art-n">{a.title}</span>
          <span className="rd-art-m">{[kindLabel(a.kind), standLabel(a.updated) || "claude.ai"].join(" · ")}</span>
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
