// A Claude artifact in an answer (`::artifact{url title}` or a line that is only its claude.ai link, lib/answer.ts):
// a calm card where the line stands, in the shape of a file from Jeff (MediaFile): icon, title (one line, cut with
// an ellipsis), one meta line, the copy action at the end. A click opens it where every link of the session opens:
// the session's browser pane (JumpContext → openUrl); without a page around it, a new window. The share token
// (?sk=…) never shows, not in the tooltip either.
import { useContext } from "react";
import { kindLabel, shownUrl, standLabel, type Artifact } from "../../../lib/answer.ts";
import { dragProps, linkRef } from "../../../lib/drag.ts";
import { info as toast } from "../../eingang/store.ts";
import { Icon, IconButton } from "../../ui.tsx";
import { JumpContext } from "./Rich.tsx";

const metaOf = (a: Artifact) => [kindLabel(a.kind), standLabel(a.updated) || "claude.ai"].join(" · ");

export function ArtifactCard({ a, className }: { a: Artifact; className?: string }) {
  const jump = useContext(JumpContext);
  const open = () => (jump ? jump({ to: "url", url: a.url, title: a.title }) : window.open(a.url, "_blank", "noreferrer"));
  const copy = () => void navigator.clipboard.writeText(a.url).then(() => toast("Link kopiert."), () => toast("Kopieren fehlgeschlagen."));
  const link = linkRef(a.url, a.title);
  return (
    <div className={"rd-rc rd-mfile rd-art" + (className ? " " + className : "")} role="group" aria-label={`Claude-Artefakt: ${a.title}`}>
      <button type="button" className="rd-mfile-open rd-art-open" {...(link ? dragProps(link) : {})} onClick={open} title={`${a.title}\n${shownUrl(a.url)}`}>
        <Icon name="doc" />
        <span className="rd-art-tx">
          <span className="rd-art-n">{a.title}</span>
          <span className="rd-art-m">{metaOf(a)}</span>
        </span>
      </button>
      <IconButton icon="clipboard" label="Link kopieren" size={14} className="rd-art-cp" onClick={copy} />
    </div>
  );
}
