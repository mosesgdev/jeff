// Renders Jeff for the Apple Watch (watchOS has no web view): the real 3D figure (web/src/ui/jeffAvatar.ts), its
// own motion (the same brain and spring physics, stepped at 1/120 s), sampled as PNG frames, plus the
// complication's two stills. Never a hand-drawn figure (DESIGN.md "Jeff avatar").
//
//   ios/JeffWatch/Frames/frames.json         sets: size, fps, loop, file count, the file per tick
//   ios/JeffWatch/Frames/<set>/NNN.png       idle-s, need-s (list head, 32pt), idle-l, work-l, done-l (Jeff fragen)
//   ios/JeffWatchWidget/Assets.xcassets/Face{Idle,Need}.imageset   the complication
//
// The orange hat (#f0a63a, T.stNeed dark) exists only in these watch assets: the figure's source is patched in
// memory for this run, jeffAvatar.ts and every other avatar stay as they are. Identical frames (Jeff at rest) are
// stored once. Random blinks and looks are seeded, so a rerun writes the same files.
// Run after changing jeffAvatar.ts: node scripts/jeff-watch-frames.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const root = join(import.meta.dirname, "..");
const HAT = "#f0a63a";
const FG = "#f2f2f2";
const BG = "#141414";
const FPS = 15;

// The figure as plain JS (as ios/scripts/sync-avatar.sh does), with two in-memory hooks: the hat's colour, and
// access to the motion (inst, setMode, brain, phys, settle) so the frames follow the figure's own rules.
let src = readFileSync(join(root, "web/src/ui/jeffAvatar.ts"), "utf8");
const patch = (from: string, to: string) => {
  if (!src.includes(from)) throw new Error(`jeffAvatar.ts changed, hook not found: ${from}`);
  src = src.replace(from, to);
};
patch("// @ts-nocheck\n", "");
patch("export const JAV=", "window.JAV=");
patch("put(I_HAT,I_HULL,WH?B:F)", "put(I_HAT,I_HULL,globalThis.__JEFF_HAT?rgb(globalThis.__JEFF_HAT):WH?B:F)");
patch("return {req,scan,_draw:draw};", "return {req,scan,_draw:draw,_sim:{inst,setMode,brain,phys,settle}};");

