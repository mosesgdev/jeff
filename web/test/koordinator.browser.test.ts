// A project with its coordinator (Alex, 22 Dec; headless Chrome, never a window on screen; made-up data from
// web/test/bereich/main.tsx): the conversation in the middle with reports as one short line each and the instruction
// never shown, beside it "Sessions" (Braucht dich, Läuft, Wartet, Fertig; the coordinator itself not) and "Kontext",
// about 440px wide at 1440 and a sheet from the right up to 1100; the settings; projects without it unchanged.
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
  await page.waitForTimeout(500);
  assert.deepEqual(errors, []);
  return page;
}

test("the conversation: reports as short lines with the session's name, the instruction never shown", async () => {
  const page = await open(1440, "v=koordinator");
  assert.equal(await page.locator(".rd-phead-sub").first().textContent(), "Koordinator an");
  await page.waitForSelector(".rd-rep");
  const reps = await page.locator(".rd-rep .rd-rep-n").allTextContents();
  assert.deepEqual(reps, ["Slash-Befehle im Composer", "Eingang: Erledigtes kommt zurück"]);
  const text = (await page.locator(".rd-chat").textContent()) ?? "";
  assert.ok(!text.includes("[Koordinator"), "the instruction stays hidden");
  assert.ok(!text.includes("Session-Id"), "no raw report block");
  assert.ok(((await page.locator(".rd-scomp").first().innerHTML()) ?? "").includes("Aufgabe oder Frage an Jeff"));
  // the session's own side column (Agenten, Frühere Sessions) does not stand beside it
  assert.equal(await page.locator(".rd-ses-b > .rd-side").count(), 0);
  await page.close();
});

test("Sessions: every session of the project in its group, the coordinator not, the waiting one removable", async () => {
  const page = await open(1440, "v=koordinator");
  const side = page.locator("aside.rd-side.coord");
  const w = (await side.boundingBox())!.width;
  assert.ok(w >= 420 && w <= 440, `about 440px wide, is ${w}`);
  const heads = (await side.locator(".rd-cs-h").allTextContents()).map((t) => t.replace(/\s*·.*/, ""));
  assert.deepEqual(heads, ["Braucht dich", "Läuft", "Wartet", "Fertig"]);
  const titles = await side.locator(".rd-cs-t .rd-tr").allTextContents();
  assert.ok(!titles.some((t) => t.startsWith("Koordinator")), "the coordinator is not a row");
  assert.ok(titles.includes("Export bricht bei langen Listen ab"), "the waiting task shows");
  assert.equal(await side.getByRole("button", { name: "„Export bricht bei langen Listen ab“ aus der Schlange nehmen" }).count(), 1);
  // "Kontext": the project's cards, Projektkontext first
  await side.getByRole("tab", { name: "Kontext" }).click();
  await page.waitForSelector(".rd-cs-ctx .rd-sc");
  assert.match((await side.locator(".rd-cs-ctx .rd-sc").first().textContent()) ?? "", /^Projektkontext/);
  await page.close();
});

test("up to 1100px the column is closed and opens as the sheet from the right, with its tabs", async () => {
  const page = await open(1100, "v=koordinator");
  assert.equal(await page.locator("aside.rd-side.coord").count(), 0);
  await page.click('button[aria-label="Seitenspalte"]');
  await page.waitForSelector(".rd-side-sheet aside.rd-side.coord");
  assert.equal(await page.locator(".rd-side-sheet [role=tab]").count(), 2);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".rd-side-sheet").count(), 0);
  await page.close();
});

test("before the first message: a calm page with the composer, the sessions beside it", async () => {
  const page = await open(1440, "v=koordinator-leer");
  assert.ok(await page.locator(".rd-coord-hello").isVisible());
  assert.ok(((await page.locator(".rd-coord-comp").innerHTML()) ?? "").includes("Aufgabe oder Frage an Jeff"));
  assert.equal(await page.locator(".rd-cs-row.wait").count(), 0);
  await page.close();
});

