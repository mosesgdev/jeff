// The session's head never runs over (Alex's screenshot, 23 Dec: beside the browser the project pill reached over the
// divider and the Nebenbereich button lay on the tab "Unter-Sessions"). Headless Chrome, made-up data
// (web/test/kopf/main.tsx), the navbar on top. Measured, not looked at (web/test/kopf/geometry.ts): every part ends
// inside the chat column, no two lie on each other, every button is hit in its middle, no two hit areas overlap, and
// every action is there, on its own or in the overflow menu. Part of the deploy's gate (scripts/check.ts).
// Run: node --test web/test/kopf.browser.test.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";
import { headGeometry, laneGeometry, type HeadGeometry } from "./kopf/geometry.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/kopf", cacheDir: import.meta.dirname + "/../../node_modules/.vite-kopf-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type Pane = "unter" | "browser" | "terminal" | "btw";
/** Brings a section forward: by its hotkey, the side question by its tab. */
async function show(page: Page, pane: Pane) {
  if (pane === "btw") {
    if (!(await page.locator(".rd-ses-row > .rd-pane:not([hidden])").count())) await page.locator(".nb-toggle").click();
    await page.getByRole("tab", { name: /^Nebenfrage/ }).click();
    await page.locator(".rd-pane .rd-btw-acts").waitFor();
  } else await page.keyboard.press(`Meta+Alt+Key${{ unter: "U", browser: "B", terminal: "T" }[pane]}`);
  await page.waitForSelector(".rd-ses-row > .rd-pane:not([hidden])");
}
async function open(width: number, q: string, pane?: Pane, link = false, reduced = false): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?" + q);
  await page.waitForSelector(".rd-ses-hi");
  await page.evaluate(() => document.fonts.ready);
  if (link) {
    await page.locator('.rd-chat a[href^="https://example.com"]').click();
    await page.waitForSelector(".nb-hint", { state: "attached" });
  }
  if (pane) await show(page, pane);
  await page.waitForTimeout(400); // the area's width glides (220ms)
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => [!!document.querySelector("header.tb"), !!document.querySelector(".rd-rail")]), [true, false], "navbar on top, no rail");
  return page;
}
const look = (page: Page) => page.evaluate(headGeometry) as Promise<HeadGeometry>;
const more = (page: Page) => page.locator(".rd-more:visible");
/** The session column at exactly this width, whatever stands beside it. */
const freeWidth = (page: Page) => page.addStyleTag({ content: ".rd .rd-ses-row > .rd-ses-col{flex:0 0 var(--tw)!important;min-width:0!important;max-width:none!important}" });
const at = async (page: Page, w: number) => {
  await page.evaluate((w) => (document.documentElement.style.setProperty("--tw", `${w}px`), new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))), w);
  return look(page);
};
const clean = (g: HeadGeometry, what: string) => assert.deepEqual(g.bad, [], `${what} (${g.width}px, Stufe „${g.fit}“): ${g.items.join(" | ")}`);

test("Alex's screenshot: läuft, automatic project, browser beside it, list folded, the chat's share (360–560px)", async () => {
  const page = await open(1100, "run=1", "browser");
  const g = await look(page);
  // the chat's share beside the browser (views.css --chat-min, Alex 23 Dec): 560px first, down to 360px on a narrow row
  const row = await page.evaluate(() => document.querySelector(".rd-ses-row")!.getBoundingClientRect().width);
  const want = Math.min(560, Math.max(360, row - 652));
  assert.ok(g.width >= 360 && g.width <= want + 12, `the chat keeps ${want}px beside the browser (row ${row}), is ${g.width}`);
  assert.ok(await page.getByRole("button", { name: "Liste zeigen" }).isVisible(), "the list is folded away");
  clean(g, "Screenshot");
  await page.close();
});

