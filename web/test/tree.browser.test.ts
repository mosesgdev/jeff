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

const wait = (page: Page, id: string, state = "waiting") => page.evaluate(({ id, state }) => (window as unknown as { state: (a: string, b: string) => void }).state(id, state), { id, state });
const needed = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".sn-row:not(.out)")].map((r) => r.dataset.need));
const topOf = (page: Page, id: string) => page.evaluate((id) => Math.round(document.querySelector(`.st-row[data-id="${id}"]`)!.getBoundingClientRect().top * 10) / 10, id);

test("Braucht dich: the waiting ones on top, the tree keeps every line; empty = gone", async () => {
  const page = await setup();
  await call(page, "open", "s3");
  assert.equal(await page.locator(".sn").count(), 0);
  const before = (await snap(page)).rows;
  await wait(page, "k1");
  await page.waitForTimeout(250);
  assert.deepEqual(await needed(page), ["k1"], "the Unter-Session itself, not its Haupt-Session");
  assert.match((await page.locator(".sn-row").innerText()).replace(/\s+/g, " "), /^Unter 1 Frage$/);
  assert.deepEqual((await snap(page)).rows, before, "the tree under it is unchanged");
  await page.locator(".sn-row").click();
  await page.locator('.st-row.on[data-id="k1"]').waitFor();
  await wait(page, "k1", "running");
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".sn").count(), 0, "nothing waits: no section");
  await page.close();
});

for (const [name, n, scroll] of [["a short list", 0, 0], ["a long one at its top", 30, 0], ["a long one scrolled", 30, 200]] as const)
  test(`lines that come or go in Braucht dich do not move the line under the pointer (${name})`, async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 420 } });
    await page.goto(url + `?n=${n}`);
    await page.waitForFunction(() => "open" in window);
    await call(page, "open", n ? "s25" : "s3");
    await page.evaluate((y) => (document.querySelector(".nl-scroll")!.scrollTop = y), scroll);
    const id = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".st-row")].find((r) => r.getBoundingClientRect().top > 120)!.dataset.id!);
    await page.waitForTimeout(450); // the rows' entrance
    // By hand, not hover(): on a row still coming in that scrolls the list itself (100 px), which then is not at its top.
    const spot = (await page.locator(`.st-row[data-id="${id}"]`).boundingBox())!;
    await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
    const at = await topOf(page, id);
    for (const [s, state] of [["s1", "waiting"], ["k1", "waiting"], ["s1", "running"], ["k1", "running"], ["s1", "waiting"]] as const) {
      await wait(page, s, state);
      await page.waitForTimeout(250);
      assert.equal(await topOf(page, id), at, `${s} ${state}`);
    }
    assert.deepEqual(await needed(page), ["s1"]);
    await page.mouse.move(700, 200);
    await page.waitForTimeout(350);
    // Waits for the scroll back instead of a fixed time: on a busy machine it took longer than 350 ms and the deploy went red.
    if (!scroll) await page.waitForFunction(() => document.querySelector(".sn")!.getBoundingClientRect().top >= document.querySelector(".nl-scroll")!.getBoundingClientRect().top - 1, undefined, { timeout: 5000 }).catch(() => assert.fail("the pointer gone, the section shows"));
    assert.deepEqual(await page.evaluate(() => { const t = document.querySelector<HTMLElement>(".st-tree")!; return [t.style.paddingTop, t.style.paddingBottom]; }), ["", ""], "no room held open");
    await page.close();
  });

test("a call: the phone before its title, its Unter-Sessions indented under it from any place; one from a call elsewhere stands alone", async () => {
  const page = await setup();
  await call(page, "open", "s9", "7-anruf");
  const rows = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".st .st-row")].map((r) => ({ id: r.dataset.id!, kid: "kid" in r.dataset, call: r.querySelector('[role="img"][aria-label="Anruf"]') != null })));
  const ids = rows.map((r) => r.id);
  assert.equal(ids.length, new Set(ids).size, "no line twice");
  const at = ids.indexOf("s9");
  assert.deepEqual(rows.slice(at, at + 3), [{ id: "s9", kid: false, call: true }, { id: "c1", kid: true, call: false }, { id: "c2", kid: true, call: false }]);
  assert.deepEqual(rows.find((r) => r.id === "c3"), { id: "c3", kid: false, call: false });
  assert.ok(!ids.includes("s90"));
  assert.deepEqual(rows.filter((r) => r.call).map((r) => r.id), ["s9"]);
  const box = await page.evaluate(() => { const r = document.querySelector('.st-row[data-id="s9"]')!; const c = r.querySelector(".rd-call")!.getBoundingClientRect(); const t = r.querySelector(".st-t")!.getBoundingClientRect(); return { w: c.width, mid: Math.abs(c.top + c.height / 2 - t.top - t.height / 2), before: c.right <= t.left }; });
  assert.ok(box.w >= 11 && box.mid <= 1 && box.before, JSON.stringify(box));
  await page.close();
});
