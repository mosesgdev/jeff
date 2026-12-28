// The chat widget (::preview, ui/views/chat/Widget.tsx) in real Chrome, headless: a widget cannot read Jeff's
// origin, its /api, storage or cookies, cannot make a request at all, and sends nothing by itself; a real click on
// data-hermes-send sends exactly that text once; the height follows the content; a theme change reaches the
// widget without reloading it. Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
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
const hits: string[] = [];

before(async () => {
  vite = await createServer({
    configFile: false,
    root: import.meta.dirname + "/widget",
    cacheDir: import.meta.dirname + "/../../node_modules/.vite-widget-test",
    plugins: [
      react(),
      {
        name: "jeff-api",
        configureServer(s) {
          s.middlewares.use("/api", (req, res) => {
            hits.push(`${req.method} ${req.url} origin=${req.headers.origin ?? "-"}`);
            res.setHeader("Access-Control-Allow-Origin", "*"); // even a careless route must not help the widget
            res.end("TOPSECRET");
          });
        },
      },
    ],
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  page = await browser.newPage();
  // Every document a frame is given: a second one while the first loads aborts it (28 Dec, app/keepview.cjs).
  await page.addInitScript(() => {
    const docs: string[] = ((window as any).docs = []);
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (k, v) {
      if (this.tagName === "IFRAME" && k.toLowerCase() === "srcdoc") docs.push(String(v));
      return set.call(this, k, v);
    };
  });
  await page.goto(url);
  // (the first run optimizes dependencies and may reload the page once)
  await page.waitForFunction(() => ((window as any).probes?.length ?? 0) > 0, null, { timeout: 30_000 });
  await page.waitForTimeout(400);
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const frame = () => page.frameLocator("iframe.rd-wdg-f");

test("the frame is sandboxed without allow-same-origin and has an opaque origin", async () => {
  assert.equal(await page.locator("iframe.rd-wdg-f").getAttribute("sandbox"), "allow-scripts");
  const r = (await page.evaluate(() => (window as any).probes[0])) as Record<string, unknown>;
  assert.equal(r.origin, "null");
});

test("the frame gets its document once, with Jeff's real tokens in it", async () => {
  const docs = (await page.evaluate(() => (window as any).docs)) as string[];
  assert.equal(docs.length, 1);
  assert.match(docs[0], /--foreground:[^;}]+/);
});

test("the first size counts at once, without the easing of later ones", async () => {
  await page.waitForFunction(() => document.querySelector(".rd-wdg.is-ease"));
  assert.equal(await page.locator(".rd-wdg").getAttribute("aria-busy"), "false");
  assert.equal(await page.$eval("iframe.rd-wdg-f", (f) => getComputedStyle(f).opacity), "1");
});

test("a widget cannot read Jeff's document, storage, cookies or /api, and reaches the server not at all", async () => {
  const r = (await page.evaluate(() => (window as any).probes[0])) as Record<string, unknown>;
  assert.equal(r.parentDoc, "blocked");
  assert.equal(r.storage, "blocked");
  assert.notEqual(r.cookie, "jeff=geheim");
  assert.equal(r.fetch, "blocked");
  // (the page's own modules ask /api/live and the like; the widget's targets are /api/secret)
  assert.deepEqual(hits.filter((h) => h.includes("/secret")), [], "no request from the widget reached the server (fetch, img)");
});

test("nothing is sent by itself, not even with the token read from the page", async () => {
  const r = (await page.evaluate(() => (window as any).probes[0])) as Record<string, unknown>;
  assert.equal(r.tokenFound, true);
  assert.deepEqual(await page.evaluate(() => (window as any).sent), []);
  await page.waitForFunction(() => (window as any).probes[0].autoSend);
  assert.equal(((await page.evaluate(() => (window as any).probes[0].autoSend)) as { ok: boolean }).ok, false);
});

test("a real click on data-hermes-send sends exactly that text, once", async () => {
  await frame().locator("#send").click();
  await page.waitForFunction(() => (window as any).sent.length > 0);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => (window as any).sent), ["Zeig Q3"]);
});

test("the height follows the content, also below the starting height", async () => {
  const before = (await page.locator(".rd-wdg").boundingBox())!.height;
  assert.ok(before < 120, `a short widget is short: ${before}`);
  await frame().locator("#grow").click();
  await page.waitForFunction((h) => document.querySelector(".rd-wdg")!.getBoundingClientRect().height > h + 100, before, { timeout: 5000 });
  const w = (await page.locator(".rd-wdg").boundingBox())!.width;
  assert.ok(w > 600 && w <= 960, `width follows the column: ${w}`);
  assert.deepEqual(await page.evaluate(() => (window as any).sent), ["Zeig Q3"], "the grow button sends nothing");
});

test("a theme change reaches the widget live, without reloading it", async () => {
  const f = page.frames().find((x) => x !== page.mainFrame())!;
  const id = await f.evaluate(() => (window as any).loadedAt);
  const light = await f.evaluate(() => (window as any).readVar());
  await page.evaluate(() => (window as any).setDark(true));
  await page.waitForFunction(() => {
    const fr = document.querySelector("iframe.rd-wdg-f") as HTMLIFrameElement;
    return fr.style.colorScheme === "dark";
  });
  await page.waitForTimeout(200);
  const dark = await f.evaluate(() => (window as any).readVar());
  assert.notEqual(dark, light);
  assert.equal(await f.evaluate(() => (window as any).loadedAt), id, "same document, not reloaded");
});

test("a rewritten file: one new document, then the theme again without one", async () => {
  await page.evaluate(() => (window as any).setHtml("<!doctype html><p id=neu>Neu</p>"));
  await frame().locator("#neu").waitFor();
  assert.equal(await page.evaluate(() => (window as any).docs.length), 2);
  await page.evaluate(() => (window as any).setDark(false));
  await page.waitForFunction(() => (document.querySelector("iframe.rd-wdg-f") as HTMLIFrameElement).style.colorScheme === "light");
  assert.equal(await page.evaluate(() => (window as any).docs.length), 2);
});
