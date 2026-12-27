// The status pill above the composer and the folded turns (DESIGN.md "Status-Pille", "Zwischenstände"), operated in
// the real layout with made-up data (web/test/pille/main.tsx), the navbar on top. Measured: the pill opens and closes
// while a turn runs, nothing in the chat moves when it comes or goes, the last message is never covered.
// Part of the deploy's gate (scripts/check.ts). Run: node --test web/test/pille.browser.test.ts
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
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/pille", cacheDir: import.meta.dirname + "/../../node_modules/.vite-pille-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function open(q: string, size = { width: 1100, height: 700 }, reduced = false): Promise<Page> {
  const page = await browser.newPage({ viewport: size, reducedMotion: reduced ? "reduce" : "no-preference" });
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e) => assert.fail(e.message));
  await page.goto(url + "?" + q);
  await page.waitForSelector(".rd-chat .rd-rich, .rd-chat p");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [!!document.querySelector("header.tb"), !!document.querySelector(".rd-rail")]), [true, false], "navbar on top, no rail");
  return page;
}
const pill = (p: Page) => p.locator(".rd-spill-b");
const card = (p: Page) => p.locator(".rd-spill-card");
const push = (p: Page, e: unknown) => p.evaluate((e) => (window as unknown as { push: (e: unknown) => void }).push(e), e);
const state = (p: Page, state: string) => p.evaluate((state) => { const w = window as unknown as { push: (e: unknown) => void; summary: (o: object) => unknown; list: (s: string) => void }; w.push({ type: "session", session: w.summary({ state }) }); w.list(state === "done" ? "replied" : state); }, state);
/** Where everything in the chat and the composer stands. */
const places = (p: Page) => p.evaluate(() => [...document.querySelectorAll(".rd-chat > *, .rd-scomp")].map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10));

/** The same places, half a pixel of rounding aside. */
const same = (a: number[], b: number[], what: string) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.5), `${what}: ${a} | ${b}`);

test("one pill for a running turn, opened and closed in place while it runs", async () => {
  const p = await open("s=alles&long=1");
  assert.equal(await p.locator(".rd-spill").count(), 1);
  assert.match((await pill(p).innerText()).replace(/\s+/g, " "), /Arbeite im Terminal.* \+3/);
  const before = await places(p);
  await pill(p).click();
  await card(p).waitFor();
  same(await places(p), before, "the details lie over the chat");
  assert.equal(await p.locator(".rd-spill-t").innerText(), "1:12", "the turn's time (the page's clock stands still)");
  assert.match(await card(p).innerText(), /Tests für die Wochenansicht schreiben\s+7:0\d/);
  await card(p).getByRole("button", { name: "Zurückziehen" }).click();
  assert.ok((await p.evaluate(() => (window as unknown as { sent: string[] }).sent.join())).includes("pille"), "the queued message is withdrawn");
  await p.keyboard.press("Escape");
  await card(p).waitFor({ state: "detached" });
  await pill(p).click();
  await card(p).getByRole("button", { name: /Tests für die Wochenansicht/ }).click();
  assert.deepEqual(await p.evaluate(() => (window as unknown as { opened: string[] }).opened), ["t3~k1"], "a waiting Unter-Session opens");
  assert.equal(await p.getByRole("button", { name: /stoppen|anhalten|Stopp/i }).count(), 1, "one stop, at the composer");
  await p.close();
});

for (const height of [700, 900])
  test(`coming and going moves nothing and covers nothing (${height}px high)`, async () => {
    const p = await open("s=rest&long=1", { width: 1100, height });
    assert.equal(await p.locator(".rd-spill").count(), 0, "nothing goes on: no pill");
    const before = await places(p);
    await push(p, { type: "item", item: { id: "q9", kind: "queued", run: "r9", text: "Und dann?", position: 1, status: "queued", at: 1 } });
    await pill(p).waitFor();
    same(await places(p), before, "it comes");
    const gap = await p.evaluate(() => {
      const chat = document.querySelector(".rd-chat")!.getBoundingClientRect();
      const b = document.querySelector(".rd-spill-b")!.getBoundingClientRect();
      const comp = document.querySelector(".rd-scomp")!.getBoundingClientRect();
      return [b.top - chat.bottom, comp.top - b.bottom];
    });
    assert.ok(gap[0] >= 0 && gap[1] >= 0, `clear of the last message and the composer: ${gap}`);
    await push(p, { type: "item", item: { id: "q9", kind: "queued", run: "r9", text: "Und dann?", position: 1, status: "gone", at: 1 } });
    await p.locator(".rd-spill").waitFor({ state: "detached" });
    same(await places(p), before, "it goes");
    await p.close();
  });

