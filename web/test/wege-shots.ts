// Headless shots of the ways in a Bereich (Alex, 29 Dec) in the real app (built, web/dist) with the live server's data
// read only (writes are answered here): "Bereich wählen" with its coordinators, a coordinator beside the list, the
// session's head and its Artefakte. Navbar on top, 1440, 1100 and 955 px, light and dark.
// Run after `pnpm build`: OUT=<dir> node web/test/wege-shots.ts (needs Google Chrome and the server).
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";

const OUT = process.env.OUT ?? "wege-shots";
const API = process.env.JEFF_URL ?? "http://127.0.0.1:4410";
const DIST = join(import.meta.dirname, "../dist");
const TYPE: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
mkdirSync(OUT, { recursive: true });
const giveUp = setTimeout(() => (console.log("FEHLER: nach 75 s abgebrochen"), process.exit(1)), 75_000);
const get = async (p: string) => (await fetch(API + p)).json() as Promise<any>;
const problems: string[] = [];

// A project with its coordinator on, a session of another project beside it, a session with artifacts of its own.
const areas = (await get("/api/config")).areas.map((a: any) => a.id) as string[];
const { sessions } = await get("/api/sessions");
const projects = (await Promise.all(areas.map((a) => get(`/api/projects?area=${a}`)))).flatMap((d) => d.projects as any[]);
const co = projects.filter((p) => p.coordinator && !p.closed);
const top = sessions.filter((s: any) => !s.archived && !s.side && !s.coordinator && s.area);
const here = co.find((p) => top.some((s: any) => s.area === p.area && s.project && s.project !== p.id)) ?? co[0];
const from = top.find((s: any) => s.area === here.area && s.project && s.project !== here.id) ?? top[0];
let arts: any[] = [];
for (const p of projects) {
  arts = (await get(`/api/projects/artifacts?area=${p.area}&project=${p.id}`)).artifacts;
  if (arts.some((a) => top.some((s: any) => s.id === a.session))) break;
}
const own = arts.find((a) => top.some((s: any) => s.id === a.session))?.session as string | undefined;
const ownArea = sessions.find((s: any) => s.id === own)?.area;

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
async function combo(width: number, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await ctx.route(API + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/api/projects/artifacts/session") return r.fulfill({ json: { artifacts: arts.filter((a) => a.session === u.searchParams.get("id")) } });
    if (u.pathname.startsWith("/api/")) return r.request().method() === "GET" ? r.continue() : r.fulfill({ json: sessions.find((s: any) => decodeURIComponent(u.pathname).startsWith(`/api/sessions/${s.id}/`)) ?? {} });
    const f = join(DIST, u.pathname);
    const file = u.pathname !== "/" && existsSync(f) ? f : join(DIST, "index.html");
    return r.fulfill({ body: readFileSync(file), contentType: TYPE[extname(file)] ?? "application/octet-stream" });
  });
  await ctx.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  const p = await ctx.newPage();
  p.setDefaultTimeout(15_000);
  p.on("pageerror", (e) => problems.push(`${width}: ${e.stack?.slice(0, 400)}`));
  await p.goto(API + "/#heute");
  await p.evaluate(
    (dark) =>
      new Promise<void>((ok) => {
        const r = indexedDB.open("jeff-app", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          const look = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
          const all = Object.fromEntries(["global", ...["immo"]].map((k) => [k, look]));
          const tx = r.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify(all), "settings");
          tx.oncomplete = () => ok();
        };
      }),
    dark,
  );
  const go = async (v: string) => (await p.evaluate((h) => void (location.hash = "#" + encodeURIComponent(h)), v), await p.waitForTimeout(1300));
  await p.reload();
  await p.waitForSelector("header.tb");
  if (await p.locator(".rd-rail").count()) problems.push(`${width}: .rd-rail ist da`);
  const shot = async (name: string, move = true) => {
    if (move) await p.mouse.move(2, 400);
    await p.waitForTimeout(350);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${width} ${name}: läuft seitlich über`);
    await p.screenshot({ path: `${OUT}/${name}-${width}-${dark ? "dunkel" : "hell"}.png` });
  };
  await go(`bereich:${from.area}|${from.id}`);
  await shot("1-session");
  await p.locator(".tb-sel").click();
  await shot("2-menue");
  const row = p.locator(".tb-co").nth(co.indexOf(here));
  await p.getByRole("menuitem", { name: new RegExp(`^Koordinator ${here.name.replace(/[^\w ]/g, ".")},`) }).click().catch(() => row.click());
  await p.waitForTimeout(1300);
  await shot("3-koordinator");
  if (own) {
    await go(`bereich:${ownArea}|${own}`);
    await p.locator(".nb-toggle").click();
    await p.getByRole("tab", { name: /^Artefakte, / }).click();
    await shot("4-artefakte");
  }
  await ctx.close();
}
await Promise.all([1440, 1100, 955].flatMap((w) => [false, true].map((d) => combo(w, d).catch((e) => problems.push(`${w} ${d}: ${e}`)))));
clearTimeout(giveUp);
console.log(problems.length ? problems.join("\n") : `ok, Session mit Artefakten: ${own ? "ja" : "keine gefunden"}`);
process.exit(problems.length ? 1 : 0);
