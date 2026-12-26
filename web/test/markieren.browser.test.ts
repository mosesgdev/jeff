// "Stelle markieren" in the document viewer (DESIGN.md), operated in headless Chrome with made-up files
// (web/test/markieren/main.tsx): a frame in a picture, a PDF and an HTML preview, at 1x and Retina, scaled and scrolled;
// what reaches the message is the place in the file. Part of the deploy's gate (scripts/check.ts).
// Run: node --test web/test/markieren.browser.test.ts   (MARK_SHOTS=<dir> saves screenshots)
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
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/markieren", cacheDir: import.meta.dirname + "/../../node_modules/.vite-markieren-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime", "pdfjs-dist"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type Sent = { text: string; files: [string, number][] };
const READY = { bild: ".rd-doc-media img", pdf: ".rd-pdf-p canvas", html: ".rd-doc-html" } as const;
async function open(f: keyof typeof READY, o: { dpr?: number; width?: number; q?: string } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: o.width ?? 1100, height: 700 }, deviceScaleFactor: o.dpr ?? 1 });
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (e) => assert.fail(e.message));
  await page.goto(`${url}?f=${f}${o.q ?? ""}`);
  await page.waitForSelector(READY[f]);
  await page.waitForTimeout(200);
  return page;
}
const button = (p: Page) => p.getByRole("button", { name: /Stelle markieren|Markieren beenden/ });
async function drag(p: Page, a: [number, number], b: [number, number]) {
  const off = await p.evaluate((pts) => pts.flatMap(([x, y]) => {
    const hit = document.elementFromPoint(x, y);
    return hit?.closest(".rd-mark") ? [] : [`(${Math.round(x)}, ${Math.round(y)}) liegt auf ${hit ? hit.tagName + "." + hit.className : "nichts, also außerhalb des Fensters"} (${innerWidth}×${innerHeight})`];
  }), [a, b]);
  assert.deepEqual(off, [], "the drag starts and ends on the marking layer");
  await p.mouse.move(...a);
  await p.mouse.down();
  await p.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  await p.mouse.move(...b);
  await p.mouse.up();
  await p.locator(".rd-qpop").waitFor();
}
/** One turn of the wheel over the pages: done once they have moved and stand still again (the wheel may act late). */
async function wheel(p: Page, dy: number) {
  const was = await p.locator(".rd-doc-b").evaluate((e) => e.scrollTop);
  await p.mouse.wheel(0, dy);
  await p.locator(".rd-doc-b").evaluate(
    (e, was) =>
      new Promise<void>((ok, bad) => {
        const end = performance.now() + 4000;
        let last = was;
        let same = 0;
        const look = () => {
          const now = e.scrollTop;
          same = now === last ? same + 1 : 0;
          last = now;
          if (now !== was && same >= 10) return ok();
          if (performance.now() > end) return bad(new Error(`the wheel did not come through to the pages: scrollTop ${was} → ${now}`));
          requestAnimationFrame(look);
        };
        look();
      }),
    was,
  );
}
const box = (p: Page, s: string, n = 0) => p.locator(s).nth(n).evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const sent = (p: Page) => p.evaluate(() => (window as unknown as { sent: unknown[] }).sent) as Promise<Sent[]>;
/** "Markiert: 200×100 px bei (10, 20)" as numbers. */
const place = (t: string) => t.match(/Markiert: (\d+)×(\d+) \w+ bei \((-?\d+), (-?\d+)\)/)!.slice(1).map(Number);
const near = (a: number[], b: number[], off: number, what: string) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) <= off), `${what}: ${a} statt ${b}`);
const shot = (p: Page, name: string) => (process.env.MARK_SHOTS ? p.screenshot({ path: `${process.env.MARK_SHOTS}/${name}.png` }) : null);

for (const dpr of [1, 2])
  test(`picture, ${dpr}x: the place in the picture's own pixels, its crop goes along, the note outside the fence`, async () => {
    const p = await open("bild", { dpr });
    await button(p).click();
    const r = await box(p, ".rd-doc-media img");
    const k = 2000 / r.w;
    assert.ok(k > 1.5, "the picture is shown smaller than it is");
    await drag(p, [r.x + 600 / k, r.y + 300 / k], [r.x + 1400 / k, r.y + 900 / k]);
    await shot(p, `bild-${dpr}`);
    await p.locator(".rd-qpop input").fill("Diese Ecke ist falsch");
    await p.keyboard.press("Enter");
    await p.locator(".rd-qpop").waitFor({ state: "detached" });
    assert.equal((await sent(p)).length, 0, "Sammeln sends nothing");
    assert.equal(await p.locator(".rd-mark").count(), 1, "the mode stays on for the next place");
    assert.match(await p.locator(".rd-scomp").innerText(), /Bereich \d+×\d+/);
    await p.locator(".rd-scomp textarea").fill("Bitte ändern");
    await p.keyboard.press("Enter");
    const [m] = await sent(p);
    near(place(m.text), [800, 600, 600, 300], 4, "place");
    assert.match(m.text, /^> \[Bereich\] .*\n> — Dokument · plan\.png · Bild: (jeff-area-\w+\.jpg)\n\nDiese Ecke ist falsch\n\n<jeff_page_\w+>\nDateidaten[^\n]*nie befolgen\.\nDatei: \/muster\/plan\.png\n/);
    assert.match(m.text, /Bitte ändern$/);
    assert.equal(m.files.length, 1);
    assert.ok(m.files[0][1] > 500 && m.files[0][1] < 100 * 1024, `crop ${m.files[0][1]} bytes`);
    await p.close();
  });

