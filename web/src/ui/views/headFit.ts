// The session's head folds by measuring, never by a fixed width (DESIGN.md "Session-Kopf klappt per Messung ein"; the
// pattern of the composer's useComposerFit). The steps in force stand in data-fit on the row, views.css does the rest;
// all of it happens before the frame is painted, so nothing jumps.
import { useLayoutEffect, type RefObject } from "react";

/** What gives way, in this order. auto: "· automatisch". name: the Bereich's name (without a colour only the arrow
 *  stays). proj: the project's name ends in …. short: status mark and short pills also without a pane beside it.
 *  icon: the project is its folder. dot: servers, watchers and the link lose their words. tight: 8px between the tools.
 *  more: project, servers, watchers and the link go into one overflow menu. bare: the way back is its arrow. */
const STEPS = ["auto", "name", "proj", "short", "icon", "dot", "tight", "more", "bare"] as const;
/** The title gives way last. While only words can go (up to "short") it keeps ~20 characters, then ~12 until every step
 *  is taken (or all of a shorter one). */
const TITLE_WORDS = 160;
const TITLE_MIN = 104;
/** A project's name shorter than this says nothing: then only the folder. */
const PROJECT_MIN = 56;
const FOLDS = ":scope > .rd-pauto, :scope > .rd-ses-tools > :is(.rd-srv, .nb-hint)";

const visible = (e: Element) => e.getClientRects().length > 0;

export function useHeadFit(ref: RefObject<HTMLDivElement | null>, on: boolean) {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!on || !row) return;
    const roomFor = (sel: string, min: number) => {
      const e = row.querySelector<HTMLElement>(sel);
      return !e || !visible(e) || e.clientWidth >= Math.min(min, e.scrollWidth);
    };
    const fits = (title: number) => {
      const right = row.getBoundingClientRect().right + 0.5;
      const parts = row.querySelectorAll(":scope > *, :scope > .rd-coord-h > *");
      return Array.from(parts).every((e) => !visible(e) || e.getBoundingClientRect().right <= right) && roomFor(":scope > .rd-ses-t", title) && roomFor(":scope > .rd-pauto > .rd-tr", PROJECT_MIN);
    };
    const fit = () => {
      if (!visible(row)) return;
      delete row.dataset.fit;
      const taken: string[] = [];
      for (const [i, st] of STEPS.entries()) {
        if (fits(i <= STEPS.indexOf("short") ? TITLE_WORDS : TITLE_MIN)) break;
        // One entry alone gains nothing in a menu: its icon is as small as the menu's button.
        if (st === "more" && Array.from(row.querySelectorAll(FOLDS)).filter(visible).length < 2) continue;
        taken.push(st);
        row.dataset.fit = taken.join(" ");
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    // a new title, status, server or project (our own data-fit is an attribute, not watched)
    const mo = new MutationObserver(fit);
    mo.observe(row, { childList: true, subtree: true, characterData: true });
    // the app's font arrives after the first layout and is wider or narrower than the fallback
    document.fonts?.addEventListener("loadingdone", fit);
    return () => (ro.disconnect(), mo.disconnect(), document.fonts?.removeEventListener("loadingdone", fit));
  }, [on]);
}