const CASES: { name: string; q: string; pane?: Pane; link?: boolean; must: RegExp[] }[] = [
  { name: "läuft, mit Bereichsfarbe, Browser", q: "run=1", pane: "browser", must: [/Projekt/] },
  { name: "fertig, ohne Bereichsfarbe, Browser", q: "color=0", pane: "browser", must: [/Projekt/] },
  { name: "läuft, Anruf, 2 Server, Wächter, Browser", q: "run=1&srv=2&wait=1&call=1", pane: "browser", must: [/Projekt/, /4480/, /4481/, /Wächter/] },
  { name: "fertig, 2 Server, Wächter, Link, Unter-Sessions", q: "srv=2&wait=1", pane: "unter", link: true, must: [/Projekt/, /4480/, /4481/, /Wächter/, /Link im Browser/] },
  { name: "läuft, ohne Farbe, 2 Server, 2 Wächter, Link, allein", q: "run=1&color=0&srv=2&wait=2", link: true, must: [/Projekt/, /4480/, /4481/, /Wächter/, /Link im Browser/] },
  { name: "fertig, kurzer Titel, ein Server, Terminal", q: "title=kurz&srv=1", pane: "terminal", must: [/Projekt/, /4480/] },
  { name: "läuft, Anruf, allein", q: "run=1&call=1", must: [/Projekt/] },
  { name: "fertig, ohne Projekt, allein", q: "auto=0&srv=1", must: [/4480/] },
];
const FIXED = [300, 360, 420, 560, 1000];

/** Every action is a visible part of the head, or an entry of the overflow menu. */
async function reachable(page: Page, must: RegExp[], what: string) {
  const names = await page.$$eval(".rd-ses-hi button, .rd-ses-hi .rd-srv", (es) => es.filter((e) => e.getClientRects().length).map((e) => `${e.getAttribute("aria-label") ?? ""} ${e.textContent}`));
  assert.ok(names.some((n) => /Nebenbereich/.test(n)) && names.some((n) => /Aktionen/.test(n)), `${what}: Nebenbereich und ··· fehlen: ${names}`);
  if (await more(page).count()) {
    await more(page).click();
    await page.waitForSelector(".rd-ctxm:not(.out)");
    names.push(...(await page.$$eval(".rd-ctxm:not(.out) .rd-lbl, .rd-ctxm:not(.out) .rd-mi", (es) => es.map((e) => e.textContent ?? ""))));
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rd-ctxm", { state: "detached" });
  }
  for (const m of must) assert.ok(names.some((n) => m.test(n)), `${what}: ${m} nicht erreichbar in ${names.join(" | ")}`);
}

describe("nothing runs over at any width", { concurrency: 4 }, () => {
  for (const c of CASES)
    test(`every width, ${c.name}`, async () => {
      const page = await open(1900, c.q, c.pane, c.link);
      await freeWidth(page);
      // Coarse from 300 to 1000px, then to the pixel around every change of what is shown.
      const seen: { w: number; g: HeadGeometry }[] = [];
      const see = async (w: number) => {
        const g = await at(page, w);
        clean(g, `${c.name} bei ${w}px`);
        seen.push({ w, g });
        return g;
      };
      for (let w = 300; w <= 1000; w += 20) await see(w);
      const shape = (g: HeadGeometry) => `${g.fit}|${g.items.length}`;
      const turns: number[] = [];
      for (const [i, s] of seen.slice(0, -1).entries()) {
        let lo = s.w;
        let hi = seen[i + 1].w;
        if (shape(s.g) === shape(seen[i + 1].g)) continue;
        const a = shape(s.g);
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (shape(await at(page, mid)) === a) lo = mid;
          else hi = mid;
        }
        turns.push(hi);
      }
      for (const t of turns) for (const w of [t - 1, t, t + 1]) await see(w);
      for (const w of FIXED) {
        await see(w);
        await reachable(page, c.must, `${c.name} bei ${w}px`);
      }
      await page.close();
    });
});

