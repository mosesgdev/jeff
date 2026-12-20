// Headless screenshots of the session lists for a colour review (never a window on screen). Read-only: every
// non-GET request is answered locally. Run: JEFF_URL=… SHOTS_OUT=dir SHOTS_TAG=vorher node web/test/color-shots.ts
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "") + "/";
const API = (process.env.JEFF_API ?? BASE).replace(/\/$/, "") + "/";
const OUT = process.env.SHOTS_OUT ?? ".shots";
const TAG = process.env.SHOTS_TAG ?? "shot";
mkdirSync(OUT, { recursive: true });
const cfg = (await (await fetch(API + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(API + "api/sessions")).json()) as { sessions: { id: string; area: string | null; archived?: boolean; parent: string | null; updatedAt: number }[] };
const waitId = sessions.filter((s) => !s.archived && !s.parent && (s as { state?: string }).state === "replied").sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
const openId = sessions.filter((s) => !s.archived && !s.parent).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
for (const theme of ["light", "dark"] as const) {
  for (const [name, w, hash] of [["breit-1600", 1600, "jeff"], ["schmal-900", 900, "jeff"], ["seitenliste-1600", 1600, `session:${openId}`]] as const) {
    if (process.env.SHOTS_ONLY && !name.startsWith(process.env.SHOTS_ONLY)) continue;
    const ctx = await browser.newContext({ viewport: { width: w, height: 1000 }, colorScheme: theme, deviceScaleFactor: 2 });
    await ctx.addInitScript(() => {
      const off = () => () => {};
      (window as unknown as { jeffShell: unknown }).jeffShell = { kind: "electron", notify: async () => {}, onNotifyOpen: off, setBadge: async () => {}, setTheme: async () => {}, onKey: off, onOpen: off, browser: { list: async () => ({ active: null, tabs: [] }), open: async () => 1, activate: async () => {}, close: async () => {}, navigate: async () => {}, back: async () => {}, forward: async () => {}, reload: async () => {}, setBounds: async () => {}, agent: () => new Promise(() => {}), onState: off, onNotice: off } };
      try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "left"); } catch {}
    });
    const page = await ctx.newPage();
    // One finished session shown as waiting (only in this browser), so every state is on screen.
    await page.route("**/api/**", async (r) => {
      if (r.request().method() !== "GET") return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      const path = new URL(r.request().url()).pathname;
      // No live stream: the session list then comes from GET /api/sessions (lib/sessions.ts), where the mock applies.
      if (path === "/api/live") return r.fulfill({ status: 200, contentType: "text/event-stream", body: "retry: 600000\n\n" });
      if (path !== "/api/sessions") return r.continue();
      const res = await r.fetch();
      const j = (await res.json()) as { sessions: { id: string; state: string; parent: string | null; archived?: boolean; area: string | null }[] };
      const w = j.sessions.find((s) => s.id === waitId);
      if (w) w.state = "waiting";
      return r.fulfill({ response: res, json: j });
    });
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
    await page.goto(BASE + "#" + hash);
    await page.reload();
    await page.waitForSelector(".jh-row, .nl-row", { timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const file = join(OUT, `web-${TAG}-${name}-${theme}.png`);
    await page.screenshot({ path: file });
    console.log(file, await page.locator(".jh-s.need, .nl-mark.need").count());
    await ctx.close();
  }
}
await browser.close();
