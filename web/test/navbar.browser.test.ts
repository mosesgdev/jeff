// The navbar from 900 to 1100px (Alex, 23 Dec: at 955px "Seitenspalte" and "Fokusmodus" lay outside the window):
// nothing runs past the window, every button stays reachable, the side column switch always in sight; the modules
// fold into one menu. From 1101px unchanged (five module buttons). Headless Chrome, made-up data.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/bereich", cacheDir: import.meta.dirname + "/../../node_modules/.vite-bereich-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  await vite?.close();
});
async function open(width: number, q = "v=koordinator"): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(url + "?" + q);
  await page.waitForSelector(".tb");
  await page.waitForTimeout(500);
  return page;
}
const inside = (page: Page, width: number) =>
  page.evaluate((w) => [...document.querySelectorAll(".tb button, .tb .tb-me")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.left < 0 || b.right > w); }).map((e) => e.getAttribute("aria-label") ?? e.textContent), width);

for (const w of [900, 955, 1000, 1100])
  test(`${w}px: the navbar fits, every button in the window, the side switch in sight`, async () => {
    const page = await open(w);
    const [sw, cw] = await page.$eval(".tb", (e) => [e.scrollWidth, e.clientWidth]);
    assert.ok(sw <= cw, `no overflow: ${sw} > ${cw}`);
    assert.deepEqual(await inside(page, w), []);
    assert.ok(await page.getByRole("button", { name: "Seitenspalte" }).isVisible());
    assert.equal(await page.locator(".tb-r > .tb-ib[aria-label='Buzz']").count(), 0, "modules in one menu");
    // the menu: all five, a click goes there
    await page.getByRole("button", { name: "Module" }).click();
    const items = page.locator(".tb-modmenu [role=menuitem], .tb-modmenu button");
    assert.deepEqual((await items.allTextContents()).map((t) => t.trim()), ["Buzz", "Mail", "WhatsApp", "Kalender", "Browser"]);
    const box = (await page.locator(".tb-modmenu").boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= w, "the menu stays in the window");
    await items.nth(1).click();
    assert.deepEqual(await page.evaluate(() => (window as unknown as { went: string[] }).went), ["mail"]);
    await page.close();
  });

for (const w of [1101, 1440])
  test(`${w}px: as before, five module buttons beside each other`, async () => {
    const page = await open(w);
    assert.equal(await page.locator(".tb-r > .tb-ib").count(), 6); // five modules and the side column (the fixture has no focus mode)
    assert.equal(await page.getByRole("button", { name: "Module" }).count(), 0);
    assert.deepEqual(await inside(page, w), []);
    await page.close();
  });

// Alex, 23 Dec: the tab "Kontext" stood empty for two seconds on the first open.
test("Kontext while the project's page loads: a calm line, then the cards", async () => {
  const page = await open(1440, "v=koordinator&slowpage=1");
  await page.getByRole("tab", { name: "Kontext" }).click();
  const load = page.locator(".rd-cs-ctx .rd-side-load");
  assert.equal((await load.textContent())?.trim(), "Kontext wird geladen …");
  assert.equal(await load.getAttribute("role"), "status");
  await page.waitForSelector(".rd-cs-ctx .rd-pctx", { timeout: 4000 });
  assert.equal(await load.count(), 0);
  await page.close();
});
