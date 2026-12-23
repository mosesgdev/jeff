// Erledigt beside the session tree takes the line away at once (headless Chrome, never a window on screen; DESIGN.md
// "Hierarchie", Alex 20 Dec): the row leaves the active list and "N erledigt" counts it, the session stays open; only
// a session opened while already erledigt keeps its line; Wieder öffnen brings it back. The same for an Unter-Session
// (it folds into "+N"). Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise). TREE_SHOTS=<dir> saves screenshots.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
const shots = process.env.TREE_SHOTS;

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/tree", cacheDir: import.meta.dirname + "/../../node_modules/.vite-tree-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type Snap = { rows: string[]; done: number; fold: string | null };
const snap = (page: Page): Promise<Snap> =>
  page.evaluate(() => ({
    rows: [...document.querySelectorAll<HTMLElement>(".st .st-row")].map((r) => r.dataset.id!),
    done: Number(document.querySelector(".st-done")?.textContent?.match(/\d+/)?.[0] ?? 0),
    fold: document.querySelector(".st-fold")?.textContent ?? null,
  }));
const call = async (page: Page, fn: string, id: string, label?: string) => {
  await page.evaluate(({ fn, id }) => (window as unknown as Record<string, (x: string) => void>)[fn](id), { fn, id });
  await page.waitForTimeout(80);
  if (shots && label) await page.screenshot({ path: `${shots}/${label}.png` });
  return snap(page);
};

async function setup() {
  const page = await browser.newPage({ viewport: { width: 800, height: 420 } });
  await page.goto(url);
  await page.waitForFunction(() => "open" in window);
  return page;
}

test("Erledigt on the open session: the line goes at once, the count rises; Wieder öffnen brings it back", async () => {
  const page = await setup();
  const s0 = await call(page, "open", "s3", "1-offen");
  assert.ok(s0.rows.includes("s3"));
  const s1 = await call(page, "done", "s3", "2-erledigt");
  assert.ok(!s1.rows.includes("s3"), "the erledigte open session leaves the list at once");
  assert.equal(s1.done, s0.done + 1, "N erledigt counts it at once");
  const s2 = await call(page, "reopen", "s3", "3-wieder-offen");
  assert.ok(s2.rows.includes("s3"), "Wieder öffnen brings the line back");
  assert.equal(s2.done, s0.done);
  await page.close();
});

test("a session opened while already erledigt keeps its line; once reopened and erledigt again it goes", async () => {
  const page = await setup();
  const s0 = await call(page, "open", "s4", "4-erledigte-geoeffnet");
  assert.ok(s0.rows.includes("s4"), "opened from N erledigt: shows where Alex is");
  await call(page, "reopen", "s4");
  const s1 = await call(page, "done", "s4");
  assert.ok(!s1.rows.includes("s4"));
  await page.close();
});

test("an Unter-Session marked erledigt folds into +N at once", async () => {
  const page = await setup();
  const s0 = await call(page, "open", "k1", "5-unter-offen");
  assert.ok(s0.rows.includes("k1"));
  assert.equal(s0.fold, "+1");
  const s1 = await call(page, "done", "k1", "6-unter-erledigt");
  assert.ok(!s1.rows.includes("k1"));
  assert.equal(s1.fold, "+2");
  await page.close();
});
