// Areas (Bereiche) as the redesign shows them: a colour swatch, a tinted ground, light or dark.
// The config lists the areas (config/jeff.json "areas"); an area may carry its own "color".
// Without one, the area gets the next colour of the mockup's palette.
import type { AreaInfo, JeffConfig } from "../lib/api.ts";

export const PALETTE = ["#64748b", "#b08a4f", "#5f8f6b", "#8a6fb0", "#b0763d", "#4f7d8f", "#a35f6f"];
export const GLOBAL_GROUND = "#f3f3f3";
export const DARK_GROUND = "#141414";

export interface AreaLook {
  id: string;
  name: string;
  color: string;
  /** The ground tint for this area's pages (light). */
  ground: string;
  groundDark: string;
  /** Its logo (uploaded in the Bereich's settings, or from the config); none = the colour block. */
  logo?: string | null;
  customLogo?: boolean;
  /** The logo is an app icon (opaque, square): drawn edge to edge, not on the white plate (server `logoFull`). */
  logoFull?: boolean;
  /** The config's own colour or the palette's, what "Zurücksetzen" returns to. */
  baseColor?: string;
  configLabel?: string;
  /** The repository its T3 sessions work in (folder name), if it has one. */
  repo?: string | null;
  /** A side project: Heute protects its focus time first every day (Bereich settings). */
  focus?: boolean;
}

const mix = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a);
  const y = p(b);
  return "#" + x.map((v, i) => Math.round(v * t + y[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
};

export function areaLooks(ws: JeffConfig): AreaLook[] {
  return ws.areas.map((a: AreaInfo, i) => {
    const base = PALETTE[i % PALETTE.length];
    const color = /^#[0-9a-f]{6}$/i.test(a.color ?? "") ? a.color! : base;
    return { id: a.id, name: a.label, color, baseColor: base, configLabel: a.configLabel ?? a.label, logo: a.logo ?? null, customLogo: !!a.customLogo, logoFull: !!a.logoFull, ground: mix(color, GLOBAL_GROUND, 0.07), groundDark: mix(color, DARK_GROUND, 0.06), repo: a.repo ?? null, focus: !!a.focus };
  });
}

export const areaOf = (looks: AreaLook[], id: string | undefined | null) => (id ? looks.find((a) => a.id === id) : undefined);
