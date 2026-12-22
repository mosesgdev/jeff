// Watcher (Wächter) and background screenshots, headless Chrome: a session whose watcher waits ("Wächter läuft im
// Hintergrund", its stop asking first) and one a batch holds after its turn ("Arbeitet im Hintergrund", no "Denkt
// nach", no composer stop). Light and dark, 1440 and 1100 px, navbar on top. Read-only: GETs go to the server, the
// session list is a mock built from the real one, every other request answers locally (nothing is marked read).
// Run: JEFF_URL=http://127.0.0.1:5187 OUT=dir node web/test/waiter-shots.ts
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "waiter-shots";
mkdirSync(OUT, { recursive: true });
type W = { id: string; label: string; startedAt: number; server?: boolean; port?: number; wait?: boolean };
type S = { id: string; harness: string; state: string; archived?: boolean; area: string | null; heldByWorkers?: boolean; workers?: W[]; title: string };
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: S[] };
const now = Date.now();
const watch: W = { id: "proc_mock_w", label: "zsh ~/.hermes/cache/scratch/t3-update/watch.sh", startedAt: now - 70 * 60_000, wait: true };
const batch: W = { id: "proc_mock_b", label: "./run_batch.sh 010", startedAt: now - 12 * 60_000 };
const hermes = sessions.filter((s) => s.harness.startsWith("hermes") && !s.archived && s.area && s.state === "replied");
const [a, b] = [hermes[0], hermes[1]];
const cases: Record<string, S> = {
  waechter: { ...a, state: "replied", heldByWorkers: false, workers: [watch] },
  hintergrund: { ...b, state: "running", heldByWorkers: true, workers: [watch, batch] },
};
const list = sessions.map((s) => (s.id === a.id ? cases.waechter : s.id === b.id ? cases.hintergrund : s));
const fails: string[] = [];
const report: Record<string, unknown> = {};

const browser = await chromium.launch({ headless: true, channel: "chrome" });
for (const width of [1440, 1100])
  for (const theme of ["light", "dark"] as const) {
    const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: theme, deviceScaleFactor: 2 });
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("jeff.nav", "top");
      } catch {}
    });
    const page = await ctx.newPage();
    await page.route("**/api/**", (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === "/api/live") return r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ t: "session.list", sessions: list })}\n\n` });
      if (u.pathname === "/api/sessions" && r.request().method() === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: list, harnesses: [] }) });
      if (r.request().method() === "GET") return r.continue();
      return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    page.on("pageerror", (e) => fails.push(`${width} ${theme}: ${e.message}`));
    await page.goto(BASE);
    // The theme lives in the page's settings (IndexedDB), as in session-head-shots.ts.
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
      [theme === "dark", ["global", ...cfg.areas.map((x) => x.id)]] as [boolean, string[]],
    );
    await page.evaluate(() => (localStorage.setItem("jeff.nav", "top"), location.reload()));
    await page.waitForTimeout(1500);
    for (const [name, s] of Object.entries(cases)) {
      await page.goto(BASE + `#session:${encodeURIComponent(s.id)}`);
      await page.waitForSelector(".rd-ses-h", { timeout: 15000 });
      await page.waitForTimeout(2500);
      const chk = await page.evaluate(() => ({
        topbar: !!document.querySelector("header.tb"),
        rail: !!document.querySelector(".rd-rail"),
        denktNach: /Denkt nach/.test(document.querySelector(".rd-scr")?.textContent ?? ""),
        working: !!document.querySelector(".rd-scr .rd-working"),
        stop: !!document.querySelector(".rd-scomp [aria-label*='topp']"),
        wait: document.querySelector(".rd-ses-h .rd-wait")?.textContent ?? null,
        bg: document.querySelector(".rd-bgline")?.textContent ?? null,
        status: document.querySelector(".rd-ses-hi .rd-stl")?.textContent ?? null,
      }));
      report[`${name}-${width}-${theme}`] = chk;
      if (!chk.topbar || chk.rail) fails.push(`${name} ${width} ${theme}: navbar ${chk.topbar} rail ${chk.rail}`);
      if (chk.denktNach || chk.working) fails.push(`${name} ${width} ${theme}: "Denkt nach" shows`);
      if (!chk.wait) fails.push(`${name} ${width} ${theme}: no watcher badge`);
      if (name === "hintergrund" && !chk.bg) fails.push(`${width} ${theme}: no background line`);
      await page.screenshot({ path: join(OUT, `${name}-${width}-${theme}.png`) });
      if (name === "waechter" && width === 1440) {
        await page.click(".rd-ses-h .rd-wait .rd-srv-x");
        await page.waitForTimeout(250);
        report[`ask-${theme}`] = await page.evaluate(() => document.querySelector(".rd-ses-h .rd-wait")?.textContent);
        await page.screenshot({ path: join(OUT, `waechter-fragt-${theme}.png`), clip: { x: 700, y: 40, width: 740, height: 90 } });
        await page.keyboard.press("Escape");
      }
    }
    await ctx.close();
  }
await browser.close();
console.log(JSON.stringify({ report, fails }, null, 1));
if (fails.length) process.exit(1);
