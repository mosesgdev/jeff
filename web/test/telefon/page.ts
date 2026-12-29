// What both suites of the phone with Jeff share (telefon.browser.test.ts, gespraech.browser.test.ts): the page of
// main.tsx in a headless Chrome and small helpers. Each suite calls `serve` with a name of its own for Vite's cache.
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "../end.ts";
import { fakeLive } from "../livecall/fake.ts";

let vite: ViteDevServer;
export let browser: Browser;
export let url = "";
export function serve(name: string) {
  before(async () => {
    vite = await createServer({ configFile: false, root: import.meta.dirname, publicDir: import.meta.dirname + "/../../public", cacheDir: `${import.meta.dirname}/../../../node_modules/.vite-${name}-test`, plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
    await vite.listen();
    url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  });
  after(async () => {
    await endBrowser(browser);
    await vite?.close();
  });
}

export const BAR = "section.rd-live";
export async function open(view = "heute", o: { width?: number; height?: number; answer?: string; touch?: boolean } = {}) {
  const p = await browser.newPage({ viewport: { width: o.width ?? 1440, height: o.height ?? 800 }, hasTouch: !!o.touch });
  await p.addInitScript(fakeLive, { answer: o.answer ?? "video" });
  await p.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await p.goto(url + "#" + encodeURIComponent(view));
  await p.waitForSelector("header.tb", { timeout: 20_000 });
  return p;
}
export const phone = (p: Page) => p.locator("header.tb").getByRole("button", { name: "Jeff anrufen" });
export async function start(p: Page) {
  await phone(p).click();
  await p.waitForSelector(BAR + ".listening");
}
export const go = async (p: Page, v: string) => {
  await p.evaluate((h) => void (location.hash = encodeURIComponent(h)), v);
  await p.waitForFunction((h) => decodeURIComponent(location.hash.slice(1)) === h, v);
  await p.waitForTimeout(250);
};
export const at = (p: Page) => p.evaluate(() => decodeURIComponent(location.hash.slice(1)));
export const live = (p: Page, f: string) => p.evaluate(`(() => { const L = window.live; return ${f}; })()`) as Promise<any>;
export const posts = (p: Page, path: string) => p.evaluate((x) => (window as any).posts.filter((q: any) => q.path === x).map((q: any) => q.body), path) as Promise<any[]>;
let n = 0;
export const say = (p: Page, text: string) => live(p, `(L.emit({ type: "session.input_transcript.delta", delta: ${JSON.stringify(text)} }), L.emit({ type: "session.delegation.created", delegation: { id: "d${++n}" } }))`);
export const answers = (p: Page) => live(p, "L.sent.filter((e) => e.type === 'session.commentary.append').map((e) => e.content)");
/** The bar is there once, in the window, over nothing: the page starts under it. */
export async function bar(p: Page, where: string) {
  assert.equal(await p.locator(BAR).count(), 1, `${where}: eine Anzeige`);
  const b = await p.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    const st = document.querySelector("main.rd-stage")!.getBoundingClientRect();
    const end = document.querySelector(s + ' [aria-label="Auflegen"]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(end.x + end.width / 2, end.y + end.height / 2);
    return { l: r.left, r: innerWidth - r.right, gap: st.top - r.bottom, hit: !!hit?.closest('[aria-label="Auflegen"]'), wide: document.documentElement.scrollWidth > innerWidth };
  }, BAR);
  assert.ok(b.l >= 0 && b.r >= 0 && b.gap >= 0 && b.hit && !b.wide, `${where}: ${JSON.stringify(b)}`);
}