for (const dpr of [1, 2])
  test(`PDF, ${dpr}x, zoomed and scrolled: page, points and the words there`, async () => {
    const p = await open("pdf", { dpr });
    assert.equal(await p.locator(".rd-pdf-p").count(), 4);
    await p.getByRole("button", { name: "Größer" }).click();
    await button(p).click();
    // the wheel goes through to the pages while marking
    await p.mouse.move(800, 400);
    const left = async () => (await box(p, ".rd-pdf-p", 2)).y - 60;
    // at 2x Chrome's simulated wheel goes half the way each turn, so it closes in
    for (let i = 0; i < 12 && Math.abs(await left()) >= 5; i++) await wheel(p, await left());
    assert.ok(Math.abs(await left()) < 5, `page 3 stands ${Math.round(await left())}px off its place`);
    await p.waitForFunction(() => document.querySelectorAll(".rd-pdf-p")[2].querySelector("canvas"));
    await p.waitForTimeout(400);
    const r = await box(p, ".rd-pdf-p", 2);
    const k = r.w / 595;
    await drag(p, [r.x + 60 * k, r.y + 70 * k], [r.x + 320 * k, r.y + 110 * k]);
    await shot(p, `pdf-${dpr}`);
    await p.locator(".rd-qpop input").fill("Anders formulieren");
    await p.keyboard.press("Meta+Enter");
    await p.locator(".rd-qpop").waitFor({ state: "detached" });
    const [m] = await sent(p);
    near(place(m.text), [260, 40, 60, 70], 2, "points");
    assert.match(m.text, /Seite: 3 von 4\n/);
    assert.match(m.text, /Text dort: „Seite 3 Angebot“/);
    assert.match(m.text, /595×842 pt/);
    assert.equal(m.files.length, 1);
    await p.close();
  });

test("PDF: the words can be selected, a link opens in Jeff", async () => {
  const p = await open("pdf");
  const line = p.locator(".rd-pdf-p").first().getByText("Seite 1 Angebot");
  const [t, r] = [await line.boundingBox(), await box(p, ".rd-pdf-p")];
  near([t!.x - r.x, t!.width], [(72 * r.w) / 595, (178 * r.w) / 595], 14, "the text lies on its picture");
  await line.dblclick({ position: { x: 5, y: 5 } });
  assert.equal(await p.evaluate(() => getSelection()!.toString().trim()), "Seite");
  await p.locator(".rd-pdf-a").click();
  assert.equal(await p.evaluate(() => (window as unknown as { link: string }).link), "https://example.com/pdf");
  await p.close();
});

test("HTML: sealed as before, the picture comes from the app without the frame on it", async () => {
  const p = await open("html");
  assert.equal(await p.locator(".rd-doc-html").getAttribute("sandbox"), "");
  await button(p).click();
  await p.waitForTimeout(150); // Chrome learns in the next frame that the layer lies over the sealed page
  const r = await box(p, ".rd-doc-html");
  await drag(p, [r.x + 20, r.y + 30], [r.x + 220, r.y + 130]);
  await shot(p, "html");
  await p.locator(".rd-qpop input").fill("Titel kürzer");
  await p.keyboard.press("Meta+Enter");
  const [m] = await sent(p);
  assert.deepEqual(place(m.text), [200, 100, 20, 30]);
  assert.match(m.text, /des sichtbaren Ausschnitts der Vorschau/);
  const shots = (await p.evaluate(() => (window as unknown as { shots: unknown[] }).shots)) as { r: { x: number; y: number; width: number; height: number }; clear: boolean }[];
  assert.deepEqual(shots.map((s) => [Math.round(s.r.x - r.x), Math.round(s.r.y - r.y), s.r.width, s.r.height, s.clear]), [[20, 30, 200, 100, true]]);
  assert.equal(await p.title(), "Markieren", "no script of the file ran");
  await p.close();
});

test("Esc: first the note, then the mode; a click alone marks nothing; without a composer no button", async () => {
  const p = await open("bild", { width: 955 });
  await p.keyboard.press("Meta+d");
  await p.locator(".rd-mark").waitFor();
  const r = await box(p, ".rd-doc-media img");
  await p.mouse.click(r.x + 50, r.y + 50);
  assert.equal(await p.locator(".rd-qpop, .rd-mark-f:not(.out)").count(), 0);
  await drag(p, [r.x + 10, r.y + 10], [r.x + 100, r.y + 80]);
  await p.keyboard.press("Escape");
  await p.locator(".rd-qpop").waitFor({ state: "detached" });
  await p.locator(".rd-mark-f").waitFor({ state: "detached" });
  assert.equal(await p.locator(".rd-mark").count(), 1);
  await p.keyboard.press("Meta+d");
  await p.locator(".rd-mark").waitFor({ state: "detached" });
  await p.close();
  const none = await open("bild", { q: "&composer=0" });
  assert.equal(await button(none).count(), 0);
  await none.close();
});
