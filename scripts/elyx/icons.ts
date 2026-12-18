// Writes the app's icons for Elyx: every Hugeicon of the ICON map in web/src/ui/ui.tsx as design/icons/<name>.svg
// (black strokes, 24 grid, stroke 1.5; an asset layer's fill tints them), and the layer logos of
// web/src/ui/logos.ts as design/icons/logo-<key>.svg. Run after adding an icon: node scripts/elyx/icons.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Huge from "@hugeicons/core-free-icons";
import { LOGO_SVG } from "../../web/src/ui/logos.ts";

const root = join(import.meta.dirname, "../..");
const dir = join(root, "design/icons");
mkdirSync(dir, { recursive: true });
const src = readFileSync(join(root, "web/src/ui/ui.tsx"), "utf8");
const map = src.slice(src.indexOf("export const ICON = {"), src.indexOf("} as const;"));
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
let n = 0;
for (const [, name, icon] of map.matchAll(/^\s+(\w+): (\w+Icon),/gm)) {
  const shapes = (Huge as Record<string, [string, Record<string, string>][]>)[icon];
  const body = shapes
    .map(([tag, a]) => {
      const attrs = Object.entries(a)
        .filter(([k]) => k !== "key")
        .map(([k, v]) => `${kebab(k)}="${v === "currentColor" ? "#000000" : v}"`)
        .join(" ");
      return `  <${tag} ${attrs}/>`;
    })
    .join("\n");
  writeFileSync(join(dir, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">\n${body}\n</svg>\n`);
  n++;
}
for (const [k, svg] of Object.entries(LOGO_SVG)) writeFileSync(join(dir, `logo-${k}.svg`), svg.trim() + "\n");
console.log(`wrote ${n} icons, ${Object.keys(LOGO_SVG).length} logos`);
