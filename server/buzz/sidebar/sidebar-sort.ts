// Ported verbatim from Buzz Desktop (Block Buzz, commit a3811ada2c63, 1.0.22-preview),
// src/features/relay/sidebar-sort.ts. Copyright 2026 Block, Inc., Apache License 2.0 (see NOTICE and
// LICENSES/Buzz-Apache-2.0.txt). Changes: none.
// Keep it in step with Buzz: this is the exact wire format of Alex's sidebar order in Buzz (kind 30078).
export type SidebarSortMode = "alpha" | "recent" | `plugin:${string}`;

export function isSidebarSortMode(value: unknown): value is SidebarSortMode {
  return (
    value === "alpha" ||
    value === "recent" ||
    (typeof value === "string" &&
      value.length <= 512 &&
      /^plugin:[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/.test(
        value,
      ))
  );
}

/** Sidebar-placed pages, such as Activity, ordered among the sections. */
export const SIDEBAR_PAGES_SECTION = "pages";

/** An unsaved card reads as A–Z, as every app version has always read it, so
 * an older A–Z choice (stored as absence) never turns into Recent. Solo is the
 * one exception: it reads as Recent and always saves its choice explicitly. */
export function defaultSidebarSort(group: string): SidebarSortMode {
  return group === "solo" ? "recent" : "alpha";
}

export function sidebarSortNeedsActivity(mode: SidebarSortMode): boolean {
  return mode === "recent" || mode.startsWith("plugin:");
}
