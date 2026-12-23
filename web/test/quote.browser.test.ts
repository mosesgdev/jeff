// The quote popover while Alex types into it (headless Chrome, never a window on screen): it must stay open
// with his text until Escape, Sammeln/Senden or a click outside.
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
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/quote", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const pop = () => page.locator(".rd-qpop");
const field = () => page.locator(".rd-qpop input");

async function fresh() {
  await page?.close();
  page = await browser.newPage();
  await page.goto(url);
  await page.locator("#msg p").first().waitFor();
}
/** Selects a phrase in the message by dragging over it, as Alex does. */
async function select(sel = "#msg p") {
  const box = (await page.locator(sel).first().boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await pop().waitFor();
}
async function openAndFocus() {
  await select();
  await field().click();
}
/** Types as on a real keyboard: capitals and ?!:"()&%_ with Shift held (Playwright's type() sends no Shift,
 *  which hid the bug). */
async function typeReal(s: string) {
  for (const ch of s) {
    const shifted = /[A-ZÄÖÜ?!:"()&%_]/.test(ch);
    if (shifted) await page.keyboard.down("Shift");
    await page.keyboard.press(/[A-Z]/.test(ch) ? `Key${ch}` : ch === " " ? "Space" : ch.length === 1 && /[a-z]/.test(ch) ? `Key${ch.toUpperCase()}` : ch).catch(() => page.keyboard.insertText(ch));
    if (shifted) await page.keyboard.up("Shift");
  }
}
async function stillOpen(text: string) {
  await page.waitForTimeout(50);
  assert.equal(await pop().count(), 1, "popover still open");
  assert.equal(await field().inputValue(), text);
}



test("capital letters keep the popover open", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Das ist Gut");
  await stillOpen("Das ist Gut");
});

test("shift punctuation keeps it open", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Wann? Jetzt! Achtung: \"Ja\" (OK) & 100% _neu_");
  await stillOpen("Wann? Jetzt! Achtung: \"Ja\" (OK) & 100% _neu_");
});

test("200 characters of German typing", async () => {
  await fresh();
  await openAndFocus();
  const s = ("Bitte Ruf Den Makler Morgen An! Frag Nach Dem Exposé? " .repeat(5)).slice(0, 200);
  await typeReal(s);
  await stillOpen(s);
});

test("typing while a session streams into the message", async () => {
  await fresh();
  await openAndFocus();
  for (const w of ["Das ", "Ist ", "Gut, ", "Danke! "]) {
    await page.evaluate((x) => (window as any).stream(x + "Neuer Absatz vom Agenten."), w);
    await typeReal(w);
  }
  await stillOpen("Das Ist Gut, Danke! ");
});

// The next key comes right after the grab, and here the next frame is half a second away (a busy machine): the
// field had the focus back only with that frame, and what Alex typed meanwhile went into the other field.
test("a composer grabbing focus does not close it or eat the text", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Das ist ");
  await page.evaluate(() => {
    window.requestAnimationFrame = (f) => window.setTimeout(() => f(performance.now()), 500);
    (window as any).steal();
  });
  await page.locator("#thief").waitFor();
  await typeReal("Gut");
  await stillOpen("Das ist Gut");
  assert.equal(await page.locator("#thief").inputValue(), "", "no key went into the other field");
});

test("closing it lets the focus go: Sammeln hands it to the composer, a click outside to what was clicked", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Notiz");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "composer");
  await openAndFocus();
  await typeReal("Notiz");
  await page.locator("#composer").click();
  assert.equal(await pop().count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "composer");
});

test("selection collapsing with text in the field does not close it", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Notiz");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await stillOpen("Notiz");
});

test("Shift+Arrow selects text in the message and offers the quote", async () => {
  await fresh();
  await select();
  const before = (await page.locator(".rd-qpop-q").innerText()).length;
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.waitForTimeout(50);
  assert.equal((await page.locator(".rd-qpop-q").innerText()).length, before + 6);
});

test("Escape closes it", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Das ist Gut");
  await page.keyboard.press("Escape");
  assert.equal(await pop().count(), 0);
});

test("a click outside closes it", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Hallo");
  await page.mouse.click(5, 400);
  assert.equal(await pop().count(), 0);
});

test("Enter collects the quote with the note", async () => {
  await fresh();
  await openAndFocus();
  await typeReal("Das ist Gut");
  await page.keyboard.press("Enter");
  assert.equal(await pop().count(), 0);
});

test("mail frame: typing capitals into the quote stays open", async () => {
  await fresh();
  const f = page.frameLocator("#mail");
  await f.locator("#m").waitFor();
  const box = (await page.locator("#mail").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 18);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 18, { steps: 5 });
  await page.mouse.up();
  await pop().waitFor();
  await field().click();
  await typeReal("Das ist Gut! Wirklich?");
  await stillOpen("Das ist Gut! Wirklich?");
});
