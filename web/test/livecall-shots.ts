// Headless shots of sharing the screen in a GPT Live call, in the real app (built, web/dist) with the live server's data
// read only (writes are answered here) and a made-up call (livecall/fake.ts). Navbar on top, 1440, 1100 and 955 px,
// light and dark. Run after `pnpm build`: OUT=<dir> node web/test/livecall-shots.ts (needs Google Chrome and the server).
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { fakeLive } from "./livecall/fake.ts";

const OUT = process.env.OUT ?? "livecall-shots";
const API = process.env.JEFF_URL ?? "http://127.0.0.1:4410";
const DIST = join(import.meta.dirname, "../dist");
const TYPE: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
mkdirSync(OUT, { recursive: true });
const giveUp = setTimeout(() => (console.log("FEHLER: nach 60 s abgebrochen"), process.exit(1)), 60_000);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
const problems: string[] = [];

async function combo(width: number, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await ctx.route(API + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith("/api/")) return r.request().method() === "GET" ? r.continue() : r.fulfill({ json: {} });
    const f = join(DIST, u.pathname);
    const file = u.pathname !== "/" && existsSync(f) ? f : join(DIST, "index.html");
    return r.fulfill({ body: readFileSync(file), contentType: TYPE[extname(file)] ?? "application/octet-stream" });
  });
  await ctx.addInitScript(fakeLive, { answer: "video" });
  await ctx.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  const p = await ctx.newPage();
  await p.goto(API + "/#jeff");
  // Light or dark lives in IndexedDB on the device (Aussehen, look.ts), as in ux-tour/tour.ts.
  await p.evaluate(
    (dark) =>
      new Promise<void>((ok) => {
        const r = indexedDB.open("jeff-app", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          const look = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
          const tx = r.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify({ global: look }), "settings");
          tx.oncomplete = () => ok();
        };
      }),
    dark,
  );
  await p.reload();
  await p.waitForSelector("header.tb", { timeout: 20_000 });
  const btn = p.locator(".rd-livebtn").first();
  await btn.waitFor({ timeout: 20_000 });
  if (await p.locator(".rd-rail").count()) problems.push(`${width}: .rd-rail ist da`);
  const emit = (e: object) => p.evaluate((x) => (window as any).live.emit(x), e);
  const shot = async (name: string) => {
    await p.mouse.move(2, 400);
    await p.waitForTimeout(350);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${width} ${name}: läuft seitlich über`);
    await p.screenshot({ path: `${OUT}/${name}-${width}-${dark ? "dunkel" : "hell"}.png` });
  };
  await btn.click();
  await p.waitForSelector(".rd-live .share");
  await emit({ type: "session.input_transcript.delta", delta: "Schau mal auf meinen Bildschirm." });
  await emit({ type: "session.output_transcript.delta", delta: "Gern, teil ihn einfach mit mir." });
  await shot("aus");
  await p.click(".rd-live .share");
  await p.waitForSelector(".rd-live .share.on");
  await shot("teilt");
  await p.click(".rd-live .share");
  await p.evaluate(() => ((window as any).live.pick = "system"));
  await p.click(".rd-live .share");
  await p.waitForSelector(".rd-live-n");
  await shot("abgelehnt");
  await emit({ type: "error", error: { message: "Die Verbindung zu GPT Live ist abgerissen." } });
  await p.waitForSelector(".rd-live.error");
  await shot("fehler");
}
const widths = [1440, 1100, 955];
for (const dark of [false, true]) await Promise.all(widths.map((w) => combo(w, dark)));
clearTimeout(giveUp);
console.log(problems.length ? "Probleme:\n" + problems.join("\n") : "ok " + OUT);
// Closing would wait for the open live streams (/api/live) for ever; Playwright ends the browser with the process.
process.exit(problems.length ? 1 : 0);
