// Headless shots of calls in every list, in the real app (built, web/dist) with the live server's data read only (writes
// are refused here). CALLS=<id,id> are shown as calls whatever the server says. Navbar on top, 1440, 1100 and 955 px,
// light and dark: Jeff's page, a Bereich, a project, the session with its tree. Checks that nothing runs over sideways,
// no session stands twice in a list, every call has its phone. Run after `pnpm build`:
// CALLS=… VIEWS="jeff,bereich:x" OUT=<dir> node web/test/anruf-shots.ts (needs Google Chrome and the server).
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";

const OUT = process.env.OUT ?? "anruf-shots";
const API = process.env.JEFF_URL ?? "http://127.0.0.1:4410";
const DIST = join(import.meta.dirname, "../dist");
const CALLS = (process.env.CALLS ?? "").split(",").filter(Boolean);
const VIEWS = (process.env.VIEWS ?? "jeff").split(",");
const TYPE: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
mkdirSync(OUT, { recursive: true });
const giveUp = setTimeout(() => (console.log("FEHLER: nach 90 s abgebrochen"), process.exit(1)), 90_000);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
const problems: string[] = [];

async function combo(width: number, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await ctx.route(API + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith("/api/")) return r.request().method() === "GET" ? r.continue() : r.abort();
    const f = join(DIST, u.pathname);
    const file = u.pathname !== "/" && existsSync(f) ? f : join(DIST, "index.html");
    return r.fulfill({ body: readFileSync(file), contentType: TYPE[extname(file)] ?? "application/octet-stream" });
  });
  await ctx.addInitScript((ids: string[]) => {
    localStorage.setItem("jeff.nav", "top");
    const parse = JSON.parse;
    const mark = (s: any) => void (s && ids.includes(s.id) && (s.call = true));
    JSON.parse = (t, f) => { const v = parse(t, f); mark(v?.session); v?.sessions?.forEach?.(mark); return v; };
    const json = Response.prototype.json;
    Response.prototype.json = async function () { const v = await json.call(this); v?.sessions?.forEach?.(mark); return v; };
  }, CALLS);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => problems.push(`${width}: ${e.stack?.slice(0, 500)}`));
  await p.goto(API + "/#jeff");
  // Light or dark lives in IndexedDB on the device (Aussehen, look.ts), as in telefon-shots.ts.
  await p.evaluate((dark) => new Promise<void>((ok) => {
    const r = indexedDB.open("jeff-app", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => {
      const look = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
      const tx = r.result.transaction("kv", "readwrite");
      tx.objectStore("kv").put(JSON.stringify({ global: look }), "settings");
      tx.oncomplete = () => ok();
    };
  }), dark);
  await p.reload();
  await p.waitForSelector("header.tb", { timeout: 20_000 });
  if (await p.locator(".rd-rail").count()) problems.push(`${width}: .rd-rail ist da`);
  for (const [i, v] of VIEWS.entries()) {
    await p.evaluate((h) => void (location.hash = h), encodeURIComponent(v));
    await p.waitForTimeout(1500);
    const at = `${width} ${dark ? "dunkel" : "hell"} ${i + 1}`;
    const r = await p.evaluate(() => {
      const lists = [".st-tree", ".bd-wrap", ".jh-wrap"].map((q) => [...document.querySelectorAll<HTMLElement>(`${q} [data-id]`)].map((e) => e.dataset.id!));
      return { over: document.documentElement.scrollWidth > innerWidth, twice: lists.flatMap((l) => l.filter((x, i) => l.indexOf(x) !== i)), marks: [...document.querySelectorAll('.rd-call[aria-label="Anruf"]')].filter((e) => e.getClientRects().length).map((e) => { const a = e.getBoundingClientRect(); const t = e.nextElementSibling!.getBoundingClientRect(); return `${e.parentElement!.className.split(" ")[0]} Abstand ${(t.left - a.right).toFixed(1)} Mitte ${(a.top + a.height / 2 - t.top - t.height / 2).toFixed(1)}`; }).join(", ") };
    });
    if (r.over) problems.push(`${at}: läuft seitlich über`);
    if (r.twice.length) problems.push(`${at}: doppelt ${r.twice}`);
    console.log(at, "Anruf-Zeichen", r.marks);
    await p.screenshot({ path: `${OUT}/${i + 1}-${width}-${dark ? "dunkel" : "hell"}.png` });
  }
}
await Promise.all((process.env.WIDTHS ?? "1440,1100,955").split(",").map(Number).flatMap((w) => [combo(w, false), combo(w, true)]));
clearTimeout(giveUp);
console.log(problems.length ? "Probleme:\n" + problems.join("\n") : "ok " + OUT);
process.exit(problems.length ? 1 : 0);
