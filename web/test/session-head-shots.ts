// Session header (Variante A "Ganze Breite") screenshots, headless Chrome: a running and a finished session, with and
// without the terminal pane, the "···" menu open, light and dark, 1440x860, navbar on top. Measures the 16px edges and
// checks that "Läuft" never shows while Erledigt is offered. Read-only: non-GET requests answer locally.
// Run: JEFF_URL=http://127.0.0.1:5187 OUT=dir node web/test/session-head-shots.ts
import { chromium, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "session-head-shots";
mkdirSync(OUT, { recursive: true });
type S = { id: string; area: string | null; archived?: boolean; side?: boolean; state: string; harness: string };
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: S[] };
const pick = (state: string) => sessions.find((x) => !x.archived && !x.side && x.area && x.harness.startsWith("t3") && x.state === state)!;
const cases = { laeuft: pick("running"), antwort: pick("replied"), fertig: pick("done") };
const fails: string[] = [];
const out: Record<string, unknown> = {};

const measure = (page: Page) =>
  page.evaluate(() => {
    const h = document.querySelector(".rd-ses-c > .rd-ses-h")!.getBoundingClientRect();
    const back = document.querySelector(".rd-ses-hi > .rd-back")!.getBoundingClientRect();
    const btns = [...document.querySelectorAll(".rd-ses-hi .rd-ses-tools > button")];
    const last = btns[btns.length - 1]!.getBoundingClientRect();
    const stl = document.querySelector(".rd-ses-hi .rd-stl");
    const done = [...document.querySelectorAll(".rd-ses-hi button, .rd-menu .rd-mi")].some((b) => /Erledigt|erledigt markieren/.test(b.textContent ?? ""));
    const dots = document.querySelector<HTMLButtonElement>('.rd-ses-hi .rd-ses-tools > .rd-ib[aria-haspopup="menu"]:not(.rd-more)');
    return {
      height: Math.round(h.height),
      left: Math.round(back.left - h.left),
      right: Math.round(h.right - last.right),
      lastLabel: btns[btns.length - 1]!.getAttribute("aria-label"),
      status: stl?.textContent ?? null,
      statusPx: stl ? getComputedStyle(stl).fontSize : null,
      erledigtVisible: done,
      dotsDisabled: dots?.disabled ?? null,
      overflow: last.right > document.querySelector(".rd-ses-hi")!.getBoundingClientRect().right + 0.5,
      // review finding 1: icon buttons 28px, 12px apart; finding 2: hairline only while scrolled
      ibGaps: (() => { const ib = [...document.querySelectorAll(".rd-ses-hi .rd-ses-tools > .rd-ib")].map((e) => e.getBoundingClientRect()); return ib.slice(1).map((r, i) => Math.round(r.left - ib[i].right)); })(),
      ibSize: [...document.querySelectorAll(".rd-ses-hi .rd-ses-tools > .rd-ib")].map((e) => Math.round(e.getBoundingClientRect().width)),
      hairline: getComputedStyle(document.querySelector(".rd-ses-c > .rd-ses-h")!).boxShadow,
      // finding 6: one centre line for the session header, the pane's head and the side column's first head row
      mids: Object.fromEntries(
        ([["kopf", ".rd-ses-c > .rd-ses-h"], ["pane", ".rd-pane-h"], ["seite", ".rd-side .rd-sc-h"]] as const).map(([k, sel]) => {
          const e = document.querySelector(sel);
          if (!e) return [k, null];
          const r = e.getBoundingClientRect();
          return [k, Math.round(r.top + r.height / 2)];
        }),
      ),
      menuEdge: (() => { const m = document.querySelector(".rd-menu"); const d = document.querySelector('.rd-ses-hi .rd-ses-tools > .rd-ib[aria-haspopup="menu"]:not(.rd-more)'); return m && d ? Math.round(d.getBoundingClientRect().right - m.getBoundingClientRect().right) : null; })(),
    };
  });

