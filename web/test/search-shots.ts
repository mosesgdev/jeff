// The navbar's search field, headless Chrome (never a window on screen): with a launcher (⌘Space) and after ⌘J (the
// cursor in Jeff's text field), 1440 and 955px, light and dark. Read-only: non-GET requests are answered here.
// Run: JEFF_URL=http://127.0.0.1:5173 OUT=dir node web/test/search-shots.ts
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "search-shots";
mkdirSync(OUT, { recursive: true });
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const fails: string[] = [];
await Promise.all(
  [1440, 955].flatMap((w) =>
    ["light", "dark"].map(async (theme) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, colorScheme: theme as "light" });
      await ctx.addInitScript(() => {
        try { localStorage.setItem("jeff.nav", "top"); } catch {}
        const off = () => () => {}, no = async () => {};
        (window as any).jeffShell = { kind: "electron", notify: no, setTheme: no, setNav: no, onKey: (fn: (k: string) => void) => (((window as any).keys ??= []).push(fn), () => {}), onOpen: off, onNotifyOpen: off, launcher: { status: async () => ({ shortcut: "⌘Space" }), open: async () => true }, browser: { list: async () => ({ active: null, tabs: [] }), setBounds: no, onState: off, onNotice: off } };
      });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => fails.push(`${w}-${theme}: ${e.message}`));
      await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
      await page.goto(BASE + "#eingang");
      await page.evaluate(([dark, keys]) => new Promise<void>((res) => {
        const r = indexedDB.open("jeff-app", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          const base = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
          const tx = r.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify(Object.fromEntries((keys as string[]).map((k) => [k, base]))), "settings");
          tx.oncomplete = () => res();
        };
      }), [theme === "dark", ["global", ...cfg.areas.map((a) => a.id)]] as [boolean, string[]]);
      await page.reload();
      await page.waitForSelector(".tb-search");
      await page.waitForTimeout(2000);
      await page.screenshot({ path: join(OUT, `${w}-${theme}-1-suchfeld.png`) });
      await page.evaluate(() => (window as any).keys.forEach((f: (k: string) => void) => f("j")));
      await page.waitForTimeout(1500);
      const ok = await page.evaluate(() => !!document.activeElement?.matches(".rd-cw textarea") && document.documentElement.scrollWidth <= innerWidth);
      if (!ok) fails.push(`${w}-${theme}: no cursor or overflow`);
      await page.screenshot({ path: join(OUT, `${w}-${theme}-2-cmd-j.png`) });
      await ctx.close();
    }),
  ),
);
await browser.close();
console.log(JSON.stringify({ fails }));
