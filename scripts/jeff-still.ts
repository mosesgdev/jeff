// Renders the still of Jeff for small places (JeffStatic in web/src/ui/ui.tsx): the real 3D figure
// (web/src/ui/jeffAvatar.ts, white hat) in its resting pose, light and dark, 128px with a transparent outside.
// Never a hand-drawn mark (DESIGN.md "Jeff avatar"). Headless Chrome, no window on screen.
// Run after changing jeffAvatar.ts: node scripts/jeff-still.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { writeFileSync } from "node:fs";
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
  for (const [name, fg, bg] of [["light", "#111", "#fff"], ["dark", "#f2f2f2", "#141414"]]) {
    const url = await page.evaluate(
      async ([src, fg, bg]) => {
        const { JAV } = await import(src);
        const c = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
        // the resting pose of a new figure (jeffAvatar.ts make())
        const S = { yaw: 0.2, pitch: 0, roll: 0, sq: 0, open: 1, gx: 0, gy: 0, hx: -0.2, hz: 0, hy: 0, ht: 0 };
        (JAV as any)._draw(c, S, fg, bg, 0, false, 128);
        return c.toDataURL("image/png");
      },
      [src, fg, bg],
    );
    writeFileSync(join(root, `web/src/ui/jeff-still-${name}.png`), Buffer.from(url.split(",")[1], "base64"));
  }
  console.log("web/src/ui/jeff-still-light.png, web/src/ui/jeff-still-dark.png");
} finally {
  await browser.close();
  await vite.close();
}
