// A bar: one line of controls that folds by measuring, never by a fixed width and never by cutting off (DESIGN.md
// "Spacing", point 5; taken from the session's head, "Session-Kopf klappt per Messung ein"). Every place is a class on
// the part itself (components.css "Bar"):
//   rd-bar-text  the one named text that shrinks and ends in "…"
//   rd-bar-sub   a quiet word beside it: goes first, as a whole
//   rd-bar-fix   keeps its size
//   rd-bar-sp    the free room between the two groups
//   rd-bar-end   the group on the right
// Every extra part has three steps: full (icon and word), icon, an entry in one overflow menu.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useContextMenu, type CtxItem } from "./ContextMenu.tsx";
import { Button, Icon, IconButton, cx, type IconName } from "./ui.tsx";

export type BarFit = {
  /** What gives way, in this order. The steps in force stand in data-fit on the row, CSS does the rest. */
  steps: readonly string[];
  /** The parts that go into the overflow menu in the step "more". One alone gains nothing there: its icon is as small
   *  as the menu's button. */
  folds: string;
  /** Texts and the width each keeps while `step` (its number in `steps`) is the next to be taken. */
  keep: { sel: string; min: (step: number) => number }[];
};
/** The text keeps about 20 characters while only words can go, then about 12 until every step is taken (or all of a
 *  shorter one); after that it gives way too. */
export const TEXT_WORDS = 160;
export const TEXT_MIN = 104;

const visible = (e: Element) => e.getClientRects().length > 0;

/** Folds the row before the frame is painted, so nothing jumps. `fit` must be a constant. */
export function useBarFit(ref: RefObject<HTMLElement | null>, on: boolean, { steps, folds, keep }: BarFit) {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!on || !row) return;
    const roomFor = (sel: string, min: number) => {
      const e = row.querySelector<HTMLElement>(sel);
      return !e || !visible(e) || e.clientWidth >= Math.min(min, e.scrollWidth);
    };
    const fits = (step: number) => {
      const right = row.getBoundingClientRect().right + 0.5;
      return Array.from(row.children).every((e) => !visible(e) || e.getBoundingClientRect().right <= right) && keep.every((k) => roomFor(k.sel, k.min(step)));
    };
    const fit = () => {
      if (!visible(row)) return;
      delete row.dataset.fit;
      const taken: string[] = [];
      for (const [i, st] of steps.entries()) {
        if (fits(i)) break;
        if (st === "more" && Array.from(row.querySelectorAll(folds)).filter(visible).length < 2) continue;
        taken.push(st);
        row.dataset.fit = taken.join(" ");
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    // a new text, status or part (our own data-fit is an attribute, not watched)
    const mo = new MutationObserver(fit);
    mo.observe(row, { childList: true, subtree: true, characterData: true });
    // the app's font arrives after the first layout and is wider or narrower than the fallback
    document.fonts?.addEventListener("loadingdone", fit);
    return () => (ro.disconnect(), mo.disconnect(), document.fonts?.removeEventListener("loadingdone", fit));
  }, [on, steps, folds, keep]);
}

/** An extra part of a bar. `mark` stands in for its icon while it works (a spinner). */
export type BarAct = { icon: IconName; label: string; run: () => void; tip?: string; quiet?: boolean; disabled?: boolean; mark?: ReactNode };

const FIT: BarFit = {
  steps: ["sub", "name", "icon", "more"],
  folds: ":scope > .rd-bar-end > .rd-bar-act",
  keep: [{ sel: ":scope > .rd-bar-text", min: (i) => (i < 2 ? TEXT_WORDS : TEXT_MIN) }],
};

/** The bar with its extra parts as data; what stands on its left are the children, each with its class. `note`: a part
 *  of its own in front of them (the session's "Link im Browser"): it loses its word like them, but never goes into the
 *  menu. */
export function Bar({ acts = [], note, className, children }: { acts?: BarAct[]; note?: ReactNode; className?: string; children: ReactNode }) {
  const row = useRef<HTMLElement>(null);
  useBarFit(row, true, FIT);
  const menu = useContextMenu();
  const items = (): CtxItem[] => acts.map((a) => ({ label: a.label, icon: a.icon, run: a.run, disabled: a.disabled }));
  return (
    <header ref={row} className={cx("rd-bar", className)}>
      {children}
      <span className="rd-bar-sp" />
      {(acts.length > 0 || note) && (
        <span className="rd-bar-end">
          {note}
          {acts.map((a) => (
            <Button key={a.label} size="sm" variant={a.quiet ? "quiet" : "secondary"} className="rd-bar-act" onClick={a.run} disabled={a.disabled} aria-label={a.label} tip={a.tip ?? a.label}>
              {a.mark ?? <Icon name={a.icon} size={14} />}
              <span className="rd-bar-l">{a.label}</span>
            </Button>
          ))}
          {acts.length > 1 && <IconButton icon="down" size={16} className="rd-bar-more" label={`Mehr: ${acts.map((a) => a.label).join(", ")}`} aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={(e) => menu.showAt(e.currentTarget, items(), true)} />}
        </span>
      )}
      {menu.node}
    </header>
  );
}
