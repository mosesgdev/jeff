// The narrow session list beside an open session holds still (headless Chrome, never a window on screen;
// DESIGN.md "Sessionliste: Ordnung"): opening three sessions one after another and a live update elsewhere
// change neither the order of the rows nor the scroll position, the list is never mounted again and its
// arrival animation does not replay. A new session comes in at the top of its group, a gone one leaves
// without moving the rest; closing the split view and opening it again sorts anew.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise). NARROW_SHOTS=<dir> saves screenshots.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
const shots = process.env.NARROW_SHOTS;

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/narrow", cacheDir: import.meta.dirname + "/../../node_modules/.vite-narrow-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type Snap = { order: string[]; scrollTop: number; mounts: number; same: boolean; rises: number };
const snap = (page: Page): Promise<Snap> =>
  page.evaluate(() => {
    const W = window as unknown as { __nl: Element; __mounts: number };
    const l = document.querySelector(".rd-split-l")!;
    const nl = document.querySelector(".nl")!;
    return {
      order: [...document.querySelectorAll(".nl .nl-row")].map((r) => (r as HTMLElement).dataset.id!),
      scrollTop: Math.round(document.querySelector(".nl-scroll")!.scrollTop),
      mounts: W.__mounts,
      same: nl === W.__nl,
      // arrival animations running in the list (rise, blur, slide), not the ring of a running session
      rises: document.getAnimations().filter((a) => l.contains((a.effect as KeyframeEffect).target as Node) && /rd-(rise|slide)/.test((a as CSSAnimation).animationName ?? "")).length,
    };
  });
const call = (page: Page, fn: string, ...args: string[]) => page.evaluate(({ fn, args }) => (window as unknown as Record<string, (...a: string[]) => void>)[fn](...args), { fn, args });

async function setup(query = "") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.goto(url + query);
  await page.waitForFunction(() => "open" in window);
  await call(page, "open", "s35");
  await page.locator(".nl").waitFor();
  await page.waitForTimeout(1000); // the page's own arrival is over
  await page.evaluate(() => {
    const W = window as unknown as { __nl: Element; __mounts: number };
    W.__nl = document.querySelector(".nl")!;
    W.__mounts = 0;
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element && (n.matches(".nl") || n.querySelector(".nl"))) W.__mounts++;
    }).observe(document.body, { childList: true, subtree: true });
    const sc = document.querySelector(".nl-scroll")!;
    sc.scrollTop = 160;
  });
  return page;
}

async function walk(page: Page, label: string) {
  const s0 = await snap(page);
  const steps: { step: string; s: Snap }[] = [];
  // three different sessions, clicked in the list (rows on screen now, none of them the open one)
  const ids = await page.evaluate(() => {
    const sc = document.querySelector(".nl-scroll")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".nl .nl-row:not(.on)")].filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top > sc.top + 4 && b.bottom < sc.bottom - 4;
    }).map((r) => r.dataset.id!);
  });
  for (const id of [ids[1], ids[4], ids[7]]) {
    await page.locator(`.nl-row[data-id="${id}"] .nl-main`).click();
    await page.waitForTimeout(120);
    steps.push({ step: `öffnen ${id}`, s: await snap(page) });
    if (shots) await page.screenshot({ path: `${shots}/${label}-${steps.length}.png` });
  }
  // a live update of another session: it starts running now
  const other = s0.order.find((x) => !ids.slice(0, 8).includes(x) && x !== "s35")!;
  await call(page, "live", other);
  await page.waitForTimeout(120);
  steps.push({ step: `live ${other}`, s: await snap(page) });
  return { s0, steps };
}

test("opening sessions and a live update change neither order nor scroll; the list stays mounted", async () => {
  const page = await setup(process.env.NARROW_QUERY ?? "");
  const { s0, steps } = await walk(page, process.env.NARROW_LABEL ?? "nachher");
  for (const { step, s } of steps) console.log(`${step}: gleiche Reihenfolge=${JSON.stringify(s.order) === JSON.stringify(s0.order)} scrollTop=${s.scrollTop} (vorher ${s0.scrollTop}) neu gemountet=${s.mounts} Animationen=${s.rises}`);
  for (const { step, s } of steps) {
    assert.deepEqual(s.order, s0.order, step);
    assert.equal(s.scrollTop, s0.scrollTop, step);
    assert.equal(s.mounts, 0, step);
    assert.ok(s.same, step);
    assert.equal(s.rises, 0, step);
  }
  assert.ok(s0.scrollTop > 0, "the list scrolls");
  await page.close();
});

test("a new session comes in at the top of its group, a gone one leaves without moving the rest", async () => {
  const page = await setup();
  const s0 = await snap(page);
  const gone = s0.order[3];
  await call(page, "gone", gone);
  await page.waitForTimeout(80);
  assert.deepEqual((await snap(page)).order, s0.order.filter((x) => x !== gone));
  await call(page, "add", "x1", "jeff");
  await page.waitForTimeout(80);
  const order = await page.evaluate(() => [...document.querySelectorAll('.nl-g[aria-label="Jeff App"] .nl-row')].map((r) => (r as HTMLElement).dataset.id));
  assert.equal(order[0], "x1");
  assert.deepEqual((await snap(page)).order.filter((x) => x !== "x1"), s0.order.filter((x) => x !== gone));
  await page.close();
});

test("closing the split view and opening it again sorts anew", async () => {
  const page = await setup();
  const s0 = await snap(page);
  const last = s0.order[s0.order.length - 1];
  await call(page, "live", last);
  await page.waitForTimeout(80);
  assert.deepEqual((await snap(page)).order, s0.order, "held while open");
  await call(page, "close");
  await page.waitForTimeout(80);
  await call(page, "open", "s35");
  await page.locator(".nl").waitFor();
  const s1 = await snap(page);
  assert.notDeepEqual(s1.order, s0.order, "sorted again after the split view closed");
  await page.close();
});