test("the overflow menu while it runs: keyboard, Esc gives the focus back, ··· stays locked; it says that something runs", async () => {
  // a narrow chat beside the browser (1440 gives it 560px since 23 Dec, room for every entry): 960, 360px of chat
  const page = await open(960, "run=1&srv=2&wait=1", "browser");
  assert.ok(await page.locator(".rd-ses-tools > .rd-ib[aria-haspopup=menu]:disabled").isVisible(), "··· is locked while it runs");
  assert.equal(await page.locator(".rd-ses-hi .rd-pauto:visible, .rd-ses-hi .rd-srv:visible").count(), 0, "its entries have no button of their own");
  assert.match((await more(page).getAttribute("aria-label"))!, /2 Server/);
  assert.ok(await more(page).locator("i").isVisible(), "the mark that something runs");
  await more(page).focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".rd-ctxm:not(.out)");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".rd-ctxm")), true, "the arrows move in the menu");
  assert.equal(await more(page).getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".rd-ctxm", { state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("rd-more")), true, "focus back on the button");
  assert.ok(await page.locator(".rd-ses-row > .rd-pane:not([hidden])").isVisible(), "Esc closed the menu only");
  await page.close();
});

test("with room there is no overflow menu; the status word and the full names are back", async () => {
  const page = await open(1900, "run=1");
  await freeWidth(page);
  const g = await at(page, 1200);
  assert.equal(g.fit, "");
  assert.equal(await more(page).count(), 0);
  assert.match((await page.locator(".rd-pauto").textContent())!, /automatisch/);
  await at(page, 320);
  assert.equal((await at(page, 1200)).fit, "", "nothing stays folded");
  await page.close();
});

for (const [v, sel] of [["meeting", ".rd-ses-hi .rd-back"], ["koordinator", ".rd-coord-h"]] as const)
  test(`the ${v} head shares the row and stays inside too`, async () => {
    const page = await open(1440, `v=${v}`);
    await page.waitForSelector(sel);
    await freeWidth(page);
    for (const w of [360, 420, 560, 900]) {
      const g = await at(page, w);
      assert.deepEqual(g.bad.filter((b) => /ragt|liegt auf|hoch statt/.test(b)), [], `${v} bei ${w}px: ${g.items.join(" | ")}`);
    }
    await page.close();
  });

test("the shared bar: full, icon, menu, and nothing runs over or is lost at any width", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
  await page.goto(url + "?v=leiste");
  await page.waitForSelector("#box .rd-bar");
  const see = (w: number) =>
    page.evaluate(async (w) => {
      const box = document.getElementById("box")!;
      box.style.width = w + "px";
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const row = box.querySelector<HTMLElement>(".rd-bar")!;
      const shown = [...row.querySelectorAll<HTMLElement>(":scope > *, .rd-bar-end > *")].filter((e) => e.getClientRects().length && !e.matches(".rd-bar-sp, .rd-bar-end"));
      const right = row.getBoundingClientRect().right;
      const words = [...row.querySelectorAll(".rd-bar-l")].filter((e) => e.getClientRects().length).length;
      return {
        fit: row.dataset.fit ?? "",
        over: shown.filter((e) => e.getBoundingClientRect().right > right + 0.5).map((e) => e.textContent),
        on: shown.slice(1).filter((e, i) => e.getBoundingClientRect().left < shown[i].getBoundingClientRect().right - 0.5).map((e) => e.textContent),
        text: row.querySelector(".rd-bar-text")!.getBoundingClientRect().width,
        words,
        icons: row.querySelectorAll(".rd-bar-act").length && [...row.querySelectorAll(".rd-bar-act")].filter((e) => e.getClientRects().length).length,
        more: !!row.querySelector(".rd-bar-more")?.getClientRects().length,
      };
    }, w);
  const steps: string[] = [];
  for (let w = 1100; w >= 220; w -= 10) {
    const g = await see(w);
    assert.deepEqual([g.over, g.on], [[], []], `${w}px (${g.fit})`);
    assert.ok(g.more ? g.icons === 0 : g.icons === 3, `${w}px: every part stands in the bar or in its menu`);
    assert.ok(g.text >= 60, `${w}px: the text keeps ${g.text}px`);
    const s = g.more ? "Menü" : g.words ? "voll" : "Icon";
    if (steps.at(-1) !== s) steps.push(s);
  }
  assert.deepEqual(steps, ["voll", "Icon", "Menü"]);
  await page.locator(".rd-bar-more").click();
  await page.locator(".rd-ctxm .rd-mi", { hasText: "Erledigt" }).click();
  assert.deepEqual(await page.evaluate(() => (window as unknown as { said: string[] }).said), ["Erledigt"]);
  assert.equal((await see(1100)).fit, "", "with room everything is back");
  await page.close();
});

