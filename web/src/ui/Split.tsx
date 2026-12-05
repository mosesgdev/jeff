// The thread pane: one pattern for every list that opens a thread (a Bereich's sessions, a Buzz channel's
// threads). The list stays on the left and narrows to a column, the thread opens on the right with its own
// close. Esc closes the thread. On a narrow window the thread takes the whole stage. See DESIGN.md, "Thread pane".
import { useEffect, type ReactNode } from "react";
import { cx } from "./ui.tsx";

export function ThreadSplit({ list, pane, onClose, className }: { list: ReactNode; pane: ReactNode | null; onClose: () => void; className?: string }) {
  const open = !!pane;
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      // A menu, a dialog or a field that handles Esc itself goes first.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.("[role=menu], [role=dialog]")) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose]);
  return (
    <div className={cx("rd-split", open && "open", className)}>
      <div className="rd-split-l">{list}</div>
      {open && <section className="rd-split-r">{pane}</section>}
    </div>
  );
}
