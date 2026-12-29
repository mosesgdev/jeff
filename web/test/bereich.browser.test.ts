// The Bereich's context column (headless Chrome, never a window on screen; made-up data from web/test/bereich/main.tsx;
// Alex, 22 Dec, like the project sidebar of Claude Desktop). From 1101px the column beside the middle, switched with
// the navbar's button; up to 1100px closed, the button opens it as a sheet from the right over the middle (Esc, a
// click beside it or the button close it). The button looks on exactly while the column is visible; the cards never
// stand in the middle.
// Also the polish rules (Alex, 22 Dec): counts end on the times' edge, every section's head sits the same distance
// above its first row, the "+N" of a row does not move with the width of its time.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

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
  await endBrowser(browser);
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

// Never context cards in the middle: no side card inside the list's split, no folds.
const noneInMiddle = async (page: Page) => {
  assert.equal(await page.locator(".rd-split .rd-sc, .rd-split .rd-side, .bd-folds").count(), 0);
  // The middle keeps its width: the sheet lies over it.
  return page.$eval(".rd-withside > .rd-split", (e) => Math.round(e.getBoundingClientRect().width));
};
const sheet = (page: Page) => page.locator(".rd-side-sheet");
const toggle = (page: Page) => page.click('button[aria-label="Seitenspalte"]');

test("1440 on: the column with Zuletzt fertig and Gemerkt; the switch looks on", async () => {
  const page = await open(1440, "v=bereich");
  assert.equal(await visible(page, ".rd-withside > .rd-side.ctx"), true);
  assert.match((await page.textContent(".rd-side.ctx"))!, /Zuletzt fertig[\s\S]*Gemerkt im Bereich/);
  await noneInMiddle(page);
  assert.equal(await switchOn(page), "true");
  await page.close();
});

test("1440 off: no column, nothing moves into the middle, the switch looks off; on again: the column", async () => {
  const page = await open(1440, "v=bereich&side=off");
  assert.equal(await page.locator(".rd-side").count(), 0);
  await noneInMiddle(page);
  assert.equal(await switchOn(page), "false");
  await toggle(page);
  assert.equal(await visible(page, ".rd-withside > .rd-side.ctx"), true);
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await switchOn(page), "true");
  await page.close();
});

test("1100 closed, then open: a sheet from the right over the middle (its width unchanged), focus inside; the switch looks on", async () => {
  const page = await open(1100, "v=bereich");
  assert.equal(await page.locator(".rd-side").count(), 0);
  const w = await noneInMiddle(page);
  assert.equal(await switchOn(page), "false");
  await toggle(page);
  await sheet(page).waitFor();
  assert.equal(await switchOn(page), "true");
  assert.match((await sheet(page).textContent())!, /Zuletzt fertig[\s\S]*Gemerkt im Bereich/);
  assert.equal(await noneInMiddle(page), w);
  await page.waitForTimeout(300); // its slide-in
  const box = (await sheet(page).boundingBox())!;
  const split = (await page.locator(".rd-withside").boundingBox())!;
  assert.ok(Math.abs(box.x + box.width - (split.x + split.width)) < 1, "flush right");
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".rd-side-sheet")), true, "focus inside");
  // Not remembered: the choice for wide windows stays as it was.
  assert.equal(await page.evaluate(() => localStorage.getItem("jeff.side.off")), null);
  // The switch closes it again.
  await toggle(page);
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await switchOn(page), "false");
  await page.close();
});

test("1100: Esc closes the sheet and gives focus back to the switch", async () => {
  const page = await open(1100, "v=bereich");
  await toggle(page);
  await sheet(page).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Seitenspalte");
  await page.close();
});

test("1100: a click beside the sheet closes it; a click in it does not", async () => {
  const page = await open(1100, "v=bereich");
  await toggle(page);
  await sheet(page).waitFor();
  const b = (await sheet(page).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height - 20);
  assert.equal(await sheet(page).count(), 1);
  await page.mouse.click(300, 400);
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await switchOn(page), "false");
  await page.close();
});

test("1100 in a project: Projektkontext is the first card, open; the page opens in the sheet", async () => {
  const page = await open(1100, "v=projekt");
  await toggle(page);
  await sheet(page).waitFor();
  const first = sheet(page).locator(".rd-sc").first();
  assert.match((await first.getAttribute("class"))!, /\bopen\b/);
  assert.match((await first.textContent())!, /Projektkontext[\s\S]*Ziel[\s\S]*Stand[\s\S]*Regeln[\s\S]*Projektseite öffnen/);
  await page.close();
});

test("changing the window width both ways: column, closed, column; never cards in the middle", async () => {
  const page = await open(1440, "v=projekt");
  assert.equal(await visible(page, ".rd-withside > .rd-side.ctx"), true);
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".rd-side").count(), 0);
  await noneInMiddle(page);
  assert.equal(await switchOn(page), "false");
  await toggle(page);
  await sheet(page).waitFor();
  // Wide again: the column, no sheet; narrow again: closed.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await visible(page, ".rd-withside > .rd-side.ctx"), true);
  assert.equal(await switchOn(page), "true");
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".rd-side").count(), 0);
  await noneInMiddle(page);
  await page.close();
});

// Alex, 22 Dec: no black frame around Projektkontext after a mouse click; with the keyboard the ring of DESIGN.md.
const ringIn = (page: Page, sel: string) =>
  page.evaluate((sel) => [...document.querySelectorAll(`${sel}, ${sel} *`)].some((e) => getComputedStyle(e).outlineStyle !== "none" && parseFloat(getComputedStyle(e).outlineWidth) > 0), sel);
