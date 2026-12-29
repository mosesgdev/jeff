// The app's one short message (store.ts info, notice, act): "Verschoben nach …", what failed, Rückgängig. The Eingang
// draws it itself; on every other view the shell does (AppToast in index.tsx), so it is never missing and never twice.
import { useLayoutEffect, useState } from "react";
import { JeffAvatar, Toast } from "../ui.tsx";
import { undo, useEin } from "./store.ts";

export function EinToast({ onUndo, bottom }: { onUndo: () => void; bottom?: number }) {
  const t = useEin().toast;
  if (!t) return null;
  return (
    <Toast float style={bottom === undefined ? undefined : { bottom }} action={t.noUndo ? undefined : "Rückgängig"} onAction={onUndo} bar={!t.noUndo || t.kind === "work"} key={t.t0}>
      {t.jeff && <JeffAvatar k={"t" + t.t0} size={28} mode="done" style={{ margin: "calc(-1 * var(--s1))" }} />}
      {t.text}
      {t.link && (
        <>
          {" "}
          <button type="button" className="rd-tlink" onClick={t.link.run}>
            {t.link.label}
          </button>
        </>
      )}
    </Toast>
  );
}

/** Outside the Eingang: at the stage's foot, above the composer and another toast there, so it covers no field. */
export function AppToast({ view }: { view: string }) {
  const t = useEin().toast;
  const [bottom, setBottom] = useState<number>();
  useLayoutEffect(() => {
    const stage = document.querySelector(".rd-stage");
    if (!t || !stage) return;
    const s = stage.getBoundingClientRect();
    const mid = s.left + s.width / 2;
    const tops = [...stage.querySelectorAll(".rd-cw, .rd-aask, .rd-toast.float")]
      .filter((e) => e.parentElement !== stage)
      .map((e) => e.getBoundingClientRect())
      // what stands in the stage's lower half and under its middle, where the message goes
      .filter((r) => r.height > 0 && r.top > s.top + s.height / 2 && r.left < mid && r.right > mid)
      .map((r) => s.bottom - r.top + 12);
    setBottom(tops.length ? Math.max(...tops) : undefined);
  }, [t?.t0, view]); // eslint-disable-line react-hooks/exhaustive-deps
  return <EinToast onUndo={() => void undo()} bottom={bottom} />;
}