/** Scrolls the chat like Alex does (wheel first, so it lets go of the end), `up` px above its end. */
const above = async (p: Page, up: number) => {
  await p.locator(".rd-scr").hover();
  if (up) await p.mouse.wheel(0, -2);
  await p.evaluate((up) => { const s = document.querySelector(".rd-scr")!; s.scrollTop = s.scrollHeight - s.clientHeight - up; }, up);
  await p.waitForTimeout(120);
};
/** px between the chat's visible lower edge and the top of what stands in the strip; negative = it covers the chat. */
const clear = (p: Page): Promise<Record<string, number>> => p.evaluate(() => {
  const end = document.querySelector(".rd-scr")!.getBoundingClientRect().bottom;
  return Object.fromEntries([".rd-spill-b", ".rd-jump", ".rd-scomp"].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e).map(([s, e]) => [s, Math.round((e as Element).getBoundingClientRect().top - end)]));
});
const openPane = async (p: Page) => {
  await p.getByRole("button", { name: /Nebenbereich|Unter-Session/ }).first().click();
  await p.locator(".rd-pane:not([hidden])").waitFor();
  await p.waitForTimeout(500);
};
const toEnd = (p: Page) => p.evaluate(() => { const s = document.querySelector(".rd-scr")!; return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); });

for (const width of [1440, 1100, 955])
  for (const pane of [false, true])
    test(`the chat ends above the pill in every scroll position (${width}px${pane ? ", Nebenbereich open" : ""})`, async () => {
      const p = await open("s=alles&long=1&file=1", { width, height: 700 });
      if (pane) await openPane(p);
      await p.locator(".rd-chat").getByText("bericht.csv").first().waitFor();
      for (const up of [0, 20, 44, 100, 600]) {
        await above(p, up);
        const c = await clear(p);
        assert.equal(".rd-jump" in c, up > 240, `the way back at ${up}px`);
        for (const [what, px] of Object.entries(c)) assert.ok(px >= 0, `${up}px above the end: ${what} covers ${-px}px of the chat`);
      }
      await p.close();
    });

test("the space under the last line stays 44px, and at the end nothing of it fades", async () => {
  const p = await open("s=alles&long=1&file=1");
  const m = () => p.evaluate(() => {
    const s = document.querySelector(".rd-scr")!;
    return [Math.round(document.querySelector(".rd-scomp")!.getBoundingClientRect().top - document.querySelector(".rd-chat")!.getBoundingClientRect().bottom), getComputedStyle(s).getPropertyValue("--end-fade").trim()];
  });
  assert.deepEqual(await m(), [44, "0px"]);
  await above(p, 60);
  assert.equal((await m())[1], "24px", "scrolled up it fades out above the pill");
  await p.close();
});

test("a taller composer (lines, a file) keeps the chat at its end and off the pill", async () => {
  const p = await open("s=alles&long=1&file=1");
  const area = p.locator(".rd-scomp textarea, .rd-scomp [contenteditable]").first();
  const h0 = (await p.locator(".rd-scomp").boundingBox())!.height;
  await area.click();
  await p.keyboard.insertText("Zeile eins\nZeile zwei\nZeile drei\nZeile vier");
  await p.waitForTimeout(200);
  const h1 = (await p.locator(".rd-scomp").boundingBox())!.height;
  assert.ok(h1 > h0 + 30, `grew: ${h0} → ${h1}`);
  assert.equal(await toEnd(p), 0, "lines: still at the end");
  await p.locator('.rd-ses-c input[type="file"]').setInputFiles({ name: "plan.csv", mimeType: "text/csv", buffer: Buffer.from("a;b") });
  await p.locator(".rd-achip").first().waitFor();
  await p.waitForTimeout(200);
  assert.equal(await toEnd(p), 0, "file: still at the end");
  for (const up of [0, 44, 600]) {
    await above(p, up);
    assert.equal(await p.evaluate(() => { const b = document.querySelector(".rd-spill-b")!.getBoundingClientRect(); const j = document.querySelector(".rd-jump")?.getBoundingClientRect(); return !j || (Math.abs(b.top - j.top) < 0.5 && b.height === j.height); }), true, "pill and way back on one line");
    for (const [what, px] of Object.entries(await clear(p))) assert.ok(px >= 0, `${up}px: ${what} ${px}`);
  }
  await p.close();
});

test("who stands at the end stays there when content comes late; who scrolled up is left alone", async () => {
  const p = await open("s=alles&long=1&file=1");
  const late = (h: number) => p.evaluate((h) => { const d = document.createElement("div"); d.style.height = h + "px"; [...document.querySelectorAll(".rd-chat [data-message-id]")].at(-1)!.append(d); }, h);
  await push(p, { type: "item", item: { id: "neu", kind: "assistant", text: "Fertig.\n\nMEDIA:/w/muster/liste.csv\n", at: Date.now() } });
  await p.locator(".rd-chat").getByText("liste.csv").first().waitFor();
  await p.waitForTimeout(200);
  assert.equal(await toEnd(p), 0, "a file row after the answer");
  await late(180);
  await p.waitForTimeout(200);
  assert.equal(await toEnd(p), 0, "a picture that loads late");
  // a sideways or a downward swipe at the end is no scrolling up
  await p.locator(".rd-scr").hover();
  await p.mouse.wheel(30, 0);
  await p.mouse.wheel(0, 40);
  await p.mouse.wheel(30, 0);
  await p.waitForTimeout(100);
  await late(90);
  await p.waitForTimeout(200);
  assert.equal(await toEnd(p), 0, "after a sideways swipe");
  await above(p, 300);
  const top = await p.evaluate(() => document.querySelector(".rd-scr")!.scrollTop);
  await late(120);
  await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => document.querySelector(".rd-scr")!.scrollTop), top, "scrolled up: nothing pulls");
  await p.getByRole("button", { name: "Zur neuesten Nachricht" }).click();
  await p.waitForFunction(() => { const s = document.querySelector(".rd-scr")!; return s.scrollHeight - s.scrollTop - s.clientHeight < 1; });
  await late(50);
  await p.waitForTimeout(200);
  assert.equal(await toEnd(p), 0, "back at the end it follows again");
  await p.close();
});

