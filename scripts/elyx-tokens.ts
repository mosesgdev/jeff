// Writes the Elyx design tokens (design/tokens/*.elyx) from the app's own values. The one source stays
// web/src/ui/tokens.css (+ the Bereich palette in web/src/ui/areas.ts); never edit the generated files by hand.
// Also copies the app's fonts (Geist, Geist Mono from @fontsource-variable) to design/fonts/ for Elyx.
// Run after changing tokens.css: node scripts/elyx-tokens.ts        (--check: exit 1 if the files are stale)
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DARK_GROUND, GLOBAL_GROUND, PALETTE } from "../web/src/ui/areas.ts";

const root = join(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const css = readFileSync(join(root, "web/src/ui/tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties of the first rule whose selector list starts with `sel`. */
function block(sel: string): Map<string, string> {
  const i = css.indexOf(sel);
  if (i < 0) throw new Error(`tokens.css: no rule ${sel}`);
  const body = css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
  const m = new Map<string, string>();
  for (const d of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) m.set(d[1], d[2].trim().replace(/\s+/g, " "));
  return m;
}
const light = block(".rd,\nbody.rd-on");
const dark = block(".rd.dark,");
for (const [k, v] of block(".rd .rd-dark {")) dark.set(k, v);

// ---- values -------------------------------------------------------------------------------------------
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");
function rgba(r: number, g: number, b: number, a = 1) {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a * 255) : ""}`;
}
function parseColor(v: string, vars: Map<string, string>): string {
  v = v.trim();
  const ref = v.match(/^var\(--([\w-]+)\)$/);
  if (ref) return parseColor(vars.get(ref[1]) ?? light.get(ref[1])!, vars);
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const m = v.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const [r, g, b, a] = m[1].split(",").map((x) => parseFloat(x));
    return rgba(r, g, b, a ?? 1);
  }
  // color-mix(in srgb, var(--raise) 86%, transparent): the colour at that opacity
  const cm = v.match(/^color-mix\(in srgb, (.+) (\d+)%, transparent\)$/);
  if (cm) {
    const base = parseColor(cm[1], vars);
    return base.slice(0, 7) + hex2((parseInt(cm[2]) / 100) * 255);
  }
  throw new Error(`colour? ${v}`);
}
/** Top-level comma split (not inside parentheses). */
function layers(v: string) {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of v) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseShadow(v: string, vars: Map<string, string>): string[] {
  const res: string[] = [];
  for (const l of layers(v)) {
    const ref = l.match(/^var\(--([\w-]+)\)$/);
    if (ref) {
      res.push(...parseShadow(vars.get(ref[1]) ?? light.get(ref[1])!, vars));
      continue;
    }
    const col = l.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}/i)![0];
    const [x, y, blur = 0, spread = 0] = l.replace(col, "").trim().split(/\s+/).map((n) => parseFloat(n));
    res.push(`{drop-shadow: {color: ${parseColor(col, vars)}, offset: point(${x}px, ${y}px), blur-radius: ${blur}px, spread: ${spread}px}}`);
  }
  return res;
}
const isShadow = (v: string) => /\dpx.*(rgba|#)|var\(--ring\)/.test(v) && !/^#/.test(v);

// ---- groups ------------------------------------------------------------------------------------------
type Entry = [name: string, value: string];
const colors: Entry[] = [];
const darkColors: Entry[] = [];
const shadows: Entry[] = [];
const darkShadows: Entry[] = [];
const fontSize: Entry[] = [];
const fontFamily: Entry[] = [];
const space: Entry[] = [];
const role: Entry[] = [];
const height: Entry[] = [];
const radius: Entry[] = [];
const layout: Entry[] = [];
const duration: Entry[] = [];
const easing: Entry[] = [];

/** A role's value: `var(--s2)` is the step it points to. */
const step = (v: string): string => {
  const ref = v.match(/^var\(--([\w-]+)\)$/);
  return ref ? step(light.get(ref[1])!) : v;
};
const FAMILY: Record<string, string> = { "f-ui": "Inter", "f-head": "Geist", "f-mono": "Geist Mono" };
for (const [k, v] of light) {
  if (k.startsWith("f-")) fontFamily.push([k.slice(2), `"${FAMILY[k]}"`]);
  else if (k.startsWith("t-")) fontSize.push([k.slice(2), String(parseFloat(v))]);
  else if (/^(s\d+|page-\w)$/.test(k)) space.push([k, v]);
  else if (/^(gap|pad)(-|$)/.test(k)) role.push([k, step(v)]);
  else if (/^h(-|$)/.test(k)) height.push([k, v]);
  else if (k.startsWith("r-")) radius.push([k.slice(2), k === "r-full" ? "999px" : v]);
  else if (/^d\d$/.test(k)) duration.push([k, String(parseFloat(v))]);
  else if (k.startsWith("ease")) easing.push([k, `"${v}"`]);
  else if (k.startsWith("press")) continue; // press scale (0.96 / 0.99): behaviour, no Elyx token type
  else if (k === "st-dim") continue; // a read row's status opacity (0.55): no Elyx token type
  else if (/^(col-|row-pad|list-min|inset-win)/.test(k)) layout.push([k, v]);
  else if (isShadow(v)) {
    shadows.push([k, `[${parseShadow(v, light).join(", ")}]`]);
    if (dark.has(k)) darkShadows.push([k, `[${parseShadow(dark.get(k)!, dark).join(", ")}]`]);
  } else if (v === "var(--ink)") {
    colors.push([k, "ink"]);
    if (dark.has(k)) darkColors.push([k, "ink"]);
  } else {
    colors.push([k, parseColor(v, light)]);
    if (dark.has(k)) darkColors.push([k, parseColor(dark.get(k)!, dark)]);
  }
}
for (const k of dark.keys()) if (!light.has(k)) throw new Error(`--${k} only in dark`);

// Bereich colours (areas.ts): the swatch, and the 7% (light) / 6% (dark) tint of the ground.
const mix = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a);
  const y = p(b);
  return "#" + x.map((v, i) => hex2(v * t + y[i] * (1 - t))).join("");
};
const area: Entry[] = PALETTE.map((c, i) => [`area-${i + 1}`, c]);
const areaGround: Entry[] = PALETTE.map((c, i) => [`area-${i + 1}`, mix(c, GLOBAL_GROUND, 0.07)]);
const areaGroundDark: Entry[] = PALETTE.map((c, i) => [`area-${i + 1}`, mix(c, DARK_GROUND, 0.06)]);
areaGround.unshift(["global", GLOBAL_GROUND]);
areaGroundDark.unshift(["global", DARK_GROUND]);

// ---- files -------------------------------------------------------------------------------------------
const HEAD = "// Generated by scripts/elyx-tokens.ts from web/src/ui/tokens.css (and areas.ts). Do not edit: change tokens.css\n// and run `node scripts/elyx-tokens.ts`.\n";
const group = (name: string, e: Entry[], src?: string) =>
  `export ${name} = tokens${src ? ` : ${src}` : ""} {\n${e.map(([k, v]) => `  ${k}: ${v}`).join(",\n")}\n}\n`;

const files: Record<string, string> = {
  "design/tokens/colors.elyx":
    `import "design/tokens/colors.dark.elyx" as dark\n\n${HEAD}// Neutrals, meaning colours and the warm tint (DESIGN.md §4). Light values; dark ones in colors.dark.elyx.\nfile {}\n\n` +
    `@variants(dark.darkColors)\n${group("colors", colors)}\n` +
    `// Bereich swatches (identity, never state): config colour or this palette, in config order.\n${group("area", area)}\n` +
    `// The ground of a Bereich's pages: its swatch at 7% over the light ground (6% over the dark one).\n@variants(dark.darkAreaGround)\n${group("areaGround", areaGround)}`,
  "design/tokens/colors.dark.elyx":
    `import "design/tokens/colors.elyx" as base\n\n${HEAD}@context(appearance="dark")\nfile {}\n\n` +
    `${group("darkColors", darkColors, "base.colors")}\n${group("darkAreaGround", areaGroundDark, "base.areaGround")}`,
  "design/tokens/shadows.elyx":
    `import "design/tokens/shadows.dark.elyx" as dark\n\n${HEAD}// Depth (DESIGN.md §6): cards --card-shadow, floating surfaces --float-shadow, layers --pshadow / --lift-shadow.\nfile {}\n\n` +
    `@variants(dark.darkShadows)\n${group("shadows", shadows)}`,
  "design/tokens/shadows.dark.elyx":
    `import "design/tokens/shadows.elyx" as base\n\n${HEAD}// In dark mode depth is the ring; shadows barely show.\n@context(appearance="dark")\nfile {}\n\n${group("darkShadows", darkShadows, "base.shadows")}`,
  "design/tokens/typography.elyx":
    `use "design/fonts/geist-latin-wght-normal.woff2"\nuse "design/fonts/geist-mono-latin-wght-normal.woff2"\n\n${HEAD}` +
    `// Inter (UI, built into Elyx), Geist (headings 600, -2%), Geist Mono (every time, count, date; tabular).\n// Weights 400 / 500 / 600 only: font-style "Regular", "Medium", "SemiBold".\nfile {}\n\n` +
    `${group("fontSize", fontSize)}\n${group("fontFamily", fontFamily)}\n${group("letterSpacing", [["head", "-2%"]])}`,
  "design/tokens/spacing.elyx":
    `${HEAD}// 0 / 2 / 4 / 6 / 8 / 12 / 16 / 24 / 32 and nothing else (2 and 6 inside a component, page-m and page-l for a page's\n// own edges); the same steps by role, taken first (DESIGN.md "Spacing"); control heights; the fixed list columns (DESIGN.md "One right edge").\nfile {}\n\n` +
    `${group("space", space)}\n${group("spaceRole", role)}\n${group("height", height)}\n${group("layout", layout)}`,
  "design/tokens/radius.elyx": `${HEAD}// outer = inner + gap: 6 tile, 8 control, 12 card, 16 stage, 20 window, full for pills.\nfile {}\n\n${group("radius", radius)}`,
  "design/tokens/motion.elyx": `${HEAD}// For reference in prototypes: 150ms small state, 300ms panels; one easing.\nfile {}\n\n${group("duration", duration)}\n${group("easing", easing)}`,
};

let stale = 0;
for (const [rel, text] of Object.entries(files)) {
  const p = join(root, rel);
  if (check) {
    if (!existsSync(p) || readFileSync(p, "utf8") !== text) (stale++, console.error(`stale: ${rel}`));
    continue;
  }
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}
const FONTS: [string, string][] = [
  ["@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "geist-latin-wght-normal.woff2"],
  ["@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2", "geist-mono-latin-wght-normal.woff2"],
];
for (const [from, to] of FONTS) {
  const p = join(root, "design/fonts", to);
  if (check) {
    if (!existsSync(p)) (stale++, console.error(`missing: design/fonts/${to}`));
    continue;
  }
  mkdirSync(dirname(p), { recursive: true });
  copyFileSync(join(root, "node_modules", from), p);
}
if (check && stale) process.exit(1);
console.log(check ? "elyx tokens up to date" : `wrote ${Object.keys(files).length} token files`);
