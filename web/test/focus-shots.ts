// Fokusmodus screenshots (headless Chrome, never a window on screen): normal vs. focus, Bereich and session view,
// the navbar overlay from the left edge, light and dark, 1440 and 1100. Read-only: non-GET requests answer locally.
// Run: JEFF_URL=http://127.0.0.1:5183 OUT=dir node web/test/focus-shots.ts
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "focus-shots";
mkdirSync(OUT, { recursive: true });
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: { id: string; area: string | null; archived?: boolean; side?: boolean; state: string }[] };
const s = sessions.find((x) => !x.archived && !x.side && x.area && x.state !== "running")!;
const area = s.area!;
const fails: string[] = [];
const browser = await chromium.launch({ headless: true, channel: "chrome" });
for (const theme of ["light", "dark"] as const)
  for (const w of [1440, 1100]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: theme });
    await ctx.addInitScript(() => { try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "top"); } catch {} });
    const page = await ctx.newPage();
    // a POST on a session answers with the session as it is (the page takes that answer over), as in the UX-Rundgang
    await page.route("**/api/**", (r) => {
      if (r.request().method() === "GET") return r.continue();
      const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
      const x = m ? sessions.find((y) => y.id === decodeURIComponent(m[1])) : undefined;
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x ?? {}) });
    });
    page.on("pageerror", (e) => fails.push(`${theme}-${w}: ${(e.stack ?? e.message).split("\n").slice(0, 4).join(" | ")}`));
    await page.goto(BASE + "#eingang");
    await page.evaluate(
      ([dark, keys]) =>
        new Promise<void>((res) => {
          const r = indexedDB.open("jeff-app", 1);
          r.onupgradeneeded = () => r.result.createObjectStore("kv");
          r.onsuccess = () => {
            const base = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
            const tx = r.result.transaction("kv", "readwrite");
            tx.objectStore("kv").put(JSON.stringify(Object.fromEntries((keys as string[]).map((k) => [k, base]))), "settings");
            tx.oncomplete = () => res();
          };
        }),
      [theme === "dark", ["global", ...cfg.areas.map((a) => a.id)]] as [boolean, string[]],
    );
    const shot = (n: string) => page.screenshot({ path: join(OUT, `${w}-${theme}-${n}.png`) });
    const go = async (h: string) => (await page.evaluate((x) => (location.hash = x), h), await page.waitForTimeout(1200));
    await page.goto(BASE + `#bereich:${area}`);
    await page.reload();
    await page.waitForTimeout(2500);
    await shot("1-bereich-normal");
    await page.keyboard.press("Meta+Shift+F");
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({ focus: !!document.querySelector(".rd.focus"), rail: getComputedStyle(document.querySelector(".rd-rail, .tb")!).opacity, side: !!document.querySelector(".rd-withside > .rd-side") && getComputedStyle(document.querySelector(".rd-withside > .rd-side")!).display, hint: !!document.querySelector(".rd-focus-hint"), h: document.documentElement.scrollWidth > innerWidth }));
    if (!st.focus || st.rail !== "0" || (st.side && st.side !== "none") || st.h) fails.push(`${theme}-${w}: focus state ${JSON.stringify(st)}`);
    await shot("2-bereich-fokus" + (st.hint ? "-hinweis" : ""));
    await page.mouse.move(3, 450);
    await page.waitForTimeout(500);
    const ov = await page.evaluate(() => getComputedStyle(document.querySelector(".rd-rail, .tb")!).opacity);
    if (ov !== "1") fails.push(`${theme}-${w}: overlay opacity ${ov}`);
    await shot("3-bereich-fokus-nav-overlay");
    await page.mouse.move(w / 2, 450);
    await page.waitForTimeout(600);
    await go(`bereich:${area}|${encodeURIComponent(s.id)}`);
    await page.waitForTimeout(1500);
    await shot("4-session-fokus");
    await page.keyboard.press("Meta+Shift+F");
    await page.waitForTimeout(600);
    await shot("5-session-normal");
    // Esc leaves the mode only when no pane needs it
    await go(`bereich:${area}`);
    await page.keyboard.press("Meta+Shift+F");
    await page.waitForTimeout(400);
    await page.mouse.click(w / 2, 20);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    if (await page.evaluate(() => !!document.querySelector(".rd.focus"))) fails.push(`${theme}-${w}: Esc did not leave`);
    await ctx.close();
  }
await browser.close();
console.log(JSON.stringify({ session: s.id, area, fails }, null, 1));
