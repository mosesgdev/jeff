// Measures the side card's frame against the sheet (headless Chrome, never a window on screen).
// A side card beside the sheet shares the sheet's top and bottom edge; the gaps rail → sheet → side card →
// window edge are equal (DESIGN.md §3). Needs the web app on JEFF_WEB (default: the measure dev server,
// `npx vite --config web/vite.measure.config.ts`, which proxies /api to the Jeff server on :4410).
// Run: node web/test/side-frame.measure.ts [screenshot dir]
import { chromium, type Page } from "playwright-core";

const WEB = process.env.JEFF_WEB ?? "http://127.0.0.1:5197/";
const shots = process.argv[2];
const SIZES = [
  [1512, 900],
  [1920, 1080],
] as const;

type Case = { name: string; hash: string; sheet: string; side: string; inSheet?: boolean };
const CASES: Case[] = [
  { name: "Jeff", hash: "jeff", sheet: ".rd-withside > .rd-split", side: ".rd-withside > .rd-side" },
  { name: "Jeff App", hash: "bereich:jeff", sheet: ".rd-withside > .rd-split", side: ".rd-withside > .rd-side" },
  { name: "Kalender", hash: "kalender", sheet: ".kal-main", side: ".kal-insp" },
];

async function meetingHash(page: Page): Promise<string | null> {
  const r = await page.evaluate(async () => {
    for (const a of ["jeff", "immo", "archisell", "personal"]) {
      const res = await fetch(`/api/meetings?area=${a}`).catch(() => null);
      if (!res?.ok) continue;
      const j = await res.json().catch(() => null);
      const list = Array.isArray(j) ? j : (j?.meetings ?? []);
      const m = list.find((x: { upcoming?: boolean }) => !x.upcoming) ?? list[0];
      if (m?.id) return `bereich:${a}|meeting:${m.id}`;
    }
    return null;
  });
  return r;
}

async function measure(page: Page, c: Case, fill: "short" | "long") {
  await page.evaluate(
    ({ side, fill }) => {
      const el = document.querySelector(side) as HTMLElement | null;
      if (!el) return;
      el.querySelector(":scope > .__m")?.remove();
      for (const ch of Array.from(el.children) as HTMLElement[]) ch.style.display = fill === "short" && ch !== el.firstElementChild ? "none" : "";
      if (fill === "long") {
        const d = document.createElement("div");
        d.className = "__m";
        d.style.cssText = "flex:none;height:2400px";
        el.append(d);
      }
    },
    { side: c.side, fill },
  );
  await page.waitForTimeout(150);
  return page.evaluate(
    ({ sheet, side }) => {
      const r = (s: string) => (document.querySelector(s) as HTMLElement | null)?.getBoundingClientRect() ?? null;
      const a = r(sheet);
      const b = r(side);
      const pill = r(".rd-rail .rd-rpill");
      const rail = r(".rd-rail");
      const s = document.querySelector(side) as HTMLElement | null;
      return {
        a: a && { top: a.top, bottom: a.bottom, left: a.left, right: a.right },
        b: b && { top: b.top, bottom: b.bottom, left: b.left, right: b.right },
        railRight: (pill ?? rail)?.right ?? null,
        winW: innerWidth,
        winH: innerHeight,
        rSheet: document.querySelector(sheet) ? getComputedStyle(document.querySelector(sheet)!).borderTopLeftRadius : null,
        rSide: s ? getComputedStyle(s).borderTopLeftRadius : null,
        scrolls: s ? s.scrollHeight > s.clientHeight : null,
      };
    },
    { sheet: c.sheet, side: c.side },
  );
}

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
const rows: string[] = [];
let fails = 0;
const near = (x: number, y: number) => Math.abs(x - y) <= 0.5;
for (const [w, h] of SIZES) {
  for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light" });
    await page.goto(WEB + "?shell=mac#jeff");
    await page.locator(".rd-rail").waitFor();
    await page.evaluate(async (dark) => {
      const look = await import("/src/ui/look.ts" as string);
      for (const k of ["global", "jeff", "immo", "archisell", "impact", "personal"]) look.setLook(k, { dark });
    }, dark);
    const cases = [...CASES];
    const mh = await meetingHash(page);
    if (mh) cases.push({ name: "Meeting", hash: mh, sheet: ".rd-split.open", side: ".rd-ses-b > .rd-side", inSheet: true });
    for (const c of cases) {
      await page.evaluate((hh) => (location.hash = hh), c.hash);
      await page.locator(c.side).first().waitFor({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(700);
      for (const fill of ["short", "long"] as const) {
        const m = await measure(page, c, fill);
        if (!m.a || !m.b) {
          rows.push(`| ${w}×${h} | ${dark ? "dunkel" : "hell"} | ${c.name} | ${fill} | fehlt | | | | |`);
          fails++;
          continue;
        }
        const dt = m.b.top - m.a.top;
        const db = m.b.bottom - m.a.bottom;
        const g1 = m.a.left - (m.railRight ?? 0);
        const g2 = m.b.left - m.a.right;
        const g3 = m.winW - m.b.right;
        // inside the sheet (meeting) the side column is an area: it must lie within the sheet, gaps don't apply
        const ok = c.inSheet ? m.b.top >= m.a.top - 0.5 && m.b.bottom <= m.a.bottom + 0.5 && near(m.a.bottom, m.winH - 12) : near(dt, 0) && near(db, 0) && near(g1, g2) && near(g2, g3) && m.rSheet === m.rSide;
        if (!ok) fails++;
        const f = (x: number) => x.toFixed(1);
        rows.push(`| ${w}×${h} | ${dark ? "dunkel" : "hell"} | ${c.name} | ${fill} | ${f(m.a.top)}/${f(m.b.top)} (Δ${f(dt)}) | ${f(m.a.bottom)}/${f(m.b.bottom)} (Δ${f(db)}) | ${c.inSheet ? "im Sheet" : `${f(g1)} · ${f(g2)} · ${f(g3)}`} | ${m.rSheet}/${m.rSide} | ${ok ? "ok" : "FEHLER"} |`);
        if (shots && fill === "short" && (c.name === "Jeff App" || c.name === "Kalender" || c.name === "Meeting")) {
          await page.evaluate((side) => document.querySelectorAll(`${side} > *`).forEach((x) => ((x as HTMLElement).style.display = "")), c.side);
          await page.waitForTimeout(100);
          await page.screenshot({ path: `${shots}/${c.name.replace(/\s/g, "")}-${w}-${dark ? "dunkel" : "hell"}.png` });
        }
      }
    }
    await page.close();
  }
}
await browser.close();
console.log("| Fenster | Thema | Ansicht | Inhalt | top Sheet/Karte | bottom Sheet/Karte | Abstand Rail→Sheet · Sheet→Karte · Karte→Rand | Radius | |");
console.log("|---|---|---|---|---|---|---|---|---|");
console.log(rows.join("\n"));
process.exit(fails ? 1 : 0);
