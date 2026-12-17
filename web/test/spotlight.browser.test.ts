// The Spotlight panel in a real browser (headless Chrome, never a window on screen): the Escape ladder, Tab → "Jeff
// fragen", the selection, and pictures of its three views in light and dark (SPOT_SHOTS=<dir> keeps them).
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";

let vite: ViteDevServer;
let browser: Browser;
let page: Page;
let url = "";

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/spotlight", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  await vite?.close();
});

async function fresh(q = "") {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 760, height: 640 }, deviceScaleFactor: 2 });
  await page.goto(url + q);
  await page.locator(".sp-in").waitFor();
  await page.bringToFront();
  await page.locator(".sp-in").focus();
}
const log = () => page.evaluate(() => (window as unknown as { __log: unknown[] }).__log);
const state = () => page.evaluate(() => (window as unknown as { __state: { q: string; mode: string; sel: number } }).__state);

test("empty: Braucht dich (with the quick answer on the selected row) and Zuletzt", async () => {
  await fresh();
  const heads = await page.locator(".sp-h").allTextContents();
  assert.deepEqual(heads, ["Braucht dich", "Zuletzt"]);
  assert.equal(await page.locator(".sp-need").count(), 2);
  assert.ok((await page.locator(".sp-row").count()) <= 10);
  // The selected first row offers Erlauben/Ablehnen; no "Jeff fragen" without text.
  assert.deepEqual(await page.locator(".sp-row.on .sp-acts button").allTextContents(), ["Erlauben", "Ablehnen"]);
  assert.equal(await page.locator(".sp-hint").count(), 0);
});

test("typing shows matches; arrows move, Enter opens the selected one", async () => {
  await fresh();
  await page.keyboard.type("steuer");
  assert.deepEqual(await page.locator(".sp-h").allTextContents(), ["Sessions", "Bereiche", "Eingang"]);
  assert.match((await page.locator(".sp-hint").textContent()) ?? "", /Jeff fragen/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal((await state()).sel, 2);
  const title = await page.locator(".sp-row.on .sp-title").textContent();
  assert.equal(title, "Steuern");
  await page.keyboard.press("Enter");
  assert.deepEqual(await log(), [{ open: "bereich:steuern" }]);
});

test("Tab asks Jeff with the typed text and shows the answer view", async () => {
  await fresh();
  await page.keyboard.type("Wann ist die nächste Eigentümerversammlung?");
  await page.keyboard.press("Tab");
  assert.deepEqual(await log(), [{ ask: "Wann ist die nächste Eigentümerversammlung?" }]);
  await page.locator(".sp-ans").waitFor();
  assert.equal(await page.locator(".sp-in").inputValue(), "");
  assert.equal(await page.locator(".sp-in").evaluate((el) => el === document.activeElement), true);
  // A follow-up goes into the same session.
  await page.keyboard.type("Und wo?");
  await page.keyboard.press("Enter");
  assert.deepEqual((await log())[1], { follow: "Und wo?", session: "s7" });
});

test("Esc ladder: clear, back to the list, close", async () => {
  await fresh("?answer=1");
  await page.keyboard.type("Nachfrage");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".sp-in").inputValue(), "");
  assert.equal(await page.locator(".sp-ans").count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".sp-ans").count(), 0);
  assert.equal(await page.locator(".sp-h").first().textContent(), "Braucht dich");
  assert.deepEqual(await log(), []);
  await page.keyboard.press("Escape");
  assert.deepEqual(await log(), [{ close: true }]);
});

test("⌘J hands the session to the main window", async () => {
  await fresh("?answer=1");
  await page.keyboard.press("Meta+j");
  assert.deepEqual(await log(), [{ open: "session:s7" }]);
});