test("Einstellungen: the switch, sessions at once 1 to 5, the context budget only as a statement, the page", async () => {
  const page = await open(1440, "v=einstellungen");
  assert.equal(await page.locator(".rd-phead-sub").first().textContent(), "Einstellungen");
  assert.equal(await page.getByRole("switch", { name: "Koordinator" }).getAttribute("aria-checked"), "true");
  await page.locator(".rd-pset-pick").click();
  await page.waitForTimeout(150);
  assert.deepEqual(await page.locator('[role="menu"] [role="menuitem"], .rd-ctx button').allTextContents().then((x) => x.map((t) => t.trim()).filter(Boolean)), ["höchstens 1", "höchstens 2", "höchstens 3", "höchstens 4", "höchstens 5"]);
  await page.keyboard.press("Escape");
  const budget = page.getByText("höchstens 1.500 Tokens");
  assert.equal(await budget.evaluate((e) => e.tagName), "SPAN");
  assert.equal(await page.getByRole("button", { name: "Öffnen", exact: true }).count(), 1);
  await page.close();
});

test("a project without coordinator stays as it was, with one quiet offer and Einstellungen in its menu", async () => {
  const page = await open(1440, "v=projekt");
  assert.notEqual(await page.locator(".rd-phead-sub").first().textContent(), "Koordinator an");
  assert.equal(await page.locator(".rd-coord, aside.rd-side.coord").count(), 0);
  assert.match((await page.locator(".bd-offer").textContent()) ?? "", /Koordinator einschalten/);
  await page.getByRole("button", { name: /^Mehr zu/ }).click();
  await page.waitForTimeout(150);
  assert.ok(await page.getByText("Einstellungen", { exact: true }).isVisible());
  await page.close();
});

// Alex, 23 Dec: "Das Umstellen funktioniert nicht": the save took seconds and the switch showed the old state meanwhile.
const sw = (page: Page) => page.getByRole("switch", { name: "Koordinator" });
const track = (page: Page) => page.locator(".rd-pset-sw > .rd-sw").evaluate((e) => getComputedStyle(e).backgroundColor);

test("the switch flips on the click while the save still runs (2 s), and stays after it", async () => {
  const page = await open(1440, "v=einstellungen&save=slow");
  const onBg = await track(page);
  const t = Date.now();
  await sw(page).click();
  await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute("aria-checked") === "false");
  assert.ok(Date.now() - t < 500, `flipped after ${Date.now() - t} ms`);
  await page.waitForTimeout(300); // the track's colour fades over 200ms
  assert.notEqual(await track(page), onBg, "on and off look different");
  assert.ok(await sw(page).isEnabled(), "not locked while saving");
  await page.waitForTimeout(2000);
  assert.equal(await sw(page).getAttribute("aria-checked"), "false");
  assert.equal(await page.locator(".rd-pset-err").count(), 0);
  await page.close();
});

test("Sessions gleichzeitig changes on the pick as well", async () => {
  const page = await open(1440, "v=einstellungen&save=slow");
  await page.locator(".rd-pset-pick").click();
  await page.waitForTimeout(150);
  await page.getByText("höchstens 5", { exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".rd-pset-pick").getAttribute("aria-label"), "Sessions gleichzeitig: höchstens 5");
  await page.close();
});

test("two quick clicks end where the second put it, both saved in order", async () => {
  const page = await open(1440, "v=einstellungen");
  await sw(page).click();
  await sw(page).click();
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  await page.waitForTimeout(400);
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  assert.deepEqual(await page.evaluate(() => (window as unknown as { saved: { coordinator?: boolean }[] }).saved.map((x) => x.coordinator)), [false, true]);
  await page.close();
});

test("the save fails: the switch goes back and the reason stays visible", async () => {
  const page = await open(1440, "v=einstellungen&save=fail");
  await sw(page).click();
  assert.equal(await sw(page).getAttribute("aria-checked"), "false");
  await page.waitForSelector(".rd-pset-err", { timeout: 4000 });
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  assert.match((await page.locator(".rd-pset-err").textContent()) ?? "", /^Nicht gespeichert: \/ops ist gerade beschäftigt/);
  assert.equal(await page.locator(".rd-pset-err").getAttribute("role"), "alert");
  await page.close();
});

test("on and off apart at a glance, light and dark: on is the ink colour, off an empty track", async () => {
  for (const dark of ["", "&dark=1"]) {
    const page = await open(1440, "v=einstellungen&save=slow" + dark);
    const on = await track(page);
    const ink = await page.locator(".rd-pset-t").first().evaluate((e) => getComputedStyle(e).color);
    assert.equal(on, ink, "on = ink");
    await sw(page).click();
    await page.waitForTimeout(300);
    const off = await track(page);
    assert.match(off, /rgba\(\d+, \d+, \d+, 0\.0\d+\)/, `off is an almost empty track, is ${off}`);
    await page.close();
  }
});
