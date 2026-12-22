// Find in the conversation (⌘F), as Buzz Desktop has it (src/app/shell/FindInPage.tsx, find-in-page.ts): a small
// bar at the pane's top right, every match marked with the CSS Custom Highlight API, the current one stronger,
// Enter and ⇧Enter (or the arrows) step, "i / n" counts, Esc closes and returns focus. It searches the messages
// Jeff has loaded in this pane.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { IconButton } from "../ui.tsx";

type HL = { set: (k: string, v: unknown) => void; delete: (k: string) => void };
const highlights = (): HL | null => ((globalThis as { CSS?: { highlights?: HL } }).CSS?.highlights ?? null);
const Highlight = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

/** Every case-insensitive match of `q` in the bubbles under `scope`, in reading order. */
export function findRanges(scope: HTMLElement, q: string): Range[] {
  const needle = q.toLocaleLowerCase("de");
  if (!needle) return [];
  const out: Range[] = [];
  for (const bubble of scope.querySelectorAll<HTMLElement>(".bz-bubble, .bz-fcard")) {
    const walk = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = (n.nodeValue ?? "").toLocaleLowerCase("de");
      for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + needle.length)) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + needle.length);
        out.push(r);
      }
    }
  }
  return out;
}

/** ⌘F opens it in the pane that owns it (`owns` decides, so a thread beside the channel takes its own). */
export function FindBar({ scope, owns, version }: { scope: RefObject<HTMLElement | null>; owns: () => boolean; version: unknown }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [n, setN] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const ranges = useRef<Range[]>([]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (!scope.current?.offsetParent || !owns()) return;
      e.preventDefault();
      if (!open) back.current = document.activeElement as HTMLElement | null;
      setOpen(true);
      requestAnimationFrame(() => (field.current?.focus(), field.current?.select()));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, owns, scope]);

  // Marks again whenever the text or the messages change; the current match stays in place when it can.
  useLayoutEffect(() => {
    const hl = highlights();
    if (!open || !scope.current) return void (hl?.delete("bz-find"), hl?.delete("bz-find-active"));
    const rs = findRanges(scope.current, q.trim() ? q : "");
    ranges.current = rs;
    setN(rs.length);
    setAt((a) => (rs.length ? Math.min(a, rs.length - 1) : 0));
    if (hl && Highlight) hl.set("bz-find", new Highlight(...rs));
  }, [open, q, version, scope]);

  useLayoutEffect(() => {
    const hl = highlights();
    const r = ranges.current[at];
    if (!open || !r) return void hl?.delete("bz-find-active");
    if (hl && Highlight) hl.set("bz-find-active", new Highlight(r));
    (r.startContainer.parentElement as HTMLElement | null)?.scrollIntoView({ block: "center" });
  }, [at, n, open]);

  useEffect(() => () => (highlights()?.delete("bz-find"), highlights()?.delete("bz-find-active")), []);

  const step = (d: number) => n && setAt((a) => (a + d + n) % n);
  const close = () => {
    setOpen(false);
    setQ("");
    setAt(0);
    back.current?.focus?.();
  };
  if (!open) return null;
  return (
    <div className="bz-find">
      <div className="bz-find-b rd-pop" role="search" aria-label="Im Gespräch suchen">
        <input
          ref={field}
          className="bz-find-q"
          value={q}
          placeholder="Im Gespräch suchen"
          aria-label="Im Gespräch suchen"
          onChange={(e) => (setQ(e.target.value), setAt(0))}
          onKeyDown={(e) => {
            if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), close());
            else if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), step(e.shiftKey || e.key === "ArrowUp" ? -1 : 1));
          }}
        />
        <span className="bz-find-n rd-num" aria-live="polite">
          {q.trim() ? (n ? `${at + 1} / ${n}` : "Keine Treffer") : ""}
        </span>
        <IconButton icon="up" label="Vorheriger Treffer" disabled={!n} onClick={() => step(-1)} />
        <IconButton icon="arrowDown" label="Nächster Treffer" disabled={!n} onClick={() => step(1)} />
        <IconButton icon="x" label="Suche schließen" onClick={close} />
      </div>
    </div>
  );
}
