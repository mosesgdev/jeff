// The session's head folds by measuring, never by a fixed width (DESIGN.md "Session-Kopf klappt per Messung ein"): the
// shared bar (Bar.tsx) with the head's own steps. views.css says what each step looks like.
import { TEXT_MIN, TEXT_WORDS, type BarFit } from "../Bar.tsx";

/** What gives way, in this order. auto: "· automatisch". name: the Bereich's name (without a colour only the arrow
 *  stays). proj: the project's name ends in …. short: status mark and short pills also without a pane beside it.
 *  icon: the project is its folder. dot: servers, watchers and the link lose their words. tight: 8px between the tools.
 *  more: project, servers, watchers and the link go into one overflow menu. bare: the way back is its arrow. */
const STEPS = ["auto", "name", "proj", "short", "icon", "dot", "tight", "more", "bare"] as const;
/** A project's name shorter than this says nothing: then only the folder. */
const PROJECT_MIN = 56;

/** The title gives way last. While only words can go (up to "short") it keeps ~20 characters, then ~12 until every
 *  step is taken. */
export const HEAD_FIT: BarFit = {
  steps: STEPS,
  folds: ":scope > .rd-pauto, :scope > .rd-ses-tools > :is(.rd-srv, .nb-hint)",
  keep: [
    { sel: ":scope > .rd-ses-t", min: (i) => (i <= STEPS.indexOf("short") ? TEXT_WORDS : TEXT_MIN) },
    { sel: ":scope > .rd-pauto > .rd-pauto-b > .rd-tr", min: () => PROJECT_MIN },
  ],
};
