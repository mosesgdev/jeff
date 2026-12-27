// A project with its coordinator (Alex, 22 Dec; headless Chrome, never a window on screen; made-up data from
// web/test/bereich/main.tsx): the conversation in the middle with reports as one short line each and the instruction
// never shown, beside it "Sessions" (Braucht dich, Läuft, Wartet, Fertig; the coordinator itself not) and "Kontext",
// about 440px wide at 1440 and a sheet from the right up to 1100; the settings; projects without it unchanged.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";
import { headGeometry, type HeadGeometry } from "./kopf/geometry.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/bereich", cacheDir: import.meta.dirname + "/../../node_modules/.vite-bereich-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function open(width: number, q: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?" + q);
  await page.waitForSelector(".rd-phead-sub");
  await page.waitForTimeout(500);
  assert.deepEqual(errors, []);
  return page;
}

test("the conversation: reports as short lines with the session's name, the instruction never shown", async () => {
  const page = await open(1440, "v=koordinator");
  assert.equal(await page.locator(".rd-phead-sub").first().textContent(), "Koordinator an");
  await page.waitForSelector(".rd-rep");
  const reps = await page.locator(".rd-rep .rd-rep-n").allTextContents();
  assert.deepEqual(reps, ["Slash-Befehle im Composer", "Eingang: Erledigtes kommt zurück"]);
  const text = (await page.locator(".rd-chat").textContent()) ?? "";
  assert.ok(!text.includes("[Koordinator"), "the instruction stays hidden");
  assert.ok(!text.includes("Session-Id"), "no raw report block");
  assert.ok(((await page.locator(".rd-scomp").first().innerHTML()) ?? "").includes("Aufgabe oder Frage an Jeff"));
  // the session's own side column (Agenten, Frühere Sessions) does not stand beside it
  assert.equal(await page.locator(".rd-ses-b > .rd-side").count(), 0);
  await page.close();
});

test("Sessions: every session of the project in its group, the coordinator not, the waiting one removable", async () => {
  const page = await open(1440, "v=koordinator");
  const side = page.locator("aside.rd-side.coord");
  const w = (await side.boundingBox())!.width;
  assert.ok(w >= 420 && w <= 440, `about 440px wide, is ${w}`);
  const heads = (await side.locator(".rd-cs-h").allTextContents()).map((t) => t.replace(/\s*·.*/, ""));
  assert.deepEqual(heads, ["Braucht dich", "Läuft", "Wartet", "Fertig"]);
  const titles = await side.locator(".rd-cs-t .rd-tr").allTextContents();
  assert.ok(!titles.some((t) => t.startsWith("Koordinator")), "the coordinator is not a row");
  assert.ok(titles.includes("Export bricht bei langen Listen ab"), "the waiting task shows");
  assert.equal(await side.getByRole("button", { name: "„Export bricht bei langen Listen ab“ aus der Schlange nehmen" }).count(), 1);
  // "Kontext": the project's cards, Projektkontext first
  await side.getByRole("tab", { name: "Kontext" }).click();
  await page.waitForSelector(".rd-cs-ctx .rd-sc");
  assert.match((await side.locator(".rd-cs-ctx .rd-sc").first().textContent()) ?? "", /^Projektkontext/);
  await page.close();
});

// Alex, 23 Dec: "Das ist nur ein Chat. Wo ist meine Sidebar mit Projektkontext, Artefakten und Sessions?!"
const col = (page: Page) => page.locator(".rd-withside > aside.rd-side.coord");
for (const [w, min, max] of [[955, 318, 322], [1100, 318, 322], [1440, 420, 440], [1910, 430, 440]] as const)
  for (const off of [false, true])
    test(`${w}px${off ? ", jeff.side.off=1" : ""}: the column stands beside the conversation, about ${max}px`, async () => {
      const page = await open(w, "v=koordinator" + (off ? "&side=off" : ""));
      assert.ok(await col(page).isVisible(), "visible beside it");
      const box = (await col(page).boundingBox())!;
      assert.ok(box.width >= min && box.width <= max, `width ${box.width}`);
      const chat = (await page.locator(".rd-coord").boundingBox())!;
      assert.ok(chat.x + chat.width <= box.x + 1, "beside, not over the conversation");
      assert.ok(chat.width >= 480, `the conversation keeps room: ${chat.width}`);
      assert.equal(await page.locator(".rd-side-sheet").count(), 0);
      assert.equal(await page.getByRole("button", { name: "Sessions und Kontext" }).count(), 0, "no opener while it is open");
      assert.equal(await page.getAttribute('button[aria-label="Seitenspalte"]', "aria-pressed"), "true");
      await page.close();
    });