type Set = { name: string; mode: "idle" | "need" | "work" | "done"; px: number; loop: boolean };
const SETS: Set[] = [
  { name: "idle-s", mode: "idle", px: 64, loop: true },
  { name: "need-s", mode: "need", px: 64, loop: true },
  { name: "idle-l", mode: "idle", px: 168, loop: true },
  { name: "work-l", mode: "work", px: 168, loop: true },
  { name: "done-l", mode: "done", px: 168, loop: false },
];

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.addScriptTag({ content: src });

  /** One set's frames as data URLs, one per tick at FPS. */
  const render = (s: Set) =>
    page.evaluate(
      ([s, FPS, HAT, FG, BG]) => {
        // seeded randomness: the same blinks and looks every run
        let seed = 7;
        Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
        const JAV = (window as any).JAV;
        const { inst, setMode, brain, phys, settle } = JAV._sim;
        (globalThis as any).__JEFF_HAT = s.mode === "need" ? HAT : null;
        const o = inst(s.name);
        setMode(o, s.mode);
        const c = Object.assign(document.createElement("canvas"), { width: s.px, height: s.px });
        const eps = 0.25 / (s.px * 0.39);
        const d = 1 / FPS;
        // one tick of the page's loop (jeffAvatar.ts loop())
        const tick = () => {
          o.t += d;
          brain(o);
          o.acc += d;
          while (o.acc > 1 / 120) {
            phys(o);
            o.acc -= 1 / 120;
          }
          if (!settle(o, eps)) o.wt += d;
        };
        const shot = () => {
          JAV._draw(c, o.S, FG, BG, o.wt, o.mode === "work", s.px);
          return c.toDataURL("image/png");
        };
        const out: string[] = [];
        if (s.mode === "need") {
          // settle into the nod, then one nod period (NOD = 4 s), starting on the beat
          for (let i = 0; i < 8 * FPS; i++) tick();
          while (o.t % 4 > d) tick();
          for (let i = 0; i < 4 * FPS; i++) (tick(), out.push(shot()));
        } else if (s.mode === "work") {
          // one turn of the head (sin(t * 2.2)); the rest of the motion repeats closely enough
          for (let i = 0; i < 3 * FPS; i++) tick();
          const n = Math.round(((2 * Math.PI) / 2.2) * FPS);
          for (let i = 0; i < n; i++) (tick(), out.push(shot()));
        } else if (s.mode === "done") {
          // from rest: the hat flies and lands, then he rests again (the app goes on with idle)
          for (let i = 0; i < Math.round(3.4 * FPS); i++) (tick(), out.push(shot()));
        } else {
          // idle: four looks (right, left, down, back to the middle), ending in the resting pose it started in
          out.push(shot());
          while (o.step < 4 || o.t < o.nextAct - d) {
            tick();
            out.push(shot());
            if (out.length > 60 * FPS) throw new Error("idle did not come round");
          }
        }
        return out;
      },
      [s, FPS, HAT, FG, BG] as const,
    );

  const still = (need: boolean, px: number) =>
    page.evaluate(
      ([need, px, HAT, FG, BG]) => {
        (globalThis as any).__JEFF_HAT = need ? HAT : null;
        const c = Object.assign(document.createElement("canvas"), { width: px, height: px });
        // the resting pose; "braucht dich": the mockup's pose, hat lifted (ht) and tipped (hx)
        const S = { yaw: 0.2, pitch: 0, roll: 0, sq: 0, open: 1, gx: 0, gy: 0, hx: -0.2, hz: 0, hy: 0, ht: 0 };
        if (need) Object.assign(S, { yaw: 0.4, roll: 0.1, gx: 0.3, gy: 0.5, ht: 0.12, hx: -0.42 });
        (window as any).JAV._draw(c, S, FG, BG, 0, false, px);
        return c.toDataURL("image/png");
      },
      [need, px, HAT, FG, BG] as const,
    );

  const png = (url: string) => Buffer.from(url.split(",")[1], "base64");
  const dir = join(root, "ios/JeffWatch/Frames");
  rmSync(dir, { recursive: true, force: true });
  const manifest: Record<string, { size: number; fps: number; loop: boolean; files: number; seq: number[] }> = {};
  let bytes = 0;
  for (const s of SETS) {
    const frames = await render(s);
    const seen = new Map<string, number>();
    const seq: number[] = [];
    mkdirSync(join(dir, s.name), { recursive: true });
    for (const f of frames) {
      const b = png(f);
      const h = createHash("sha1").update(b).digest("hex");
      let i = seen.get(h);
      if (i === undefined) {
        i = seen.size;
        seen.set(h, i);
        writeFileSync(join(dir, s.name, String(i).padStart(3, "0") + ".png"), b);
        bytes += b.length;
      }
      seq.push(i);
    }
    manifest[s.name] = { size: s.px, fps: FPS, loop: s.loop, files: seen.size, seq };
    console.log(`${s.name}: ${frames.length} ticks, ${seen.size} files`);
  }
  writeFileSync(join(dir, "frames.json"), JSON.stringify({ sets: manifest }) + "\n");

  const assets = join(root, "ios/JeffWatchWidget/Assets.xcassets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "Contents.json"), JSON.stringify({ info: { author: "xcode", version: 1 } }, null, 2) + "\n");
  for (const [name, need] of [["FaceIdle", false], ["FaceNeed", true]] as const) {
    const set = join(assets, `${name}.imageset`);
    mkdirSync(set, { recursive: true });
    const b = png(await still(need, 120));
    writeFileSync(join(set, `${name}.png`), b);
    bytes += b.length;
    writeFileSync(join(set, "Contents.json"), JSON.stringify({ images: [{ filename: `${name}.png`, idiom: "universal", scale: "2x" }], info: { author: "xcode", version: 1 } }, null, 2) + "\n");
  }
  console.log(`ios/JeffWatch/Frames, ios/JeffWatchWidget/Assets.xcassets: ${(bytes / 1024).toFixed(0)} KB`);
} finally {
  await browser.close();
}