// The chat|pane line is always dragged (Alex, 23 Dec), beside the browser, the terminal and Unter-Sessions alike: 560px
// of chat is the start; dragged, the chat stays between 360px and the row less 360px of pane, the width is kept for the
// next opening (also after a reload) and a double click on the line goes back to the start.
for (const pane of ["browser", "terminal", "unter"] as const) {
  test(`the chat|pane line drags beside ${pane}, is kept and resets on a double click`, async () => {
    const page = await open(1600, "run=1", pane);
    const chat = () => page.evaluate(() => Math.round(document.querySelector(".rd-ses-row > .rd-ses-col")!.getBoundingClientRect().width));
    const row = await page.evaluate(() => Math.round(document.querySelector(".rd-ses-row")!.getBoundingClientRect().width));
    const grip = page.locator(".rd-ses-row > .rd-pane-grip");
    const key = `Meta+Alt+Key${{ unter: "U", browser: "B", terminal: "T" }[pane]}`;
    const drag = async (dx: number) => {
      const b = (await grip.boundingBox())!;
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 2, y, { steps: 4 });
      await page.mouse.move(x + dx, y, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    };
    const start = await chat();
    {
      // with the pointer held: exactly one divider shows the highlight line, the one in hand (Alex, 23 Dec)
      const b = (await grip.boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 - 40, b.y + b.height / 2, { steps: 4 });
      await page.waitForTimeout(300); // the line's colour fades in (--d1)
      const lit = await page.evaluate(() => {
        const probe = document.createElement("i");
        probe.style.color = "var(--grip-line)";
        document.querySelector(".rd")!.append(probe);
        const want = getComputedStyle(probe).color;
        probe.remove();
        return [...document.querySelectorAll<HTMLElement>(".rd-grip")].filter((g) => getComputedStyle(g, "::after").backgroundColor === want).map((g) => g.className);
      });
      await page.mouse.up();
      assert.deepEqual(lit, ["rd-grip rd-pane-grip is-dragging"], "one line while dragging, the dragged one");
      await grip.dblclick();
      await page.waitForTimeout(300);
    }
    assert.ok(Math.abs(start - (Math.min(560, Math.max(360, row - 652)) + 8)) <= 2, `starts at 560px of chat (row ${row}), is ${start}`);
    await drag(-120);
    const less = await chat();
    assert.ok(Math.abs(less - (start - 120)) <= 2, `dragged 120px to the left: ${start} → ${less}`);
    await drag(300);
    const more = await chat();
    assert.ok(Math.abs(more - (less + 300)) <= 2, `dragged 300px to the right: ${less} → ${more}`);
    await drag(-2000);
    assert.ok(Math.abs((await chat()) - 368) <= 2, `never under 360px of chat, is ${await chat()}`);
    await drag(4000);
    const max = await chat();
    const paneW = await page.evaluate(() => Math.round(document.querySelector(".rd-ses-row > .rd-pane:not([hidden])")!.getBoundingClientRect().width));
    assert.ok(paneW >= 358, `the pane keeps 360px, is ${paneW} (chat ${max})`);
    await drag(-200);
    const kept = await chat();
    // closed and opened again, and after a reload: the same width
    await page.keyboard.press(key);
    await page.waitForSelector(".rd-ses-row > .rd-pane:not([hidden])", { state: "detached" }).catch(() => {});
    await page.waitForTimeout(300);
    await page.keyboard.press(key);
    await page.waitForSelector(".rd-ses-row > .rd-pane:not([hidden])");
    await page.waitForTimeout(400);
    assert.ok(Math.abs((await chat()) - kept) <= 2, `kept after closing and opening: ${kept} → ${await chat()}`);
    await page.reload();
    await page.waitForSelector(".rd-ses-hi");
    await page.keyboard.press(key);
    await page.waitForSelector(".rd-ses-row > .rd-pane:not([hidden])");
    await page.waitForTimeout(400);
    assert.ok(Math.abs((await chat()) - kept) <= 2, `kept after a reload: ${kept} → ${await chat()}`);
    await grip.dblclick();
    await page.waitForTimeout(400);
    assert.ok(Math.abs((await chat()) - start) <= 2, `a double click goes back to the start: ${start}, is ${await chat()}`);
    if (process.env.KOPF_SHOTS) {
      console.log(JSON.stringify({ pane, row, start, less, more, max, paneW, kept }));
      await page.screenshot({ path: `${process.env.KOPF_SHOTS}/grenze-${pane}.png` });
    }
    await page.close();
  });
}