test("closed by its own choice: the head says „Sessions und Kontext“ and opens it again; the navbar switch too", async () => {
  const page = await open(1440, "v=koordinator&coordoff=1");
  assert.equal(await col(page).count(), 0);
  const btn = page.getByRole("button", { name: "Sessions und Kontext" });
  assert.ok(await btn.isVisible());
  await btn.click();
  await col(page).waitFor();
  await page.click('button[aria-label="Seitenspalte"]');
  await page.waitForTimeout(100);
  assert.equal(await col(page).count(), 0);
  assert.ok(await btn.isVisible());
  await page.close();
});

test("below 900px: closed, the head's button opens the sheet from the right with its tabs", async () => {
  const page = await open(860, "v=koordinator");
  assert.equal(await page.locator("aside.rd-side.coord").count(), 0);
  await page.getByRole("button", { name: "Sessions und Kontext" }).click();
  await page.waitForSelector(".rd-side-sheet aside.rd-side.coord");
  assert.equal(await page.locator(".rd-side-sheet [role=tab]").count(), 3);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".rd-side-sheet").count(), 0);
  await page.close();
});

test("Artefakte: a tab of its own, newest first with title and session, a click opens it", async () => {
  const page = await open(1440, "v=koordinator");
  const tab = page.getByRole("tab", { name: /^Artefakte/ });
  assert.equal((await tab.textContent())?.trim(), "Artefakte · 3");
  const tb = (await tab.boundingBox())!;
  assert.ok(tb.y + tb.height < 900, "found without scrolling");
  await tab.click();
  const rows = page.locator("aside.rd-side.coord .rd-art-row");
  assert.deepEqual(await rows.locator(".rd-cs-t").allTextContents(), ["Fehlerliste mit Prioritäten", "Ablauf: Erledigtes im Eingang", "Testplan Zitat-Popover"]);
  assert.match((await rows.first().locator(".rd-cs-l").textContent()) ?? "", /Dokument · Koordinator Fehler/);
  await rows.nth(1).click();
  assert.deepEqual(await page.evaluate(() => (window as unknown as { opened: string[] }).opened), ["https://claude.ai/artifact/demo-flow-02"]);
  await page.close();
});

test("a project without coordinator: Artefakte as a card under Projektkontext, in sight", async () => {
  const page = await open(1440, "v=projekt");
  const card = page.locator("aside.rd-side.ctx .rd-art-card");
  await card.waitFor();
  const b = (await card.boundingBox())!;
  assert.ok(b.y < 900, "in sight without scrolling");
  assert.equal(await card.locator(".rd-art-row").count(), 3);
  await page.close();
});

test("before the first message: a calm page with the composer, the sessions beside it", async () => {
  const page = await open(1440, "v=koordinator-leer");
  assert.ok(await page.locator(".rd-coord-hello").isVisible());
  assert.ok(((await page.locator(".rd-coord-comp").innerHTML()) ?? "").includes("Aufgabe oder Frage an Jeff"));
  assert.equal(await page.locator(".rd-cs-row.wait").count(), 0);
  await page.close();
});

test("Einstellungen: the switch, sessions at once 1 to 5, the context budget only as a statement, the page", async () => {
  const page = await open(1440, "v=einstellungen");
  assert.equal(await page.locator(".rd-phead-sub").first().textContent(), "Einstellungen");
  assert.equal(await page.getByRole("switch", { name: "Koordinator" }).getAttribute("aria-checked"), "true");
  await page.locator(".rd-pset-pick").click();
  await page.waitForTimeout(150);
  assert.deepEqual(await page.locator('[role="menu"] [role="menuitem"], .rd-ctx button').allTextContents().then((x) => x.map((t) => t.trim()).filter(Boolean)), ["höchstens 1", "höchstens 2", "höchstens 3", "höchstens 4", "höchstens 5"]);
  await page.keyboard.press("Escape");
  const budget = page.getByText("höchstens 1.500 Tokens");
  assert.equal(await budget.evaluate((e) => e.tagName), "SPAN");
  assert.equal(await page.getByRole("button", { name: "Öffnen", exact: true }).count(), 1);
  await page.close();
});

