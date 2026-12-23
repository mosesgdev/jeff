// The slash menu over the composer (headless Chrome, never a window on screen): `/` at the start opens it,
// typing filters, arrows move, Enter or Tab takes a command, Esc closes, at most about eight rows show.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let page: Page;
let url = "";

before(async () => {
  // Its own dependency cache: beside the quote test, a shared one re-optimises mid-run and reloads the page.
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/slash", cacheDir: import.meta.dirname + "/../../node_modules/.vite-slash-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const menu = () => page.locator(".rd-slash");
const rows = () => page.locator(".rd-slash-i");
const selected = () => page.locator(".rd-slash-i.on .rd-slash-n");
const field = () => page.locator("textarea");

async function fresh(query = "") {
  await page?.close();
  page = await browser.newPage();
  await page.goto(url + query);
  await field().waitFor();
  await field().click();
}

test("/ opens the menu, typing filters it", async () => {
  await fresh();
  await page.keyboard.type("/");
  await menu().waitFor();
  assert.ok((await rows().count()) > 8);
  await page.keyboard.type("us");
  assert.deepEqual(await rows().locator(".rd-slash-n").allTextContents(), ["/usage", "/status"]);
});

test("arrows move, Enter takes the command into the field and closes the menu", async () => {
  await fresh();
  await page.keyboard.type("/");
  await menu().waitFor();
  assert.equal(await selected().textContent(), "/compress");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await selected().textContent(), "/usage");
  await page.keyboard.press("ArrowUp");
  assert.equal(await selected().textContent(), "/goal");
  await page.keyboard.press("Enter");
  assert.equal(await field().inputValue(), "/goal ");
  assert.equal(await menu().count(), 0);
  assert.equal(await page.locator("#sent li").count(), 0, "Enter on the menu does not send");
  await page.keyboard.type("ship it");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.locator("#sent li").allTextContents(), ["/goal ship it"]);
});

test("Tab takes the command too; ArrowUp from the top wraps to the end", async () => {
  await fresh();
  await page.keyboard.type("/mo");
  await page.keyboard.press("Tab");
  assert.equal(await field().inputValue(), "/model ");
  await field().fill("");
  await page.keyboard.type("/");
  await page.keyboard.press("ArrowUp");
  assert.equal(await selected().textContent(), "/skill-19");
});

test("Esc closes the menu and keeps the text; Enter then sends it", async () => {
  await fresh();
  await page.keyboard.type("/usage");
  await menu().waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await menu().count(), 0);
  assert.equal(await field().inputValue(), "/usage");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.locator("#sent li").allTextContents(), ["/usage"]);
});

test("no match, a space or text before the slash: no menu", async () => {
  await fresh();
  await page.keyboard.type("/zzz");
  assert.equal(await menu().count(), 0);
  await field().fill("");
  await page.keyboard.type("bitte /us");
  assert.equal(await menu().count(), 0);
});

test("about eight rows show, the rest scrolls; long descriptions end in an ellipsis", async () => {
  await fresh();
  await page.keyboard.type("/");
  await menu().waitFor();
  const list = page.locator(".rd-slash-l");
  const h = await list.evaluate((el) => el.clientHeight);
  assert.ok(h <= 8 * 36 + 1 && h >= 7 * 36, `list height ${h}`);
  assert.ok(await list.evaluate((el) => el.scrollHeight > el.clientHeight));
  const d = page.locator(".rd-slash-d").nth(6);
  assert.equal(await d.evaluate((el) => getComputedStyle(el).textOverflow), "ellipsis");
  assert.ok(await d.evaluate((el) => el.scrollWidth > el.clientWidth));
  // the selection scrolls into view
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown");
  const sel = page.locator(".rd-slash-i.on");
  const inView = await sel.evaluate((el) => {
    const l = el.parentElement!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
  });
  assert.ok(inView, "selected row visible");
});

test("`above` shows inside the composer, over the field; the slash menu opens over it", async () => {
  // Regression: the merge of the slash menu (b27702b) dropped `{above}`, so attachment chips vanished.
  await fresh("?chips");
  const chips = page.locator("form .rd-achips");
  assert.deepEqual(await chips.locator(".rd-achip").allTextContents(), ["bericht.pdf · lädt hoch …", "notiz.txt"]);
  const c = (await chips.boundingBox())!;
  const f = (await page.locator(".rd-pill").boundingBox())!;
  assert.ok(c.y + c.height <= f.y, `chips (${c.y}+${c.height}) above the field (${f.y})`);
  await page.keyboard.type("/");
  await menu().waitFor();
  const m = (await menu().boundingBox())!;
  assert.ok(m.y + m.height <= c.y + 1, `menu (${m.y}+${m.height}) above the chips (${c.y})`);
  await page.keyboard.press("Enter");
  assert.equal(await field().inputValue(), "/compress ");
});
