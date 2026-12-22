// "Spalten trennt Fläche, keine Linie" (DESIGN.md): a Bereich with an open session, headless Chrome (never a window on
// screen). Light and dark, 1440 and 1100, a Bereich with a background in Solide and Glas, and the session beside a
// browser pane. Transitions are switched off for the capture (the ground fades over 0.45s and would give half-light
// dark shots). Measures with getBoundingClientRect: no coloured vertical line in .rd-split, the heads' centre lines,
// the composers' bottom edges, equal left/right insets. Read-only: non-GET requests answer locally.
// Run: JEFF_URL=http://127.0.0.1:5297 OUT=dir [SESSION=id] node web/test/spalten-shots.ts
import { chromium, type Page } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5197").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "spalten-shots";
mkdirSync(OUT, { recursive: true });
type S = { id: string; area: string | null; archived?: boolean; side?: boolean; state: string; harness: string };
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: S[] };
const ses = (process.env.SESSION && sessions.find((x) => x.id === process.env.SESSION)) || sessions.find((x) => !x.archived && !x.side && x.area && x.harness.startsWith("t3"))!;

type Case = { name: string; dark: boolean; w: number; h: number; bg?: "grad" | "night"; surf?: "solid" | "glass" | "clear"; pane?: boolean };
const CASES: Case[] = [
  { name: "hell-1440", dark: false, w: 1440, h: 860 },
  { name: "dunkel-1440", dark: true, w: 1440, h: 860 },
  { name: "hell-1100", dark: false, w: 1100, h: 800 },
  { name: "dunkel-1100", dark: true, w: 1100, h: 800 },
  { name: "bild-solide-hell", dark: false, w: 1440, h: 860, bg: "grad", surf: "solid" },
  { name: "bild-glas-hell", dark: false, w: 1440, h: 860, bg: "grad", surf: "glass" },
  { name: "bild-glas-dunkel", dark: true, w: 1440, h: 860, bg: "night", surf: "glass" },
  { name: "browser-hell", dark: false, w: 1440, h: 860, pane: true },
  { name: "browser-dunkel", dark: true, w: 1440, h: 860, pane: true },
];
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