test("a project without coordinator stays as it was, with one quiet offer and Einstellungen in its menu", async () => {
  const page = await open(1440, "v=projekt");
  assert.notEqual(await page.locator(".rd-phead-sub").first().textContent(), "Koordinator an");
  assert.equal(await page.locator(".rd-coord, aside.rd-side.coord").count(), 0);
  assert.match((await page.locator(".bd-offer").textContent()) ?? "", /Koordinator einschalten/);
  await page.getByRole("button", { name: /^Mehr zu/ }).click();
  await page.waitForTimeout(150);
  assert.ok(await page.getByText("Einstellungen", { exact: true }).isVisible());
  await page.close();
});

// Alex, 23 Dec: "Das Umstellen funktioniert nicht": the save took seconds and the switch showed the old state meanwhile.
const sw = (page: Page) => page.getByRole("switch", { name: "Koordinator" });
const track = (page: Page) => page.locator(".rd-pset-sw > .rd-sw").evaluate((e) => getComputedStyle(e).backgroundColor);

test("the switch flips on the click while the save still runs (2 s), and stays after it", async () => {
  const page = await open(1440, "v=einstellungen&save=slow");
  const onBg = await track(page);
  const t = Date.now();
  await sw(page).click();
  await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute("aria-checked") === "false");
  assert.ok(Date.now() - t < 500, `flipped after ${Date.now() - t} ms`);
  await page.waitForTimeout(300); // the track's colour fades over 200ms
  assert.notEqual(await track(page), onBg, "on and off look different");
  assert.ok(await sw(page).isEnabled(), "not locked while saving");
  await page.waitForTimeout(2000);
  assert.equal(await sw(page).getAttribute("aria-checked"), "false");
  assert.equal(await page.locator(".rd-pset-err").count(), 0);
  await page.close();
});

test("Sessions gleichzeitig changes on the pick as well", async () => {
  const page = await open(1440, "v=einstellungen&save=slow");
  await page.locator(".rd-pset-pick").click();
  await page.waitForTimeout(150);
  await page.getByText("höchstens 5", { exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".rd-pset-pick").getAttribute("aria-label"), "Sessions gleichzeitig: höchstens 5");
  await page.close();
});

test("two quick clicks end where the second put it, both saved in order", async () => {
  const page = await open(1440, "v=einstellungen");
  await sw(page).click();
  await sw(page).click();
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  await page.waitForTimeout(400);
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  assert.deepEqual(await page.evaluate(() => (window as unknown as { saved: { coordinator?: boolean }[] }).saved.map((x) => x.coordinator)), [false, true]);
  await page.close();
});

test("the save fails: the switch goes back and the reason stays visible", async () => {
  const page = await open(1440, "v=einstellungen&save=fail");
  await sw(page).click();
  assert.equal(await sw(page).getAttribute("aria-checked"), "false");
  await page.waitForSelector(".rd-pset-err", { timeout: 4000 });
  assert.equal(await sw(page).getAttribute("aria-checked"), "true");
  assert.match((await page.locator(".rd-pset-err").textContent()) ?? "", /^Nicht gespeichert: \/ops ist gerade beschäftigt/);
  assert.equal(await page.locator(".rd-pset-err").getAttribute("role"), "alert");
  await page.close();
});

test("on and off apart at a glance, light and dark: on is the ink colour, off an empty track", async () => {
  for (const dark of ["", "&dark=1"]) {
    const page = await open(1440, "v=einstellungen&save=slow" + dark);
    const on = await track(page);
    const ink = await page.locator(".rd-pset-t").first().evaluate((e) => getComputedStyle(e).color);
    assert.equal(on, ink, "on = ink");
    await sw(page).click();
    await page.waitForTimeout(300);
    const off = await track(page);
    assert.match(off, /rgba\(\d+, \d+, \d+, 0\.0\d+\)/, `off is an almost empty track, is ${off}`);
    await page.close();
  }
});