// Parses rgb()/rgba()/color(srgb …) into 0..255 channels plus alpha.
function rgba(c: string): [number, number, number, number] {
  const m = c.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
  if (m) return [+m[1] * 255, +m[2] * 255, +m[3] * 255, m[4] ? +m[4] : 1];
  const n = c.match(/[\d.]+/g)!.map(Number);
  return [n[0], n[1], n[2], n[3] ?? 1];
}
const over = (f: number[], b: number[]) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
const lum = (c: number[]) => {
  const l = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratio = (a: number[], b: number[]) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test("measured: header icon on the content edge, one status centre line, no gap under the answer, contrast ≥ 4.5", async () => {
  const lines: string[] = ["| Messung | hell | dunkel |", "| --- | --- | --- |"];
  const rows: Record<string, string[]> = {};
  const put = (k: string, v: string) => (rows[k] ??= []).push(v);
  for (const dark of [false, true]) {
    await fresh("?answer=1" + (dark ? "&dark=1" : ""));
    await page.waitForTimeout(500);
    const a = await page.evaluate(() => {
      const x = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const text = [...document.querySelectorAll(".sp-a p")][0]!.getBoundingClientRect();
      const ans = x(".sp-ans"), last = x(".sp-a"), foot = x(".sp-foot"), bar = x(".sp-bar"), card = x(".sp");
      return { icon: x(".sp-lead > *").left - card.left, chip: x(".rd-tsum").left - card.left, text: text.left - card.left, gapBelow: ans.bottom - last.bottom, gapAbove: x(".sp-q").top - bar.bottom, foot: foot.top - ans.bottom, kbdR: card.right - x(".sp-hand .rd-kbd").right, leadL: x(".sp-lead").left - card.left };
    });
    assert.equal(a.icon, a.text, "header icon on the text's edge");
    assert.equal(a.chip, a.text, "chip on the text's edge");
    assert.ok(a.gapBelow <= a.gapAbove + 0.5, `no extra room under the answer (${a.gapBelow} vs ${a.gapAbove})`);
    assert.equal(a.kbdR, a.leadL, "footer inset = input line inset");
    put("Antwort: linke Kante Header-Icon / Chip / Text", `${a.icon} / ${a.chip} / ${a.text} px`);
    put("Antwort: Abstand oben (Eingabe→Frage) / unten (Antwort→Fußzeile)", `${a.gapAbove} / ${a.gapBelow + a.foot} px`);
    put("Fußzeile: Abstand rechts ⌘J / Eingabezeile links", `${a.kbdR} / ${a.leadL} px`);
    // contrast of the quiet texts on the card (and the chip, keycap) and the status centre line
    const c = await page.evaluate(() => ({
      card: getComputedStyle(document.querySelector(".sp")!).backgroundColor,
      page: getComputedStyle(document.body).backgroundColor,
      chip: getComputedStyle(document.querySelector(".rd-tsum")!).color,
      kbd: getComputedStyle(document.querySelector(".sp-hand .rd-kbd")!).color,
    }));
    await fresh(dark ? "?dark=1" : "");
    await page.waitForTimeout(300);
    const l = await page.evaluate(() => {
      const card = document.querySelector(".sp")!.getBoundingClientRect();
      const col = (sel: string) => getComputedStyle(document.querySelector(sel)!).color;
      return {
        centres: [...document.querySelectorAll(".sp-st i")].map((i) => { const r = i.getBoundingClientRect(); return Math.round((r.left + r.width / 2 - card.left) * 10) / 10; }),
        words: [...document.querySelectorAll(".sp-st")].map((x) => x.textContent),
        sub: col(".sp-sub"), head: col(".sp-h"), time: col(".sp-time"), stat: col(".sp-st.ok") , sel: getComputedStyle(document.querySelector(".sp-row.on")!).backgroundColor,
        btnTop: document.querySelector(".sp-acts .rd-btn")!.getBoundingClientRect().top - document.querySelector(".sp-row.on")!.getBoundingClientRect().top,
        btnW: [...document.querySelectorAll(".sp-acts .rd-btn")].map((b) => Math.round(b.getBoundingClientRect().width)),
      };
    });
    assert.equal(new Set(l.centres).size, 1, `status icons on one centre line: ${l.centres}`);
    assert.ok(l.btnTop >= 8, `button air ${l.btnTop}`);
    assert.equal(new Set(l.btnW).size, 1, `buttons equal width: ${l.btnW}`);
    put("Statusspalte: Icon-Mitte je Zeile (" + l.words.join(", ") + ")", l.centres.join(" · ") + " px");
    put("Buttons: Luft oben / Breiten", `${l.btnTop} px / ${l.btnW.join(", ")} px`);
    const bg = over(rgba(c.card), rgba(c.page));
    const selBg = over(rgba(l.sel), bg);
    for (const [k, v, on] of [["Tag (Bereich)", l.sub, bg], ["Abschnittstitel", l.head, bg], ["Zeit", l.time, bg], ["Status Fertig", l.stat, bg], ["Zeit auf Auswahl", l.time, selBg], ["Schritt-Chip", c.chip, bg], ["⌘J-Keycap", c.kbd, bg]] as const) {
      const r = ratio(over(rgba(v), on), on);
      assert.ok(r >= 4.5, `${k} ${r.toFixed(2)}:1`);
      put(`Kontrast ${k}`, r.toFixed(1) + ":1");
    }
    put("Auswahl vs. Karte", ratio(selBg, bg).toFixed(2) + ":1");
  }
  for (const [k, v] of Object.entries(rows)) lines.push(`| ${k} | ${v[0]} | ${v[1]} |`);
  const table = lines.join("\n");
  console.log(table);
  if (process.env.SPOT_SHOTS) (mkdirSync(process.env.SPOT_SHOTS, { recursive: true }), writeFileSync(`${process.env.SPOT_SHOTS}/messung.md`, table + "\n"));
});

test("pictures: empty, matches, answer in light and dark", async (t) => {
  const dir = process.env.SPOT_SHOTS;
  if (!dir) return t.skip("SPOT_SHOTS not set");
  mkdirSync(dir, { recursive: true });
  for (const dark of [false, true])
    for (const [name, q] of [["leer", ""], ["treffer", "q=steuer"], ["antwort", "answer=1"]] as const) {
      await fresh("?" + [q, dark ? "dark=1" : ""].filter(Boolean).join("&"));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${dir}/spotlight-${name}-${dark ? "dark" : "light"}.png`, fullPage: true });
    }
});
