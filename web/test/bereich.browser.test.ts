// The Bereich's context column and its folds (headless Chrome, never a window on screen; made-up data from
// web/test/bereich/main.tsx). At 1440px the column shows "Zuletzt fertig", "Gemerkt im Bereich" and (in a project)
// "Projektkontext", and the navbar's switch looks on. At 1100px (the column hidden by views.css) or with the switch
// off, the same cards are quiet folds at the end of the middle that open the same rows, and the switch looks off.
// Also the polish rules (Alex, 22 Dec): counts end on the times' edge, every section's head sits the same distance
// above its first row, the "+N" of a row does not move with the width of its time.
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

async function open(width: number, q: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?" + q);
  await page.waitForSelector(".rd-phead-sub");
  await page.waitForTimeout(400);
  assert.deepEqual(errors, []);
  return page;
}
const visible = (page: Page, sel: string) => page.locator(sel).first().isVisible().catch(() => false);
const switchOn = (page: Page) => page.getAttribute('button[aria-label="Seitenspalte"]', "aria-pressed");
const folds = (page: Page) => page.$$eval(".bd-folds > .bd-more", (b) => b.map((x) => x.textContent!.trim()));

test("1440px: the column with Zuletzt fertig and Gemerkt; no folds; the switch looks on", async () => {
  const page = await open(1440, "v=bereich");
  assert.equal(await visible(page, ".rd-side.ctx"), true);
  assert.match((await page.textContent(".rd-side.ctx"))!, /Zuletzt fertig[\s\S]*Gemerkt im Bereich/);
  assert.equal(await page.locator(".bd-folds").count(), 0);
  assert.equal(await switchOn(page), "true");
  await page.close();
});

test("1100px: no column; Zuletzt fertig (N) and Gemerkt as folds that open the same rows; the switch looks off", async () => {
  const page = await open(1100, "v=bereich");
  assert.equal(await visible(page, ".rd-side"), false);
  const f = await folds(page);
  assert.ok(f.some((t) => /^Zuletzt fertig \(\d+\)$/.test(t)), f.join(" | "));
  assert.ok(f.some((t) => /^Gemerkt im Bereich \(1\)$/.test(t)), f.join(" | "));
  assert.equal(await switchOn(page), "false");
  // Folded: no rows yet; open: the finished sessions and the fact.
  assert.equal(await page.locator(".bd-fold").count(), 0);
  await page.click('.bd-folds > .bd-more:has-text("Zuletzt fertig")');
  assert.ok((await page.locator(".bd-fold .rd-sc-row").count()) >= 5);
  await page.click('.bd-folds > .bd-more:has-text("Gemerkt")');
  assert.match((await page.textContent(".bd-folds"))!, /Fakten ohne Klon ablegen/);
  // The folds sit inside the middle's scroll, after the sessions.
  assert.equal(await page.locator(".rd-bscroll .bd-folds").count(), 1);
  await page.close();
});

test("1100px in a project: Projektkontext as a fold with Ziel, Stand, Regeln and the page", async () => {
  const page = await open(1100, "v=projekt");
  assert.equal(await visible(page, ".rd-side"), false);
  const f = await folds(page);
  assert.equal(f[0], "Projektkontext");
  assert.ok(f.some((t) => /^Gemerkt \(2\)$/.test(t)), f.join(" | "));
  await page.click('.bd-folds > .bd-more:has-text("Projektkontext")');
  const t = (await page.textContent(".bd-folds"))!;
  assert.match(t, /Ziel[\s\S]*Stand[\s\S]*Regeln[\s\S]*Projektseite öffnen/);
  await page.close();
});

test("an empty project at 1100px: the template line is reachable too", async () => {
  const page = await open(1100, "v=projekt-leer");
  await page.click('.bd-folds > .bd-more:has-text("Projektkontext")');
  assert.match((await page.textContent(".bd-folds"))!, /Ziel und Regeln fehlen noch/);
  await page.close();
});