const browser = await chromium.launch({ headless: true, channel: "chrome" });
for (const theme of ["light", "dark"] as const) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: theme, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "top"); } catch {} });
  const page = await ctx.newPage();
  await page.route("**/api/**", (r) => {
    if (r.request().method() === "GET") return r.continue();
    // a POST on a session answers with the session as it is (the page takes that answer over)
    const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
    const x = m ? sessions.find((y) => y.id === decodeURIComponent(m[1])) : undefined;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x ?? {}) });
  });
  page.on("pageerror", (e) => fails.push(`${theme}: ${(e.stack ?? e.message).split("\n").slice(0, 3).join(" | ")}`));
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
  for (const [name, s] of Object.entries(cases)) {
    if (!s) { fails.push(`no ${name} session`); continue; }
    // the session alone on the stage (as from the Eingang or Zuletzt), no pane left over from earlier
    await page.evaluate(() => Object.keys(localStorage).filter((k) => /pane/i.test(k)).forEach((k) => localStorage.removeItem(k)));
    await page.goto(BASE + `#session:${encodeURIComponent(s.id)}`);
    await page.reload();
    await page.waitForSelector(".rd-ses-hi");
    await page.waitForTimeout(2500);
    const m1 = await measure(page);
    out[`${theme}-${name}`] = m1;
    await page.screenshot({ path: join(OUT, `${theme}-${name}-1-ohne-pane.png`) });
    // the chat at its top: no hairline (the shot above is scrolled to the newest message: hairline)
    await page.evaluate(() => { const b = document.querySelector(".rd-ses-c > .rd-scr")!; b.scrollTop = 0; b.dispatchEvent(new Event("scroll")); });
    await page.waitForTimeout(400);
    out[`${theme}-${name}-oben`] = { hairline: await page.evaluate(() => getComputedStyle(document.querySelector(".rd-ses-c > .rd-ses-h")!).boxShadow) };
    await page.screenshot({ path: join(OUT, `${theme}-${name}-0-ungescrollt.png`) });
    if (!m1.dotsDisabled) {
      await page.click('.rd-ses-hi .rd-ses-tools > .rd-ib[aria-haspopup="menu"]:not(.rd-more)');
      await page.waitForTimeout(300);
      const mm = await measure(page);
      out[`${theme}-${name}-menu`] = mm;
      if (/Läuft|arbeitet/.test(mm.status ?? "") && mm.erledigtVisible) fails.push(`${theme}-${name}: Läuft + Erledigt`);
      await page.screenshot({ path: join(OUT, `${theme}-${name}-2-menu.png`) });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const f = await page.evaluate(() => document.activeElement?.getAttribute("aria-haspopup"));
      if (f !== "menu") fails.push(`${theme}-${name}: focus not back on ··· after Esc (${f})`);
    }
    if (/Läuft|arbeitet/.test(m1.status ?? "") && m1.erledigtVisible) fails.push(`${theme}-${name}: Läuft + Erledigt`);
    if (m1.left !== 16 || m1.right !== 16) fails.push(`${theme}-${name}: edges ${m1.left}/${m1.right}`);
    const term = page.locator('.rd-ses-hi .rd-ses-tools > button[aria-label="Terminal neben der Session"]');
    if (!(await term.count())) {
      fails.push(`${theme}-${name}: no terminal button (${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".rd-ses-hi .rd-ses-tools > button")].map((b) => b.getAttribute("aria-label"))))})`);
      continue;
    }
    await term.click();
    await page.waitForTimeout(1500);
    const m2 = await measure(page);
    out[`${theme}-${name}-terminal`] = m2;
    if (m2.overflow) fails.push(`${theme}-${name}-terminal: header overflows`);
    await page.screenshot({ path: join(OUT, `${theme}-${name}-3-terminal.png`) });
    // close the pane again so the next case starts without it
    await page.keyboard.press("Escape");
    const close = page.locator('[aria-label*="schließen"]').first();
    if (await close.count()) await close.click().catch(() => {});
    await page.waitForTimeout(500);
  }
  await ctx.close();
}
// Narrow column: the session beside an open browser pane, 1512x900 (Zusatzauftrag "Schmal (neben Pane)").
for (const theme of ["light", "dark"] as const) {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, colorScheme: theme, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "top"); } catch {} });
  const page = await ctx.newPage();
  await page.route("**/api/**", (r) => {
    if (r.request().method() === "GET") return r.continue();
    const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
    const x = m ? sessions.find((y) => y.id === decodeURIComponent(m[1])) : undefined;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x ?? {}) });
  });
  page.on("pageerror", (e) => fails.push(`narrow-${theme}: ${(e.stack ?? e.message).split("\n").slice(0, 3).join(" | ")}`));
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
  for (const [name, s] of Object.entries({ laeuft: cases.laeuft, fertig: cases.fertig })) {
    await page.evaluate((id) => localStorage.setItem(`jeff-pane:${id}`, JSON.stringify({ show: "browser", url: "about:blank" })), s.id);
    await page.goto(BASE + `#session:${encodeURIComponent(s.id)}`);
    await page.reload();
    await page.waitForSelector(".rd-ses-hi.narrow");
    await page.waitForTimeout(2500);
    const m = await page.evaluate(() => {
      const h = document.querySelector(".rd-ses-c > .rd-ses-h")!.getBoundingClientRect();
      const hi = document.querySelector(".rd-ses-hi")!;
      const kids = [...hi.children].filter((c) => getComputedStyle(c).display !== "none").map((c) => c.getBoundingClientRect());
      const t = document.querySelector(".rd-ses-t") as HTMLElement;
      const dots = document.querySelector('.rd-ses-hi .rd-ses-tools > .rd-ib[aria-haspopup="menu"]:not(.rd-more)')!.getBoundingClientRect();
      const st = document.querySelector(".rd-ses-hi .rd-stl")!;
      return {
        column: Math.round(h.width),
        left: Math.round(kids[0].left - h.left),
        right: Math.round(h.right - dots.right),
        dots: `${Math.round(dots.width)}px`,
        status: { w: Math.round(st.getBoundingClientRect().width), tip: st.getAttribute("data-tip"), text: (st.textContent ?? "").trim() },
        title: { w: Math.round(t.getBoundingClientRect().width), cut: t.scrollWidth > t.clientWidth, color: getComputedStyle(t).color },
      };
    });
    out[`narrow-${theme}-${name}`] = m;
    if (m.left !== m.right) fails.push(`narrow-${theme}-${name}: edges ${m.left}/${m.right}`);
    if (m.status.text) fails.push(`narrow-${theme}-${name}: status word shown`);
    await page.screenshot({ path: join(OUT, `narrow-${theme}-${name}.png`) });
  }
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ cases: Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, v?.id])), out, fails }, null, 1));
