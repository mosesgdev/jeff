// Things dragged into the open session's message (lib/drag.ts), with real mouse drags in the real layout and made-up
// data (web/test/pille/main.tsx, a T3 session on the Mac): a session, an Unter-Session from the Nebenbereich, a file
// card, a link, a document of the other machine. A drop fills the draft and never sends; clicks, foreign drags, text
// and Finder files keep their ways. Part of the deploy's gate (scripts/check.ts).
// Run: node --test web/test/ziehen.browser.test.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/pille", cacheDir: import.meta.dirname + "/../../node_modules/.vite-ziehen-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function open(size = { width: 1440, height: 900 }): Promise<Page> {
  const p = await browser.newPage({ viewport: size });
  p.setDefaultTimeout(10_000);
  p.on("pageerror", (e) => assert.fail(e.message));
  await p.goto(url + "?s=wait&drag=1");
  await p.locator(".rd-chat .rd-mfile-open").waitFor();
  await p.waitForTimeout(500);
  return p;
}
const chips = (p: Page) => p.locator(".rd-scomp .rd-qchip").allInnerTexts().then((x) => x.map((t) => t.replace(/\s+/g, " ").trim()));
const hint = (p: Page) => p.locator(".rd-scomp .rd-cdrop.on");
const sent = (p: Page) => p.evaluate(() => (window as unknown as { bodies: { text: string; files?: { path: string }[] }[] }).bodies);
/** Where it stands once it stands still: the columns glide when the Nebenbereich opens. */
const still = (l: Locator) =>
  l.evaluate(
    (e) =>
      new Promise<{ x: number; y: number; width: number; height: number }>((ok) => {
        let was = "";
        let same = 0;
        const look = () => {
          const { x, y, width, height } = e.getBoundingClientRect();
          const now = [x, y, width, height].join();
          same = now === was ? same + 1 : 0;
          was = now;
          if (same >= 10) ok({ x, y, width, height });
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
async function lift(p: Page, from: Locator, to: Locator) {
  await still(to);
  const a = await still(from);
  const b = await still(to);
  await p.mouse.move(a.x + Math.min(40, a.width / 2), a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + 60, a.y + a.height / 2 + 12, { steps: 4 });
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
}

test("a session, an Unter-Session, a file card and a link become chips; nothing is sent until Alex sends", async () => {
  const p = await open();
  const pill = p.locator(".rd-scomp .rd-pill");
  const box = await pill.boundingBox();
  await lift(p, p.locator('.st-row[data-id="t3~b"] .st-main, .st-main', { hasText: "Prüft die Suche" }).first(), pill);
  await hint(p).waitFor();
  assert.equal(await hint(p).innerText(), "Als Verweis einfügen");
  assert.deepEqual(await pill.boundingBox(), box, "the hint moves nothing");
  await p.mouse.up();
  await hint(p).waitFor({ state: "detached" });
  assert.match((await chips(p))[0], /^Session Prüft die Suche/);
  assert.deepEqual(await p.evaluate(() => (window as unknown as { opened: string[] }).opened), [], "a drag is no click");

  // over the chat counts too, not only the composer
  await lift(p, p.locator('.rd-chat a[href="https://muster.at/preise"]'), p.locator(".rd-chat"));
  await hint(p).waitFor();
  await p.mouse.up();
  await lift(p, p.locator(".rd-chat .rd-mfile-open"), pill);
  assert.equal(await hint(p).innerText(), "Als Verweis einfügen", "the file is on the agent's own machine");
  await p.mouse.up();
  if (process.env.SHOTS) {
    await lift(p, p.locator(".rd-chat .rd-mfile-open"), pill);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${process.env.SHOTS}/ziehen-hinweis.png` });
    await p.mouse.up();
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${process.env.SHOTS}/ziehen-chips.png` });
  }
  assert.deepEqual((await chips(p)).slice(1), ["Link Preisliste", "Datei bericht.csv"]);
  assert.deepEqual(await sent(p), []);

  await p.locator(".rd-scomp textarea").fill("Bitte abgleichen.");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => (window as unknown as { bodies: unknown[] }).bodies.length === 1);
  assert.equal((await sent(p))[0].text, "> [Session] Prüft die Suche mit sehr vielen Terminen und langen Titeln auf dem kleinen Fenster\n> ID: k2\n\n> [Link] Preisliste\n> URL: https://muster.at/preise\n\n> [Datei] bericht.csv\n> Pfad: /w/muster/bericht.csv\n\nBitte abgleichen.");
  assert.deepEqual(await chips(p), []);
  await p.close();
});

test("a row of the Nebenbereich can be dragged; a click still chooses it", async () => {
  const p = await open();
  await p.getByRole("button", { name: /Nebenbereich|Unter-Session/ }).first().click();
  const row = p.locator(".nb-kid", { hasText: "Tests für die" });
  await row.click();
  assert.equal(await row.getAttribute("aria-selected"), "true");
  await lift(p, row, p.locator(".rd-scomp .rd-pill"));
  await hint(p).waitFor();
  await p.mouse.up();
  assert.deepEqual(await chips(p), ["Session Tests für die Wochenansicht schreiben"]);
  await p.getByRole("button", { name: "Verweis entfernen" }).click();
  assert.deepEqual(await chips(p), []);
  await p.close();
});

test("a document of the other machine goes along as an attachment", async () => {
  const p = await open();
  await lift(p, p.locator("#dok"), p.locator(".rd-scomp .rd-pill"));
  await hint(p).waitFor();
  assert.equal(await hint(p).innerText(), "Als Datei anhängen");
  await p.mouse.up();
  await p.locator(".rd-achip", { hasText: /^plan\.csv$/ }).waitFor();
  assert.deepEqual(await chips(p), []);
  await p.locator(".rd-scomp textarea").press("Enter");
  await p.waitForFunction(() => (window as unknown as { bodies: unknown[] }).bodies.length === 1);
  assert.deepEqual((await sent(p))[0].files?.map((f) => f.path), ["/uploads/plan.csv"]);
  await p.close();
});

test("foreign drags get no hint, leaving takes it back, Finder files attach once, text stays a text drag", async () => {
  const p = await open();
  const pill = p.locator(".rd-scomp .rd-pill");
  await lift(p, p.locator("#fremd"), pill);
  assert.equal(await hint(p).count(), 0);
  await p.mouse.up();
  await lift(p, p.locator(".rd-chat .rd-mfile-open"), pill);
  await hint(p).waitFor();
  await p.mouse.move(700, 5, { steps: 4 });
  await hint(p).waitFor({ state: "detached" });
  await p.mouse.up();
  assert.deepEqual(await chips(p), []);

  // Finder: the browser gives real File objects
  await p.evaluate(() => {
    const d = new DataTransfer();
    d.items.add(new File(["x"], "foto.txt", { type: "text/plain" }));
    const t = document.querySelector(".rd-scomp textarea")!;
    for (const k of ["dragover", "drop"]) t.dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: d }));
  });
  await p.locator(".rd-achip", { hasText: /^foto\.txt$/ }).waitFor();
  assert.equal(await p.locator(".rd-achip").count(), 1);

  // selected words, dragged into the field: the field takes them as text
  const words = p.locator(".rd-chat p", { hasText: "Die Suche antwortet jetzt sofort" }).first();
  await words.dblclick({ position: { x: 45, y: 10 } });
  const b = (await words.boundingBox())!;
  const f = (await p.locator(".rd-scomp textarea").boundingBox())!;
  await p.mouse.move(b.x + 45, b.y + 10);
  await p.mouse.down();
  await p.waitForTimeout(400); // the Mac starts a text drag only after a short hold
  await p.mouse.move(b.x + 80, b.y + 40, { steps: 5 });
  await p.mouse.move(f.x + 60, f.y + f.height / 2, { steps: 5 });
  assert.equal(await hint(p).count(), 0);
  await p.mouse.up();
  await p.waitForTimeout(100);
  assert.match(await p.locator(".rd-scomp textarea").inputValue(), /Suche/);
  await p.close();
});
