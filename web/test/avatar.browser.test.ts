// The Jeff figure is his face and nothing else (DESIGN.md "Jeff avatar": a black head with two white eyes, as
// on the iPhone, nothing on his head): for random poses and sizes the pixels form one round head, centred and
// filling about 82% of the box, with the eyes' white inside it. Headless Chrome, never a window on screen.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import { chromium, type Browser } from "playwright-core";

let vite: ViteDevServer;
let browser: Browser;
let url = "";

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/avatar", cacheDir: import.meta.dirname + "/../../node_modules/.vite-avatar-test", logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  await vite?.close();
});

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

test("only the face: one round, centred head with white eyes, for 60 poses", async () => {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForFunction(() => typeof (window as any).probe === "function");
  const r = rng(7);
  const span = (a: number) => (r() * 2 - 1) * a;
  for (let i = 0; i < 60; i++) {
    const size = [16, 28, 44, 56, 72, 96, 140, 330][i % 8];
    const S = { yaw: span(0.9), pitch: span(0.3), roll: span(0.1), sq: 0, open: 0.3 + r() * 0.7, gx: span(0.6), gy: span(0.8) };
    const p = await page.evaluate(([size, S, work]) => (window as any).probe(size, S, work), [size, S, i % 3 === 0] as const);
    const w = p.x1 - p.x0 + 1, h = p.y1 - p.y0 + 1;
    const what = `pose ${i} (${size}px): box ${p.x0},${p.y0}–${p.x1},${p.y1} of ${p.n}`;
    // nothing above the head (where a hat would be): the top stays under 14% of the box, the head fills ~82%
    assert.ok(p.y0 > p.n * 0.05, what);
    assert.ok(w / p.n > 0.7 && w / p.n < 0.9 && h / p.n > 0.7 && h / p.n < 0.95, what);
    assert.ok(Math.abs(w - h) / p.n < 0.12, `round: ${what}`);
    assert.ok(Math.abs((p.x0 + p.x1) / 2 - p.n / 2) < p.n * 0.06 && Math.abs((p.y0 + p.y1) / 2 - p.n / 2) < p.n * 0.08, `centred: ${what}`);
    assert.ok(p.white > 0 && p.white < p.dark, `eyes: ${what}`);
  }
  await page.close();
});