test("Liste zeigen carries the number of what waits: named, beside nothing it covers, none at 0", async () => {
  for (const [need, label, text] of [[0, "Liste zeigen", null], [1, "Liste zeigen, 1 braucht dich", "1"], [12, "Liste zeigen, 12 brauchen dich", "12"]] as const) {
    const page = await open(955, `run=1&srv=2&need=${need}`, "browser");
    const b = page.getByRole("button", { name: label, exact: true });
    await b.waitFor();
    assert.equal(await b.locator(".rd-list-n").count(), text ? 1 : 0);
    if (text) {
      assert.equal(await b.locator(".rd-list-n").innerText(), text);
      const [n, next, col] = await page.evaluate(() => [".rd-list-n", ".rd-ses-hi > .rd-list-btn + *", ".rd-ses-c"].map((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.left, r.top, r.right]; }));
      assert.ok(n[0] >= col[0] && n[1] >= col[1], "inside the head");
      assert.ok(n[2] <= next[0] + 6, `clear of the way back's arrow: ${n[2]} ${next[0]}`);
    }
    clean(await look(page), `Zahl ${need}`);
    await page.close();
  }
});

// Alex's screenshot (28 Dec): in a wide window the messages stood 320px wide at the right edge of a 780px column. Beside
// every section, and with none, messages, status row and composer stand centred with the same edges, up to 560px.
const lanes = (page: Page) => page.evaluate(laneGeometry);
const centred = async (page: Page, what: string) => {
  const g = await lanes(page);
  assert.ok(g.length, what);
  for (const [i, l] of g.entries()) assert.deepEqual(l.bad, [], `${what}${i ? ", Nebenfrage" : ""} (Platz ${l.room}px, Text ${l.width}px, links ${l.left}, rechts ${l.right})`);
  return g;
};
const isSheet = (page: Page) => page.evaluate(() => getComputedStyle(document.querySelector(".rd-ses-row > .rd-pane:not([hidden])")!).position === "absolute");
describe("centred at every width", { concurrency: 4 }, () => {
  for (const width of [1926, 1440, 1100, 955])
    for (const dark of [0, 1])
      test(`the chat stands centred beside every section (${width}px, ${dark ? "dunkel" : "hell"})`, async () => {
        const page = await open(width, `btw=1&long=1&dark=${dark}`);
        await centred(page, "zu");
        for (const pane of ["unter", "browser", "terminal", "btw"] as const) {
          await show(page, pane);
          await page.waitForTimeout(400);
          const g = await centred(page, pane);
          if (process.env.KOPF_SHOTS) {
            console.log(JSON.stringify({ fenster: width, dark, pane, ...g[0], bad: undefined }));
            await page.screenshot({ path: `${process.env.KOPF_SHOTS}/mitte-${width}-${dark ? "dunkel" : "hell"}-${pane}.png` });
          }
          assert.equal(await isSheet(page), false, "beside the chat, not over it");
        }
        await page.locator(".nb-head .nb-x").click();
        await page.waitForTimeout(400);
        await centred(page, "wieder zu");
        await page.close();
      });
});

