// The Spotlight panel in a real browser (headless Chrome, never a window on screen): the Escape ladder, Tab → "Jeff
// fragen", the selection, and pictures of its three views in light and dark (SPOT_SHOTS=<dir> keeps them).
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";

let vite: ViteDevServer;
let browser: Browser;
let page: Page;
let url = "";

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/spotlight", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  await vite?.close();
});

async function fresh(q = "") {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 760, height: 640 }, deviceScaleFactor: 2 });
  await page.goto(url + q);
  await page.locator(".sp-in").waitFor();
  await page.bringToFront();
  await page.locator(".sp-in").focus();
}
const log = () => page.evaluate(() => (window as unknown as { __log: unknown[] }).__log);
const state = () => page.evaluate(() => (window as unknown as { __state: { q: string; mode: string; sel: number } }).__state);

test("empty: Braucht dich (with the quick answer on the selected row) and Zuletzt", async () => {
  await fresh();
  const heads = await page.locator(".sp-h").allTextContents();
  assert.deepEqual(heads, ["Braucht dich", "Zuletzt"]);
  assert.equal(await page.locator(".sp-need").count(), 2);
  assert.ok((await page.locator(".sp-row").count()) <= 10);
  // The selected first row offers Erlauben/Ablehnen; no "Jeff fragen" without text.
  assert.deepEqual(await page.locator(".sp-row.on .sp-acts button").allTextContents(), ["Erlauben", "Ablehnen"]);
  assert.equal(await page.locator(".sp-hint").count(), 0);
});

test("typing shows matches; arrows move, Enter opens the selected one", async () => {
  await fresh();
  await page.keyboard.type("steuer");
  assert.deepEqual(await page.locator(".sp-h").allTextContents(), ["Sessions", "Bereiche", "Eingang"]);
  assert.match((await page.locator(".sp-hint").textContent()) ?? "", /Jeff fragen/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal((await state()).sel, 2);
  const title = await page.locator(".sp-row.on .sp-title").textContent();
  assert.equal(title, "Steuern");
  await page.keyboard.press("Enter");
  assert.deepEqual(await log(), [{ open: "bereich:steuern" }]);
});

test("Tab asks Jeff with the typed text and shows the answer view", async () => {
  await fresh();
  await page.keyboard.type("Wann ist die nächste Eigentümerversammlung?");
  await page.keyboard.press("Tab");
  assert.deepEqual(await log(), [{ ask: "Wann ist die nächste Eigentümerversammlung?" }]);
  await page.locator(".sp-ans").waitFor();
  assert.equal(await page.locator(".sp-in").inputValue(), "");
  assert.equal(await page.locator(".sp-in").evaluate((el) => el === document.activeElement), true);
  // A follow-up goes into the same session.
  await page.keyboard.type("Und wo?");
  await page.keyboard.press("Enter");
  assert.deepEqual((await log())[1], { follow: "Und wo?", session: "s7" });
});

test("Esc ladder: clear, back to the list, close", async () => {
  await fresh("?answer=1");
  await page.keyboard.type("Nachfrage");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".sp-in").inputValue(), "");
  assert.equal(await page.locator(".sp-ans").count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".sp-ans").count(), 0);
  assert.equal(await page.locator(".sp-h").first().textContent(), "Braucht dich");
  assert.deepEqual(await log(), []);
  await page.keyboard.press("Escape");
  assert.deepEqual(await log(), [{ close: true }]);
});

test("⌘J hands the session to the main window", async () => {
  await fresh("?answer=1");
  await page.keyboard.press("Meta+j");
  assert.deepEqual(await log(), [{ open: "session:s7" }]);
});

test("pictures: empty, matches, answer in light and dark", async (t) => {
  const dir = process.env.SPOT_SHOTS;
  if (!dir) return t.skip("SPOT_SHOTS not set");
  mkdirSync(dir, { recursive: true });
  for (const dark of [false, true])
    for (const [name, q] of [["leer", ""], ["treffer", "q=steuer"], ["antwort", "answer=1"]] as const) {
      await fresh("?" + [q, dark ? "dark=1" : ""].filter(Boolean).join("&"));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${dir}/spotlight-${name}-${dark ? "dark" : "light"}.png`, fullPage: true });
    }
});