test("no sideways scroll: the conversation's column is exactly as wide as its content at 1100, 1440 and 1600 px", async () => {
  // The chat scroller reaches 4px into its column's inset (rings stay whole); without an inset the coordinator's column
  // pushed the page 4px wide (UX-Rundgang "projekt", 23 Dec: .rd-ses-c 748>744). It has the session's 12px now.
  for (const width of [1100, 1440, 1600]) {
    const page = await open(width, "v=koordinator");
    await page.waitForSelector(".rd-coord .rd-ses-c > .rd-scr");
    const over = await page.evaluate(() =>
      [".rd-split-l", ".rd-coord", ".rd-ses-row", ".rd-ses-col", ".rd-ses-c"]
        .map((sel) => [sel, document.querySelector<HTMLElement>(sel)] as const)
        .filter(([, e]) => e && e.scrollWidth > e.clientWidth)
        .map(([sel, e]) => `${sel} ${e!.scrollWidth}>${e!.clientWidth}`),
    );
    assert.deepEqual(over, [], `${width}px`);
    const [chat, dock] = await page.evaluate(() => [".rd-scr", ".rd-dock"].map((s) => { const r = document.querySelector(".rd-coord .rd-ses-c > " + s)!.getBoundingClientRect(); return [r.top, r.bottom]; }));
    assert.ok(chat[1] <= dock[0] && dock[1] - dock[0] === 40, `the chat ends above the pill's row: ${chat} | ${dock}`);
    await page.close();
  }
});

// Alex, 27 Dec: a click on a link card in the coordinator's chat did nothing he could see: the page waited in the Browser
// section, but the coordinator's head had no "Link im Browser". Nothing opens by itself here either (DESIGN.md
// "Nebenbereich"); the button shows the page.
const hint = (page: Page) => page.locator(".rd-coord-h .nb-hint");
const web = (page: Page) => page.locator(".rd-coord .rd-pane.is-web:not([hidden])");
const LINKS = [
  ["::browser", ".rd-chat .rd-vrow, .rd-chat button:has-text('Muster, Vorschau')", "https://example.com/vorschau"],
  ["::artifact", ".rd-chat :is(a, button):has-text('Fehlerliste mit Prioritäten')", "https://claude.ai/artifact/demo-plan-01"],
  ["link in the text", '.rd-chat a[href="https://example.com/ablauf"]', "https://example.com/ablauf"],
] as const;
for (const [name, sel, to] of LINKS)
  test(`${name}: the click shows „Link im Browser“ in the coordinator's head, that opens exactly this page`, async () => {
    const page = await open(1440, "v=koordinator&links=1");
    page.setDefaultTimeout(5000);
    await page.locator(sel).first().click();
    await hint(page).waitFor();
    assert.equal(await web(page).count(), 0, "nothing opens by itself");
    await hint(page).click();
    await web(page).waitFor();
    assert.deepEqual(await page.evaluate(() => (window as unknown as { tabs: string[] }).tabs), [to]);
    assert.equal(await hint(page).count(), 0, "the page is in front: no hint");
    await page.close();
  });

/** Chat column, open page and coordinator column: how wide each is, what lies on another, what runs sideways. */
const beside = (page: Page) =>
  page.evaluate(() => {
    const box = (sel: string) => {
      const e = [...document.querySelectorAll<HTMLElement>(sel)].find((x) => x.getClientRects().length);
      const r = e?.getBoundingClientRect();
      return r ? { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) } : null;
    };
    const chat = box(".rd-coord .rd-ses-col")!;
    const web = box(".rd-coord .rd-pane");
    const col = box(".rd-withside > aside.rd-side.coord");
    const order = [chat, web, col].filter((x) => x !== null);
    const bad = order.slice(1).flatMap((x, i) => (order[i].r > x.l + 1 ? [`${order[i].r} > ${x.l}`] : []));
    if (order.at(-1)!.r > innerWidth) bad.push("past the window");
    for (const sel of [".rd-withside", ".rd-split", ".rd-split-l", ".rd-coord", ".rd-ses-row", ".rd-ses-col", ".rd-ses-c"]) {
      const e = document.querySelector<HTMLElement>(sel);
      if (e && e.scrollWidth > e.clientWidth) bad.push(`${sel} ${e.scrollWidth}>${e.clientWidth}`);
    }
    return { chat, web, col, bad };
  });