test("it stays centred while and after the line is dragged, reset, reloaded, and in another session", async () => {
  const page = await open(1926, "btw=1&long=1", "btw");
  const grip = page.locator(".rd-ses-row > .rd-pane-grip");
  const drag = async (dx: number) => {
    const b = (await grip.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 300);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + 300, { steps: 6 });
    await centred(page, `gezogen ${dx}`);
    await page.mouse.up();
    return (await centred(page, `losgelassen ${dx}`))[0].room;
  };
  const start = (await lanes(page))[0].room;
  const wide = await drag(300);
  assert.ok(Math.abs(wide - start - 300) <= 2, `the line moves beside a side question too: ${start} → ${wide}`);
  assert.equal(await drag(-2000), 344, "the chat keeps its 360px");
  await drag(500);
  await grip.dblclick();
  await page.waitForTimeout(400);
  await centred(page, "Doppelklick");
  await drag(250);
  await page.reload();
  await page.waitForSelector(".rd-ses-hi");
  await show(page, "terminal");
  await page.waitForTimeout(400);
  await centred(page, "nach dem Laden");
  await page.evaluate(() => (window as unknown as { show: (id: string) => void }).show("hermes~b"));
  await page.waitForTimeout(300);
  await centred(page, "andere Session");
  await show(page, "unter");
  await page.waitForTimeout(400);
  await centred(page, "andere Session, Unter-Sessions");
  await page.evaluate(() => (window as unknown as { show: (id: string) => void }).show("hermes~kopf"));
  await page.waitForTimeout(300);
  await centred(page, "zurück");
  await page.close();
});

/** Every painted frame of the messages' middle and width while `act` happens, 500ms long. */
const frames = (page: Page, act: string) =>
  page.evaluate(async (act) => {
    const out: { x: number; w: number }[] = [];
    const read = () => { const r = document.querySelector(".rd-ses-c .rd-chat")!.getBoundingClientRect(); out.push({ x: Math.round((r.left + r.right) / 2), w: Math.round(r.width) }); };
    read();
    (document.querySelector(act) as HTMLElement).click();
    const t0 = performance.now();
    while (performance.now() - t0 < 500) {
      // after the frame's layout and paint, not before it
      await new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
      read();
    }
    return out;
  }, act);
for (const width of [1926, 1100])
  test(`opening and closing glides, without a jump; at once with reduced motion (${width}px)`, async () => {
    const page = await open(width, "btw=1&long=1");
    for (const [what, act] of [["öffnen", ".nb-toggle"], ["schließen", ".nb-head .nb-x"]]) {
      const f = await frames(page, act);
      const [from, to] = [f[0].x, f.at(-1)!.x];
      const way = Math.abs(to - from);
      const xs = f.map((p) => p.x);
      assert.ok(way > 40, `${what}: the column moves (${from} → ${to})`);
      assert.ok(Math.abs(xs[1] - from) <= way * 0.35, `${what}: it starts where it stood: ${xs}`);
      assert.ok(new Set(xs).size >= 5, `${what}: more than a jump: ${xs}`);
      for (const x of xs) assert.ok(x >= Math.min(from, to) - 2 && x <= Math.max(from, to) + 2, `${what}: never past its ends: ${xs}`);
    }
    await page.close();
    const calm = await open(width, "btw=1&long=1", undefined, false, true);
    const xs = (await frames(calm, ".nb-toggle")).map((p) => p.x);
    assert.ok(new Set(xs.slice(3)).size === 1, `reduced motion: at once: ${xs}`);
    await calm.close();
  });

