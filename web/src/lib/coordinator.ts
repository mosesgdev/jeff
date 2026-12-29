import type { Project } from "./projects.ts";

/** A session that is a project's coordinator while that is switched on (it is the project's conversation, not a
 *  row in its lists). */
export const isActiveCoordinator = (s: { coordinator?: string; area: string | null }, projects: Project[] | null | undefined) =>
  !!s.coordinator && !!projects?.some((p) => p.id === s.coordinator && p.area === (s.area ?? "") && p.coordinator && !p.closed);

/** The projects whose coordinator is on, by name: what "Bereich wählen" lists under their Bereich. */
export const coordinated = (projects: Project[] | null | undefined): Project[] => (projects ?? []).filter((p) => p.coordinator && !p.closed).sort((a, b) => a.name.localeCompare(b.name, "de"));