test("1440px with the switch off: folds in the middle, the switch looks off; on again: the column", async () => {
  const page = await open(1440, "v=bereich&side=off");
  assert.equal(await visible(page, ".rd-side"), false);
  assert.ok((await folds(page)).length >= 2);
  assert.equal(await switchOn(page), "false");
  await page.click('button[aria-label="Seitenspalte"]');
  await page.waitForTimeout(200);
  assert.equal(await visible(page, ".rd-side.ctx"), true);
  assert.equal(await page.locator(".bd-folds").count(), 0);
  assert.equal(await switchOn(page), "true");
  await page.close();
});

for (const width of [1440, 1100])
  test(`polish at ${width}px: counts end on the times' edge; heads sit alike above their first row; +N holds its place`, async () => {
    const page = await open(width, "v=bereich");
    const m = await page.evaluate(() => {
      const r = (e: Element) => e.getBoundingClientRect();
      // Side cards (when shown): the count's right edge against the times' right edge.
      const cards = [...document.querySelectorAll(".rd-side.ctx .rd-sc")].flatMap((c) => {
        const n = c.querySelector(".rd-sc-h .rd-mono");
        const t = c.querySelector(".rd-sc-row .rd-sc-t");
        return n && t ? [Math.round(r(n).right - r(t).right)] : [];
      });
      // Middle: each section's head and its first row.
      const gaps = [...document.querySelectorAll(".bd .bd-sec")].map((sec) => {
        const h = sec.querySelector(".bd-h")!;
        const f = sec.querySelector(".bd-card, .bd-ph, .bd-row")!;
        return Math.round(r(f).top - r(h).bottom);
      });
      // The right edges: a project's state, the rows' times, and the "+N" before them.
      const ps = [...document.querySelectorAll(".bd-ps")].map((e) => Math.round(r(e).right));
      const times = [...document.querySelectorAll(".bd-row .bd-time")].map((e) => Math.round(r(e).right));
      const plus = [...document.querySelectorAll(".bd-row .bd-kids")].map((e) => Math.round(r(e).right));
      return { cards, gaps, ps, times, plus };
    });
    for (const d of m.cards) assert.equal(d, 0, `count vs. time edge: ${JSON.stringify(m.cards)}`);
    if (width === 1440) assert.ok(m.cards.length >= 2);
    assert.ok(m.gaps.length >= 3 && new Set(m.gaps).size === 1, JSON.stringify(m.gaps));
    assert.equal(new Set([...m.ps, ...m.times]).size, 1, JSON.stringify({ ps: m.ps, times: m.times }));
    assert.ok(m.plus.length >= 2 && new Set(m.plus).size === 1, JSON.stringify(m.plus));
    await page.close();
  });

test("Automatisch (Alex, 22 Dec): the Bereich's default; a project's view keeps its project; not without open projects", async () => {
  const pill = (page: Page) => page.locator(".rd-hpick .rd-hpick-t").first().textContent();
  const page = await open(1440, "v=bereich");
  assert.equal(await pill(page), "Automatisch");
  await page.locator(".rd-hpick").first().click();
  await page.waitForSelector(".rd-pmenu .rd-hname");
  const items = await page.$$eval(".rd-pmenu .rd-hname", (n) => n.map((x) => x.textContent));
  assert.equal(items[0], "Automatisch");
  assert.ok(!items.includes("Altes Konzept"), "closed projects are not offered");
  // A hand pick wins and holds.
  await page.locator(".rd-pmenu .rd-hrow", { hasText: "Kalender" }).click();
  assert.equal(await pill(page), "Kalender");
  await page.close();
  const proj = await open(1440, "v=projekt");
  assert.match((await pill(proj))!, /^Fehler/);
  await proj.close();
  const empty = await open(1440, "v=bereich0");
  assert.notEqual(await empty.locator(".rd-hpick .rd-hpick-t").first().textContent().catch(() => null), "Automatisch");
  await empty.close();
});

test("a session Jeff filed by itself shows its project with 'automatisch' in the head", async () => {
  const page = await open(1440, "v=auto");
  const hint = page.locator(".rd-pauto");
  assert.match((await hint.textContent())!, /Kalender\s*automatisch/);
  await hint.click();
  assert.ok(await page.locator('[role="menu"]').first().isVisible());
  await page.close();
});