test("the place Alex reads stays in view when the area opens and closes", async () => {
  for (const width of [1926, 955]) {
    const page = await open(width, "btw=1&long=1");
    await page.locator(".rd-scr").first().hover();
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(300);
    const top = () => page.evaluate(() => {
      const box = document.querySelector(".rd-ses-c > .rd-scr")!.getBoundingClientRect();
      const m = [...document.querySelectorAll(".rd-ses-c .rd-chat [data-message-id]")].find((e) => e.getBoundingClientRect().bottom > box.top + 20)!;
      return m.getAttribute("data-message-id");
    });
    const was = await top();
    await show(page, "unter");
    await page.waitForTimeout(500);
    assert.equal(await top(), was, `${width}px: opened`);
    await page.locator(".nb-head .nb-x").click();
    await page.waitForTimeout(500);
    assert.equal(await top(), was, `${width}px: closed`);
    await page.close();
  }
});

for (const width of [1926, 955])
  test(`the side question: Kopieren clear of the two buttons, the hint whole at the top and fading under the title (${width}px)`, async () => {
    const page = await open(width, "btw=1&long=1", "btw");
    const g = await page.evaluate(() => {
      const acts = document.querySelector(".is-btw .rd-btw-acts")!;
      const copy = acts.parentElement!.querySelector(".rd-cpybar .rd-cpy, .rd-cpybar button")!.getBoundingClientRect();
      return { gap: acts.getBoundingClientRect().top - copy.bottom, hit: document.elementFromPoint(copy.left + copy.width / 2, copy.top + copy.height / 2)?.closest("button")?.textContent };
    });
    assert.ok(g.gap >= 8, `Kopieren stands ${g.gap}px above the buttons`);
    assert.ok(!/übernehmen/.test(g.hit ?? ""), "its middle is its own");
    const hint = () => page.evaluate(() => {
      const s = document.querySelector<HTMLElement>(".is-btw .rd-scr")!;
      return { above: document.querySelector(".is-btw .rd-btw-hint")!.getBoundingClientRect().top - s.getBoundingClientRect().top, fade: getComputedStyle(s).getPropertyValue("--scroll-fade").trim(), mask: getComputedStyle(s).maskImage };
    });
    const to = (y: number) => page.evaluate((y) => void (document.querySelector(".is-btw .rd-scr")!.scrollTop = y), y);
    await page.locator(".is-btw .rd-scr").hover();
    await page.mouse.wheel(0, -20);
    await to(30);
    await page.waitForTimeout(400);
    const mid = await hint();
    assert.equal(mid.fade, "12px", "scrolled: it fades out like the session's chat");
    assert.match(mid.mask, /gradient/);
    await to(0);
    await page.waitForTimeout(400);
    const top = await hint();
    assert.ok(top.above >= 0 && ["", "0px"].includes(top.fade), `at the top: whole, no fade ${JSON.stringify(top)}`);
    // hiding the area and ending the side question do not look the same
    const [hide, end] = await page.evaluate(() => [".nb-head .nb-x", ".rd-pane-sub button"].map((s) => { const b = document.querySelector(`.is-btw ${s}`)!; return { text: b.textContent, icon: !!b.querySelector("svg"), tip: b.getAttribute("data-tip") }; }));
    assert.equal(hide.tip, "Nebenbereich schließen · Esc");
    assert.deepEqual([end.text, end.icon], ["Beenden", false]);
    await page.close();
  });