for (const width of [1600, 1440, 1280, 1279, 1100, 955])
  test(`${width}px: the browser beside the coordinator lies on nothing; ×, Esc and ⌥⌘B bring the view back as it was`, async () => {
    const page = await open(width, "v=koordinator&links=1");
    page.setDefaultTimeout(5000);
    await page.getByRole("tab", { name: "Kontext" }).click();
    await page.waitForTimeout(200);
    const was = await beside(page);
    assert.ok(was.col && !was.web);
    await page.locator('.rd-chat a[href="https://example.com/ablauf"]').click();
    await hint(page).click();
    for (const close of ["×", "Escape", "Meta+Alt+KeyB"]) {
      await web(page).waitFor();
      await page.waitForTimeout(400); // the page's width glides (220ms)
      const now = await beside(page);
      assert.deepEqual(now.bad, [], JSON.stringify(now));
      // text and composer keep 12px to the sheet's edge and to the divider
      const inset = await page.evaluate(() => { const c = document.querySelector(".rd-coord .rd-ses-col")!.getBoundingClientRect(); return [".rd-chat", ".rd-scomp"].map((s) => { const r = document.querySelector(".rd-coord " + s)!.getBoundingClientRect(); return [r.left - c.left, c.right - r.right, s === ".rd-scomp" ? c.bottom - r.bottom : 12].map(Math.round); }); });
      assert.ok(inset.flat().every((n) => n >= 12), `12px inset: ${JSON.stringify(inset)}`);
      assert.ok(now.chat.w >= 360, `the chat keeps 360px, is ${now.chat.w}`);
      assert.ok(now.web!.w >= 480, `the page keeps 480px, is ${now.web!.w}`);
      assert.equal(!!now.col, width >= 1280, "the column stays only where it fits");
      assert.equal(await page.getAttribute('button[aria-label="Seitenspalte"]', "aria-pressed"), String(width >= 1280));
      if (close === "×") await page.locator(".rd-coord .nb-x").click();
      else await page.keyboard.press(close);
      await page.waitForTimeout(400);
      assert.deepEqual(await beside(page), was, `${close}: as before`);
      assert.equal(await page.getByRole("tab", { name: "Kontext" }).getAttribute("aria-selected"), "true", "the column keeps its tab");
      await page.keyboard.press("Meta+Alt+KeyB"); // and the page comes back
    }
    await page.close();
  });

test("no room for the column beside the browser: „Sessions und Kontext“ lays it over; Esc takes it first, then the browser", async () => {
  const page = await open(1100, "v=koordinator&links=1");
  page.setDefaultTimeout(5000);
  await page.keyboard.press("Meta+Alt+KeyB");
  await page.locator('.rd-chat a[href="https://example.com/ablauf"]').click();
  await web(page).waitFor();
  await page.getByRole("button", { name: "Sessions und Kontext" }).click();
  await page.waitForSelector(".rd-side-sheet aside.rd-side.coord");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.deepEqual([await page.locator(".rd-side-sheet").count(), await web(page).count()], [0, 1]);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.equal(await web(page).count(), 0);
  assert.ok(await col(page).isVisible());
  await page.close();
});

test("a narrow head: „Link im Browser“ stays, also beside „Sessions und Kontext“; the project's name gives way first", async () => {
  const page = await open(1440, "v=koordinator&links=1&coordoff=1");
  page.setDefaultTimeout(5000);
  await page.addStyleTag({ content: ".rd .rd-coord{flex:0 0 var(--tw)!important}" });
  await page.evaluate(() => (document.querySelector(".rd-coord-h h1")!.textContent = "Ein Projekt mit einem wirklich langen Namen, der nie ganz passt"));
  for (const w of [1000, 700, 560, 480, 420, 360]) {
    await page.evaluate((w) => document.documentElement.style.setProperty("--tw", `${w}px`), w);
    await page.locator('.rd-chat a[href="https://example.com/ablauf"]').click(); // the hint goes after 6 s: a fresh one
    await hint(page).waitFor();
    await page.waitForTimeout(100);
    const g = (await page.evaluate(headGeometry)) as HeadGeometry;
    assert.deepEqual(g.bad, [], `${w}px (${g.items.join(" | ")})`);
    for (const name of ["Link im Browser", "Sessions und Kontext"]) assert.ok(await page.locator(".rd-coord-h").getByRole("button", { name }).isVisible(), `${name} bei ${w}px`);
    const [cut, word] = await page.evaluate(() => { const h = document.querySelector(".rd-coord-h h1")!; return [h.scrollWidth > h.clientWidth, !!document.querySelector(".nb-hint > span")!.getClientRects().length]; });
    assert.ok(word || cut, `${w}px: the name is cut before the button loses its word`);
  }
  await page.close();
});