test("leaving and coming back: where Alex stood, at the end or in the middle", async () => {
  const p = await open("s=alles&long=1&file=1");
  const back = async () => {
    for (const on of [false, true]) {
      await p.evaluate((on) => (window as unknown as { show: (on: boolean) => void }).show(on), on);
      await p.waitForTimeout(400);
    }
    return toEnd(p);
  };
  assert.equal(await back(), 0);
  await above(p, 500);
  const was = await toEnd(p);
  assert.ok(Math.abs((await back()) - was) <= 1, "the same place in the middle");
  await p.close();
});

test("reduced motion keeps the soft edge above the pill and drops it at the end", async () => {
  const p = await open("s=alles&long=1&file=1", undefined, true);
  const fade = () => p.evaluate(() => getComputedStyle(document.querySelector(".rd-scr")!).getPropertyValue("--end-fade").trim());
  assert.equal(await fade(), "0px");
  await above(p, 60);
  assert.equal(await fade(), "24px");
  await p.close();
});

test("the pill ends with the turn and takes its open details along", async () => {
  const p = await open("s=run");
  await pill(p).click();
  await card(p).waitFor();
  await push(p, { type: "item", item: { id: "fertig", kind: "tool", name: "Befehl", input: "x", status: "done", at: Date.now() } });
  await state(p, "done");
  await p.locator(".rd-spill").waitFor({ state: "detached" });
  await p.close();
});

test("limit and branch only from the data, the reset time as named", async () => {
  const p = await open("s=limit");
  assert.equal((await p.locator(".rd-spill-w").innerText()).trim(), "Limit erreicht · Reset 23:30");
  await p.close();
  const b = await open("s=branch");
  assert.equal((await b.locator(".rd-spill-w").innerText()).trim(), "Branch gewechselt");
  await pill(b).click();
  await b.getByRole("button", { name: "Ausblenden" }).click();
  await b.locator(".rd-spill").waitFor({ state: "detached" });
  await b.reload();
  await b.waitForSelector(".rd-chat p");
  await b.waitForTimeout(500);
  assert.equal(await b.locator(".rd-spill").count(), 0, "seen stays seen");
  await b.close();
});

for (const width of [1440, 1100, 955])
  test(`the pill stays inside the text column at ${width}px, details too`, async () => {
    const p = await open("s=alles&long=1", { width, height: 700 }, true);
    await pill(p).click();
    await card(p).waitFor();
    const bad = await p.evaluate(() => {
      const lane = document.querySelector(".rd-dock")!.getBoundingClientRect();
      const head = document.querySelector(".rd-ses-h")!.getBoundingClientRect();
      return [".rd-spill-b", ".rd-spill-card"].filter((s) => {
        const r = document.querySelector(s)!.getBoundingClientRect();
        return r.left < lane.left - 0.5 || r.right > lane.right + 0.5 || r.top < head.bottom;
      });
    });
    assert.deepEqual(bad, []);
    const same = await p.evaluate(() => [".rd-chat", ".rd-dock", ".rd-scomp"].map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().left)));
    assert.ok(new Set(same).size === 1, `one left edge: ${same}`);
    await p.close();
  });

test("a finished turn: time and Zwischenstände, the whole text on a click, tools one level down", async () => {
  const p = await open("s=rest");
  const sum = p.locator(".rd-tr8.sum").first();
  assert.match((await sum.innerText()).replace(/\s+/g, " "), /^2:42 gearbeitet · 3 Zwischenstände Fehler/);
  await sum.locator("button").first().click();
  assert.equal(await p.locator(".rd-upd").count(), 3);
  assert.match(await p.locator(".rd-upd").nth(1).innerText(), /^\d\d:\d\d\s+Gefunden: Jede Taste lädt alle Termine neu\.$/);
  await p.locator(".rd-upd-h").nth(1).click();
  assert.match(await p.locator(".rd-upd-b").innerText(), /1\.200 Zeilen/);
  assert.equal(await p.getByText("pnpm test kalender").count(), 0);
  await p.locator(".rd-tr8.deep button").first().click();
  await p.getByText("pnpm test kalender").waitFor();
  await p.close();
});