const measure = (page: Page) =>
  page.evaluate(() => {
    const q = (s: string) => document.querySelector(s) as HTMLElement | null;
    const r = (s: string) => q(s)?.getBoundingClientRect() ?? null;
    const mid = (s: string) => { const b = r(s); return b ? Math.round((b.top + b.height / 2) * 10) / 10 : null; };
    const split = q(".rd-split.open");
    // every coloured vertical line inside the split: a left/right border, or a pseudo element 0.5–3px wide and tall
    const lines: string[] = [];
    const paneLines: string[] = [];
    const coloured = (c: string) => !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(c);
    for (const el of split ? [split, ...split.querySelectorAll("*")] : []) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height < 80) continue;
      const cs = getComputedStyle(el);
      const tag = el.className && typeof el.className === "string" ? el.className.split(" ")[0] : el.tagName;
      for (const side of ["Left", "Right"] as const)
        if (parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 && coloured(cs.getPropertyValue(`border-${side.toLowerCase()}-color`))) lines.push(`${tag} border-${side}`);
      for (const p of ["::before", "::after"]) {
        const ps = getComputedStyle(el, p);
        if (ps.content === "none" || ps.display === "none") continue;
        const w = parseFloat(ps.width);
        // the chat | browser divider inside the card stays (Alex, 20 Dec), reported apart
        if (w > 0 && w <= 3 && b.height > 80 && coloured(ps.backgroundColor) && parseFloat(ps.opacity) > 0) (el.classList.contains("rd-pane-grip") ? paneLines : lines).push(`${tag}${p} ${ps.backgroundColor}`);
      }
    }
    const L = r(".rd-split.open > .rd-split-l");
    const R = r(".rd-split.open > .rd-split-r");
    const side = r(".rd-split-r aside.rd-side");
    const cpL = r(".rd-split-l .rd-pill");
    const cpR = r(".rd-split-r .rd-ses-c .rd-pill");
    const ses = r(".rd-split-r .rd-ses-c");
    const pill = r(".rd-rail .rd-rpill");
    const rs = q(".rd-split.open > .rd-split-r");
    const st = (el: HTMLElement | null, k: string) => (el ? getComputedStyle(el).getPropertyValue(k) : null);
    const n = (x: number | undefined | null) => (x == null ? null : Math.round(x * 10) / 10);
    return {
      lines,
      paneLines,
      mids: { liste: mid(".rd-split-l .st-top"), session: mid(".rd-ses-hi"), info: mid(".rd-split-r aside.rd-side .rd-sc-h") },
      composerBottom: { liste: n(cpL?.bottom), session: n(cpR?.bottom) },
      card: R && { left: n(R.left), top: n(R.top), gapToList: L ? n(R.left - L.right) : null, railTop: n(pill?.top), radius: st(rs, "border-top-left-radius") },
      insets: {
        liste: L && cpL ? [n(cpL.left - L.left), n(L.right - cpL.right)] : null,
        session: ses && cpR ? [n(cpR.left - ses.left), n(ses.right - cpR.right)] : null,
        info: R && side ? [n(side.top - R.top), n(R.right - side.right), n(R.bottom - side.bottom)] : null,
        chat: (() => { const s = q(".rd-ses-c > .rd-scr"); return s ? [s.offsetWidth - s.clientWidth] : null; })(),
      },
      title: (() => { const t = q(".rd-ses-hi > .rd-ses-t"); return t ? { w: Math.round(t.getBoundingClientRect().width), cut: t.scrollWidth > t.clientWidth, text: t.textContent?.slice(0, 40) } : null; })(),
    };
  });

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const out: Record<string, unknown> = {};
const fails: string[] = [];
for (const c of CASES) {
  if (only && !only.test(c.name)) continue;
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, colorScheme: c.dark ? "dark" : "light", deviceScaleFactor: 2 });
  await ctx.addInitScript((pane) => {
    try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "left"); } catch {}
    // The browser pane needs the Electron shell; a do-nothing stand-in lets it open headless (the page area stays empty).
    if (pane) {
      const stub: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub), apply: () => {
        // a result that is both an unsubscribe function and a promise of nothing
        const f: any = () => {};
        f.then = (a?: any, b?: any) => Promise.resolve(undefined).then(a, b);
        f.catch = () => Promise.resolve(undefined);
        return f;
      } });
      (window as any).jeffShell = stub;
    }
  }, !!c.pane);
  const page = await ctx.newPage();
  await page.route("**/api/**", (rt) => {
    if (rt.request().method() === "GET") return rt.continue();
    return rt.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  page.on("pageerror", (e) => fails.push(`${c.name}: ${e.message}`));
  await page.goto(BASE + "#eingang");
  await page.evaluate(
    ([c, keys]) =>
      new Promise<void>((res) => {
        const rq = indexedDB.open("jeff-app", 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
        rq.onsuccess = () => {
          const base = { dark: c.dark, bg: c.bg ?? "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: c.surf ?? "solid", op: 75, gblur: 20, rail: false };
          const tx = rq.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify(Object.fromEntries((keys as string[]).map((k) => [k, base]))), "settings");
          tx.oncomplete = () => res();
        };
      }),
    [c, ["global", ...cfg.areas.map((a) => a.id)]] as [Case, string[]],
  );
  await page.evaluate(() => Object.keys(localStorage).filter((k) => /pane/i.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.goto(BASE + `#bereich:${ses.area}|${encodeURIComponent(ses.id)}`);
  await page.reload();
  await page.waitForSelector(".rd-ses-hi");
  await page.waitForTimeout(2500);
  if (c.pane) {
    const b = page.locator('.rd-ses-hi button[aria-label*="Browser"]');
    if (await b.count()) { await b.first().click(); await page.waitForTimeout(1500); } else fails.push(`${c.name}: no browser button`);
  }
  await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" + (process.env.CSS ?? "") });
  await page.waitForTimeout(600);
  const m: Record<string, unknown> = await measure(page);
  // Text contrast in the side column over a background (Glas/Klar): the column's background as rendered (median of a
  // text-free strip at its bottom) against its quietest text colour (the section heads, --ink3).
  if (c.bg) {
    const box = await page.evaluate(() => { const r = document.querySelector(".rd-split-r aside.rd-side")?.getBoundingClientRect(); return r ? { x: r.left + 12, y: r.bottom - 40, width: r.width - 24, height: 24 } : null; });
    if (box) {
      const png = (await page.screenshot({ clip: box })).toString("base64");
      m.contrast = await page.evaluate(async (png) => {
        const img = new Image();
        img.src = "data:image/png;base64," + png;
        await img.decode();
        const cv = document.createElement("canvas");
        cv.width = img.width; cv.height = img.height;
        const x = cv.getContext("2d")!;
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, cv.width, cv.height).data;
        const lum = (r: number, g: number, b: number) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const ls: number[] = [];
        for (let i = 0; i < d.length; i += 4) ls.push(lum(d[i], d[i + 1], d[i + 2]));
        ls.sort((a, b) => a - b);
        const bg = ls[ls.length >> 1];
        const ratio = (sel: string) => { const e = document.querySelector(sel); if (!e) return null; const m = getComputedStyle(e).color.match(/[\d.]+/g)!.map(Number); const t = lum(m[0], m[1], m[2]); return Math.round(((Math.max(bg, t) + 0.05) / (Math.min(bg, t) + 0.05)) * 10) / 10; };
        return { kopf: ratio(".rd-split-r aside.rd-side .rd-sc-h"), text: ratio(".rd-split-r aside.rd-side") };
      }, png);
    }
  }
  out[c.name] = m;
  await page.screenshot({ path: join(OUT, `${c.name}.png`) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(OUT, "mess.json"), JSON.stringify({ session: ses.id, out, fails }, null, 1));
console.log(JSON.stringify({ out, fails }, null, 1));
