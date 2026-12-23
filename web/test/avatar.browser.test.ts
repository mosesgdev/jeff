// The Jeff figure looks the same after the Dec 2026 rewrite (mesh laid out once, nothing allocated per frame):
// for random poses, sizes and both colour schemes the new code paints the same pixels as the old one
// (web/test/avatar/jeffAvatar.old.ts). Headless Chrome, never a window on screen.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import { chromium, type Browser } from "playwright-core";
import { endBrowser } from "./end.ts";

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
  await endBrowser(browser);
  await vite?.close();
});

// A small fixed-seed generator, so a failure can be reproduced.
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

test("same pixels as the old figure for 120 poses", async () => {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForFunction(() => typeof (window as any).cmp === "function");
  const r = rng(7);
  const span = (a: number) => (r() * 2 - 1) * a;
  let worst = { diff: 0, max: 0, of: 1, i: -1 };
  for (let i = 0; i < 120; i++) {
    const size = [28, 44, 56, 72, 96, 140, 330][i % 7];
    const dark = i % 2 === 1;
    const S = { yaw: span(0.9), pitch: span(0.3), roll: span(0.1), sq: span(0.15), open: r(), gx: span(0.6), gy: span(0.8), hx: -0.2 + span(0.35), hz: span(0.3), hy: span(0.8), ht: r() * 0.1 };
    const res = await page.evaluate(([size, S, dark, t, work]) => (window as any).cmp(size, S, dark ? "#f2f2f2" : "#111", dark ? "#141414" : "#fff", t, work), [size, S, dark, r() * 100, i % 3 === 0] as const);
    if (res.diff > worst.diff) worst = { ...res, i };
  }
  // Same triangles in the same order: identical, up to the odd anti-aliased edge pixel.
  assert.ok(worst.diff / worst.of < 0.0005 && worst.max <= 2, `pose ${worst.i}: ${worst.diff} of ${worst.of / 4} pixels differ, by up to ${worst.max}`);
  await page.close();
});
