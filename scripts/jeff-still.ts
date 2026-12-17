// Renders the still of Jeff for small places (JeffStatic in web/src/ui/ui.tsx): the real 3D figure
// (web/src/ui/jeffAvatar.ts, white hat) in its resting pose, light and dark, 128px with a transparent outside.
// The same pose for the iPhone's JeffFace (asset JeffStill, 64pt at @2x/@3x, light and dark appearance).
// Never a hand-drawn mark (DESIGN.md "Jeff avatar"). Headless Chrome, no window on screen.
// Run after changing jeffAvatar.ts: node scripts/jeff-still.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright-core";

const root = join(import.meta.dirname, "..");
const vite = await createServer({ configFile: false, root: join(root, "web/test/avatar"), logLevel: "error", server: { host: "127.0.0.1", port: 0, fs: { allow: [root] } } });
await vite.listen();
const port = (vite.httpServer!.address() as { port: number }).port;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const src = "/@fs" + join(root, "web/src/ui/jeffAvatar.ts");
  const still = (fg: string, bg: string, w: number) =>
    page.evaluate(
      async ([src, fg, bg, w]) => {
        const { JAV } = await import(src as string);
        const c = Object.assign(document.createElement("canvas"), { width: w, height: w });
        // the resting pose of a new figure (jeffAvatar.ts make())
        const S = { yaw: 0.2, pitch: 0, roll: 0, sq: 0, open: 1, gx: 0, gy: 0, hx: -0.2, hz: 0, hy: 0, ht: 0 };
        (JAV as any)._draw(c, S, fg, bg, 0, false, w);
        return c.toDataURL("image/png");
      },
      [src, fg, bg, w] as const,
    );
  const png = (url: string) => Buffer.from(url.split(",")[1], "base64");
  const ios = join(root, "ios/Jeff/Resources/Assets.xcassets/JeffStill.imageset");
  mkdirSync(ios, { recursive: true });
  for (const [name, fg, bg] of [["light", "#111", "#fff"], ["dark", "#f2f2f2", "#141414"]]) {
    writeFileSync(join(root, `web/src/ui/jeff-still-${name}.png`), png(await still(fg, bg, 128)));
    for (const k of [2, 3]) writeFileSync(join(ios, `jeff-still-${name}@${k}x.png`), png(await still(fg, bg, 64 * k)));
  }
  console.log("web/src/ui/jeff-still-{light,dark}.png, ios/Jeff/Resources/Assets.xcassets/JeffStill.imageset");
} finally {
  await browser.close();
  await vite.close();
}