test("Projektkontext: no frame after mouse clicks (card, sheet opened by mouse); the keyboard shows the ring", async () => {
  const wide = await open(1440, "v=projekt");
  for (const sel of [".rd-pctx .rd-sc-h", ".rd-pctx .rd-pctx-t"]) await wide.locator(sel).first().click();
  assert.equal(await ringIn(wide, ".rd-pctx"), false);
  await wide.locator(".rd-pctx button").first().click(); // the page opens in the column; back again
  await wide.locator(".rd-side.reading button").first().click();
  assert.equal(await ringIn(wide, ".rd-side"), false);
  await wide.close();
  const page = await open(1100, "v=projekt");
  await toggle(page);
  await sheet(page).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.className), "rd-side-sheet", "focus in the sheet");
  assert.equal(await ringIn(page, ".rd-side-sheet"), false);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".rd-pctx")), true, "Tab starts in Projektkontext");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter"); // the switch, focused again: opened by keyboard
  await sheet(page).waitFor();
  assert.equal(await ringIn(page, ".rd-side-sheet"), true);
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

// Alex, 23 Dec: "Projekte aus den Augen aus dem Sinn": no fold for projects without open work.
test("every open project is in the list: the active ones with at most three rows, then the quiet ones, one line each", async () => {
  const page = await open(1440, "v=bereich");
  assert.equal(await page.getByText(/ohne offene Arbeit/).count(), 0, "no fold");
  const projs = page.locator(".bd-projs > .bd-proj");
  const quiet = page.locator(".bd-projs > .bd-proj.quiet");
  const active = page.locator(".bd-projs > .bd-proj:not(.quiet)");
  assert.ok((await quiet.count()) >= 5, "the quiet projects stand in the list");
  // quiet ones come after every active one
  const kinds = await projs.evaluateAll((es) => es.map((e) => e.classList.contains("quiet")));
  assert.deepEqual(kinds, [...kinds].sort((a, b) => Number(a) - Number(b)));
  // one compact line each: tile, name, Ziel cut to one line, time on the right
  const row = quiet.first().locator(".bd-ph");
  const box = (await row.boundingBox())!;
  assert.ok(box.height <= 36, `compact, is ${box.height}`);
  assert.equal(await row.locator(".st-pi").count(), 1);
  assert.match((await row.locator(".bd-time").textContent()) ?? "", /\S/);
  for (const g of await quiet.locator(".bd-pg").all()) assert.equal(await g.evaluate((e) => getComputedStyle(e).whiteSpace), "nowrap");
  // the busy project: three rows, running first, then "+1 weitere" that opens the project
  const busy = active.filter({ hasText: "Oberfläche" });
  assert.equal(await busy.locator(".bd-row").count(), 3);
  assert.equal((await busy.locator(".bd-pmore").textContent())?.trim(), "+1 weitere");
  assert.match((await busy.locator(".bd-ps").textContent()) ?? "", /3 laufen · 1 neu/, "the counts count all");
  // Abgeschlossen stays folded
  assert.equal(await page.getByRole("button", { name: /^Abgeschlossen \(1\)/ }).getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".bd-ph.closed").count(), 0);
  await page.close();
});

test("an empty project: open, „Keine Sessions.“ and how to start; closed, „Keine Sessions.“ alone", async () => {
  const open1 = await open(1440, "v=projekt-leer");
  assert.equal((await open1.locator(".bd-calm").textContent())?.trim(), "Keine Sessions. Schreib Jeff unten, womit er anfangen soll.");
  await open1.close();
  const closed = await open(1440, "v=projekt-zu");
  assert.equal((await closed.locator(".bd-calm").textContent())?.trim(), "Keine Sessions.");
  await closed.close();
});

test("calls: the phone before the title on every row, centred, the Unter-Sessions indented; in their own project a row of their own", async () => {
  const page = await open(1440, "v=bereich&calls=1");
  const marks = () => page.$$eval(".rd-call", (es) => es.map((e) => { const r = e.getBoundingClientRect(); const t = e.nextElementSibling!.getBoundingClientRect(); return { label: e.getAttribute("aria-label"), role: e.getAttribute("role"), gap: Math.round(t.left - r.right), off: Math.abs(r.top + r.height / 2 - t.top - t.height / 2), w: Math.round(r.width) }; }));
  const all = await marks();
  assert.equal(all.length, 4, "running, waiting, new, finished");
  for (const m of all) assert.ok(m.label === "Anruf" && m.role === "img" && m.w >= 12 && m.gap >= 4 && m.gap <= 10 && m.off <= 1.5, JSON.stringify(m));
  const item = page.locator('.bd-item:has(> [data-id="hermes~anruf"])');
  assert.deepEqual(await item.locator(".bd-kid .bd-t").allTextContents(), ["Vom Anruf: Fehlerliste sortieren", "Vom Anruf: Texte im Büro ablegen"]);
  assert.equal(await page.locator('[data-id="hermes~vom-anruf"]').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.close();
  const own = await open(1440, "v=projekt&calls=1");
  assert.equal(await own.locator('.bd-row[data-id="hermes~vom-anruf"]').count(), 1);
  assert.equal(await own.locator('[data-id="hermes~anruf"]').count(), 0);
  await own.close();
});
