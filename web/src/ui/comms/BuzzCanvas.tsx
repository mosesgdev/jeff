// A channel's Canvas as Buzz Desktop shows it (src/bundled/channels/canvas-panel.tsx, CanvasView.tsx): the
// header offers "Canvas" only when the channel has a saved, non-empty one; the side pane shows it as Markdown.
// Reading only: editing, Markdown source and versions stay in Buzz (docs/buzz-parity.md, "Canvas").
import { useEffect, useState } from "react";
import { buzzCanvas, type BuzzCanvas } from "../../lib/buzz.ts";
import { IconButton } from "../ui.tsx";
import { BuzzMd } from "./BuzzMd.tsx";

// One read per channel and visit of the page; opening the pane reads again.
const seen = new Map<string, Promise<BuzzCanvas | null>>();
const read = (c: string, ch: string, fresh = false) => {
  const k = `${c}|${ch}`;
  if (fresh || !seen.has(k)) seen.set(k, buzzCanvas(c, ch).then((r) => r.canvas, () => null));
  return seen.get(k)!;
};

/** Whether the channel has a Canvas (Buzz CanvasLauncher: shown only when there is one). */
export function useHasCanvas(c: string, ch: string, dm: boolean) {
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    if (dm) return;
    let live = true;
    read(c, ch).then((d) => live && setHas(!!d));
    return () => void (live = false);
  }, [c, ch, dm]);
  return has;
}

const when = (s: number) => new Date(s * 1000).toLocaleDateString("de-AT", { day: "numeric", month: "short", year: new Date(s * 1000).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

export function CanvasPane({ c, ch, title, onClose }: { c: string; ch: string; title: string; onClose: () => void }) {
  const [doc, setDoc] = useState<BuzzCanvas | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setDoc(undefined);
    read(c, ch, true).then((d) => live && setDoc(d));
    return () => void (live = false);
  }, [c, ch]);
  return (
    <div className="bz-thread pane bz-canvas" aria-label={`Canvas in ${title}`}>
      <header className="bz-rh">
        <h2 className="bz-title rd-tr">Canvas</h2>
        <span className="bz-meta rd-tr rd-sp">in {title}</span>
        <IconButton icon="x" label="Canvas schließen (Esc)" onClick={onClose} />
      </header>
      <article className="bz-cnv" tabIndex={-1} aria-label="Gespeicherter Canvas" aria-busy={doc === undefined}>
        {doc === undefined ? null : doc ? (
          <>
            <BuzzMd text={doc.content} />
            <p className="bz-cnv-by">
              Zuletzt gespeichert von {doc.by}, {when(doc.at).replace(/\.$/, "")}. Bearbeiten geht in Buzz.
            </p>
          </>
        ) : (
          <p className="bz-cnv-by">Dieser Canvas ist leer.</p>
        )}
      </article>
    </div>
  );
}
