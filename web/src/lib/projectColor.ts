// A project's colour (DESIGN.md "Hierarchie"): projects in one Bereich must be told apart at a glance, so each has
// a stable hue from its id. Muted, never the Bereich's own colour role (identity of the Bereich stays its swatch).
// The iPhone uses the same palette and hash (ios Design/Theme.swift T.projectColor).
export const PROJECT_COLORS = ["#5b7fbf", "#3f9484", "#b0783a", "#9064b0", "#bf5d78", "#6b8f3a", "#3b8db0", "#a2694a"];

/** FNV-1a over the id: the same project gets the same colour on every device. */
export function projectColor(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return PROJECT_COLORS[h % PROJECT_COLORS.length];
}