// Where a session from Jeff's page belongs (Alex, 29 Dec; views/AreaAsk.tsx): Jeff asks above the composer, one click
// settles it; what he chose himself stands in the head and can be changed there.
const posts = (page: Page) => page.evaluate(() => (window as unknown as { posts: unknown[] }).posts);
describe("Bereich automatisch", { concurrency: 3 }, () => {
  test("the question: on the chat's lane, nothing cut, hit areas 40px and apart, at every width", async () => {
    const page = await open(1900, "ask=1");
    await freeWidth(page);
    for (const w of [300, 360, 420, 560, 1000]) {
      await at(page, w);
      const g = await page.evaluate(() => {
        const row = document.querySelector(".rd-aask")!;
        const r = row.getBoundingClientRect();
        const chat = document.querySelector(".rd-chat")!.getBoundingClientRect();
        const comp = document.querySelector(".rd-ses-c .rd-scomp")!.getBoundingClientRect();
        const box = [...row.querySelectorAll<HTMLElement>("button")].map((e) => {
          const b = e.getBoundingClientRect();
          const c = getComputedStyle(e, "::before");
          return { l: b.left + parseFloat(c.left), r: b.right - parseFloat(c.right), t: b.top + parseFloat(c.top), b: b.bottom - parseFloat(c.bottom), hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest("button") === e, inside: b.right <= r.right + 0.5 };
        });
        const cross = box.some((a, i) => box.slice(i + 1).some((c) => Math.min(a.r, c.r) - Math.max(a.l, c.l) > 0.5 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 0.5));
        return { n: box.length, edge: Math.abs(r.left - chat.left) <= 1 && Math.abs(r.right - chat.right) <= 1, above: r.bottom <= comp.top + 0.5, tall: Math.min(...box.map((b) => b.b - b.t)), cross, ok: box.every((b) => b.hit && b.inside) };
      });
      assert.deepEqual(g, { n: 4, edge: true, above: true, tall: 40, cross: false, ok: true }, `${w}px`);
      assert.deepEqual((await lanes(page)).flatMap((l) => l.bad), []);
    }
    await page.close();
  });
  for (const [name, want] of [["Muster App · Fehler", { area: "app", project: "fein" }], ["Privat", { area: "privat" }], ["Ohne Bereich", { area: null }]] as const)
    test(`one click settles it: ${name}`, async () => {
      const page = await open(1100, "ask=1");
      await page.locator(".rd-aask button", { hasText: name }).click();
      await page.waitForSelector(".rd-aask", { state: "detached" });
      assert.deepEqual(await posts(page), [["move", want]]);
      await page.close();
    });
  test("Jeff's own choice: Bereich and project in the head, the menu changes the Bereich", async () => {
    const page = await open(1440, "area=auto");
    const pill = page.locator(".rd-pauto");
    assert.match((await pill.textContent())!, /Muster App · Fehler.*automatisch/);
    assert.equal(await page.locator(".rd-aask").count(), 0);
    await pill.locator(".rd-pauto-c").click();
    await page.locator(".rd-ctxm:not(.out) .rd-mi", { hasText: "Musterfirma" }).click();
    await page.waitForSelector(".rd-pauto", { state: "detached" });
    assert.deepEqual(await posts(page), [["move", { area: "firma" }]]);
    await page.close();
  });
  test("Jeff's own choice never runs over", async () => {
    const page = await open(1900, "area=auto&run=1&srv=2");
    await freeWidth(page);
    for (let w = 300; w <= 1000; w += 50) clean(await at(page, w), "Bereich automatisch");
    await page.close();
  });
  test("a question that was put away says so and comes back with one click", async () => {
    const page = await open(955, "hidden=1");
    assert.match((await page.locator(".rd-aask").textContent())!, /Ausgeblendet/);
    await page.getByRole("button", { name: "Wieder zeigen" }).click();
    await page.waitForSelector(".rd-aask", { state: "detached" });
    assert.deepEqual(await posts(page), [["archive", { archived: false }]]);
    await page.close();
  });
});
