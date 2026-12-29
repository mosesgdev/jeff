// The ways between Bereich, project, coordinator, session and Unter-Session (Alex, 29 Dec: from inside a Bereich, one
// click to where he wants to go), on the whole real app with made-up data (web/test/telefon, `?wege`): "Bereich
// wählen" opens on a press anywhere on it whatever runs, the project's name leads to its coordinator and the list stays,
// its arrow folds, the way back to the session, the session's own artifacts. Headless Chrome, never a window on screen.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { fakeLive } from "./livecall/fake.ts";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/telefon", publicDir: import.meta.dirname + "/../public", cacheDir: import.meta.dirname + "/../../node_modules/.vite-wege-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/?wege`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function open(view: string, o: { width?: number; call?: boolean } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: o.width ?? 1440, height: 860 } });
  page.setDefaultTimeout(8000);
  if (o.call) await page.addInitScript(fakeLive, { answer: "video" });
  await page.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await page.goto(url + "#" + encodeURIComponent(view));
  await page.waitForSelector("header.tb");
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".rd-rail").count(), 0, "the navbar, never the rail");
  return page;
}
const at = (page: Page) => page.evaluate(() => decodeURIComponent(location.hash.slice(1)));
const line = (page: Page, name: string) => page.locator(".st-ph", { has: page.locator(".st-pn", { hasText: new RegExp(`^${name}$`) }) });
const back = (page: Page) => page.locator(".rd-coord-h > .rd-back, .rd-phead > .rd-back").first();
const listLeft = (page: Page) => page.$eval(".rd-split-l", (e) => Math.round(e.getBoundingClientRect().width));

// ---- "Bereich wählen" ----
type Run = { name: string; view: string; run?: boolean; call?: boolean; width?: number };
const RUNS: Run[] = [
  { name: "ruhig", view: "heute" },
  { name: "Session läuft", view: "jeff", run: true },
  { name: "Anruf mit Bildschirmfreigabe", view: "heute", call: true },
  { name: "beides, Session offen", view: "bereich:nord|hermes~angebot", run: true, call: true },
  { name: "beides, 955px", view: "bereich:nord", run: true, call: true, width: 955 },
];
for (const c of RUNS)
  test(`"Bereich wählen" opens on a press anywhere on it: ${c.name}`, async () => {
    const page = await open(c.view, c);
    if (c.call) {
      await page.getByRole("button", { name: "Jeff anrufen" }).click();
      await page.click("section.rd-live .share");
      await page.waitForSelector("section.rd-live .share.on");
      await page.evaluate(() => void setInterval(() => (window as any).live.emit({ type: "session.input_transcript.delta", delta: "wort " }), 60));
    }
    // the session's events come in while he presses; its state flips, so the Eingang's count beside the button changes
    if (c.run)
      await page.evaluate(() => {
        let i = 0;
        const s = { id: "hermes~planung", harness: "hermes", native: "planung", area: "nord", title: "Planung", seenAt: 1, createdAt: 1, project: "messe", item: null, buzz: null, parent: null, ask: null, asks: false, answer: "" };
        setInterval(() => (i++, (window as any).__live({ t: "session.changed", session: { ...s, state: i % 40 < 30 ? "running" : "waiting", stateAt: Date.now(), updatedAt: Date.now(), preview: "Schritt " + i } })), 40);
      });
    await page.evaluate(() => {
      const w = window as any;
      for (const t of ["pointerdown", "pointerup", "click"]) window.addEventListener(t, (e: any) => (w.ev ??= []).push(`${t}@${e.clientX.toFixed(1)},${e.clientY.toFixed(1)} ${e.target.className?.baseVal ?? e.target.className}`), true);
    });
    const missed: string[] = [];
    for (const fy of [0.02, 0.5, 0.98])
      for (const fx of [0.005, 0.03, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.97, 0.995]) {
        const b = (await page.locator(".tb-sel").boundingBox())!;
        await page.evaluate(() => void ((window as any).ev = []));
        await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
        await page.mouse.down();
        await page.waitForTimeout(60);
        await page.mouse.up();
        await page.waitForTimeout(20);
        const hit = ((await page.evaluate(() => (window as any).ev[0])) as string) ?? "";
        // moved by the count between looking and pressing: that press was on the neighbour, not on the button
        const moved = (await page.locator(".tb-sel").boundingBox())!.x !== b.x && !/tb-sel|tb-an/.test(hit);
        if (!(await page.locator(".tb-area .tb-menu").count()) && !moved) missed.push(`${fx},${fy}: ${(await page.evaluate(() => (window as any).ev)).join(" | ")}`);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tb-menu", { state: "detached" });
      }
    assert.deepEqual(missed, []);
    await page.close();
  });

test('"Bereich wählen": a second press closes it, the keyboard opens it once, nothing shrinks under the pointer', async () => {
  const page = await open("bereich:nord");
  const sel = page.locator(".tb-sel");
  await sel.click();
  assert.equal(await page.locator(".tb-area .tb-menu").count(), 1);
  await sel.click();
  assert.equal(await page.locator(".tb-area .tb-menu").count(), 0);
  await sel.focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".tb-area .tb-menu").count(), 1);
  await page.keyboard.press("Escape");
  const b = (await sel.boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + 10);
  await page.mouse.down();
  await page.waitForTimeout(250);
  assert.equal((await sel.boundingBox())!.width, b.width);
  await page.mouse.up();
  await page.close();
});

test("the menu lists the coordinators under their Bereich, one click opens one; closed ones and projects without one are not there", async () => {
  const page = await open("heute");
  await page.locator(".tb-sel").click();
  const rows = await page.locator(".tb-area .tb-menu [role=menuitem]").evaluateAll((es) => es.map((e) => (e.classList.contains("tb-co") ? "  " : "") + e.querySelector(".tb-an")!.textContent));
  assert.deepEqual(rows, ["Kunde Nord", "  Messe", "Kunde Süd", "  Filiale", "Kunde West"]);
  await page.getByRole("menuitem", { name: "Koordinator Filiale, Kunde Süd" }).click();
  assert.equal(await at(page), "bereich:sued/filiale");
  await page.waitForSelector(".rd-coord-hello");
  await page.close();
});

// ---- the coordinator in one click ----
test("the project's name opens its coordinator beside the list, also from another project's session; one click back", async () => {
  const page = await open("bereich:nord|hermes~regale");
  const w = await listLeft(page);
  await page.$eval(".st", (e) => void ((e as any).mark = 1));
  await line(page, "Messe").locator(".st-hb").click();
  await page.waitForSelector(".rd-split-r .rd-coord");
  assert.equal(await at(page), "bereich:nord/messe|koordinator");
  assert.equal(await listLeft(page), w, "the list keeps its place and width");
  assert.equal(await page.$eval(".st", (e) => (e as any).mark), 1, "it is the same list, not a new one");
  assert.equal(await line(page, "Messe").locator(".st-hb").getAttribute("aria-current"), "true");
  assert.equal(await page.locator('.st-row[data-id="hermes~koord"]').count(), 0, "the coordinator is the project's line, not a row in it");
  assert.equal(await page.locator('.st-row[data-id="hermes~kind"]').count(), 1, "its sessions stand in the project");
  // the way back is the session, also after a reload
  await page.reload();
  await page.waitForSelector(".rd-split-r .rd-coord-h");
  assert.match((await back(page).textContent())!, /Regale zählen/);
  await back(page).click();
  assert.equal(await at(page), "bereich:nord|hermes~regale");
  // Zurück and Vor of the navbar
  await page.getByRole("button", { name: /^Zurück \(/ }).click();
  await page.waitForSelector(".rd-split-r .rd-coord-h");
  assert.match((await back(page).textContent())!, /Regale zählen/);
  await page.getByRole("button", { name: /^Vor \(/ }).click();
  await page.waitForSelector('.st-row.on[data-id="hermes~regale"]');
  await page.close();
});

test("settings beside the list and back keep the list and the way to the session; Esc is the way back too", async () => {
  const page = await open("bereich:nord|hermes~regale");
  await line(page, "Messe").locator(".st-hb").click();
  await page.getByRole("button", { name: "Mehr zu Messe" }).last().click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await page.waitForSelector(".rd-split-r .rd-pset");
  // back from the settings is the project, by its button and by Esc; the menu leads to the Bereich
  assert.equal(await back(page).getAttribute("aria-label"), "Zurück zu Messe");
  await page.locator(".rd-split-r .rd-h1").click();
  await page.keyboard.press("Escape");
  await page.waitForSelector(".rd-split-r .rd-coord");
  await page.getByRole("button", { name: "Mehr zu Messe" }).last().click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await page.waitForSelector(".rd-split-r .rd-pset");
  await page.getByRole("button", { name: "Mehr zu Messe" }).last().click();
  await page.getByRole("menuitem", { name: "Alle Projekte in Kunde Nord" }).waitFor();
  await page.keyboard.press("Escape");
  await back(page).click();
  await page.waitForSelector(".rd-split-r .rd-coord");
  assert.match((await back(page).textContent())!, /Regale zählen/);
  await page.locator(".rd-split-r .rd-h1").click();
  await page.keyboard.press("Escape");
  assert.equal(await at(page), "bereich:nord|hermes~regale");
  await page.close();
});

test("a project without coordinator opens its page, with the way back to the session", async () => {
  const page = await open("bereich:nord|hermes~angebot");
  await line(page, "Lager").locator(".st-hb").click();
  assert.equal(await at(page), "bereich:nord/lager");
  assert.equal(await page.locator(".rd-phead .rd-h1").textContent(), "Lager");
  assert.match((await back(page).textContent())!, /Angebot für Nord prüfen/);
  await back(page).click();
  assert.equal(await at(page), "bereich:nord|hermes~angebot");
  await page.close();
});

test("the arrow folds and unfolds without leaving the session; its touch is 40px and never over the name or '+'", async () => {
  const page = await open("bereich:nord|hermes~angebot");
  const lager = line(page, "Lager");
  const tog = lager.locator(".st-tog");
  assert.equal(await tog.getAttribute("aria-expanded"), "false");
  await tog.click();
  assert.equal(await tog.getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator('.st-row[data-id="hermes~regale"]').count(), 1);
  await tog.click();
  assert.equal(await tog.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".st-ss").count(), 0, "all folded");
  assert.equal(await at(page), "bereich:nord|hermes~angebot");
  // what a click finds along the line: the name, "+", the arrow, each in one piece
  await lager.hover();
  await page.waitForTimeout(250);
  const seen = await lager.evaluate((e) => {
    const b = e.getBoundingClientRect();
    const n: Record<string, number> = {};
    const order: string[] = [];
    for (let x = b.left + 1; x < b.right; x++) {
      const k = document.elementFromPoint(x, b.top + b.height / 2)?.closest("button")?.className ?? "-";
      n[k] = (n[k] ?? 0) + 1;
      if (order.at(-1) !== k) order.push(k);
    }
    return { n, order };
  });
  assert.deepEqual(seen.order, ["st-hb", "st-act", "st-tog"]);
  assert.ok(seen.n["st-tog"] >= 36, `arrow ${seen.n["st-tog"]}px`);
  // "Ohne Projekt" only folds, on its name too
  await line(page, "Ohne Projekt").locator(".st-hb").click();
  assert.equal(await page.locator('.st-row[data-id="hermes~lose"]').count(), 1);
  assert.equal(await at(page), "bereich:nord|hermes~angebot");
  await page.close();
});

test("the head's project leads to the coordinator; the arrow beside it changes the assignment", async () => {
  const page = await open("bereich:nord|hermes~angebot");
  await page.getByRole("button", { name: "Projekt ändern, jetzt Messe" }).click();
  await page.getByRole("menuitem", { name: "Lager" }).waitFor();
  assert.equal(await page.getByRole("menuitem", { name: "Ohne Projekt" }).count(), 1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Koordinator Messe öffnen" }).click();
  assert.equal(await at(page), "bereich:nord/messe|koordinator");
  assert.match((await back(page).textContent())!, /Angebot für Nord prüfen/);
  await page.close();
});

test("an Unter-Session: its row under its session opens it, the head leads to its project", async () => {
  const page = await open("bereich:nord|hermes~regale");
  await page.locator('.st-row[data-id="hermes~unter"] .st-main').click();
  assert.equal(await at(page), "bereich:nord|hermes~unter");
  await page.getByRole("button", { name: "Projekt Lager öffnen" }).click();
  assert.equal(await at(page), "bereich:nord/lager");
  await page.close();
});

test("a Bereich without projects: no lines, no coordinators, nothing broken", async () => {
  const page = await open("bereich:west");
  assert.equal(await page.locator(".st-ph, .rd-pauto").count(), 0);
  await page.close();
});

test("a session opened from the coordinator leads back to the coordinator: head, Esc", async () => {
  const page = await open("bereich:nord/messe|koordinator");
  await page.locator('.st-row[data-id="hermes~kind"] .st-main').click();
  assert.equal(await at(page), "bereich:nord/messe|hermes~kind");
  await page.waitForSelector(".rd-ses-h");
  // the head's back button says where it leads
  await page.getByRole("button", { name: "Zurück zu Koordinator Messe" }).click();
  await page.waitForSelector(".rd-split-r .rd-coord");
  await page.locator('.st-row[data-id="hermes~kind"] .st-main').click();
  await page.waitForSelector(".rd-ses-h");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await page.waitForSelector(".rd-split-r .rd-coord");
  assert.equal(await at(page), "bereich:nord/messe|koordinator");
  await page.close();
});

test("a coordinator's conversation opens as the coordinator on every way: link, reload, Gestartet von", async () => {
  const page = await open("bereich:nord|hermes~koord");
  await page.waitForSelector(".rd-split-r .rd-coord");
  assert.equal(await at(page), "bereich:nord/messe|koordinator");
  await page.goto("about:blank");
  await page.goto(url + "#" + encodeURIComponent("session:hermes~koord"));
  await page.waitForSelector(".rd-coord");
  assert.match(await at(page), /^bereich:nord\/messe/);
  await page.goto("about:blank");
  await page.goto(url + "#" + encodeURIComponent("bereich:nord|hermes~kind"));
  await page.getByRole("button", { name: /Koordinator Messe/ }).last().click();
  await page.waitForSelector(".rd-split-r .rd-coord");
  assert.equal(await at(page), "bereich:nord/messe|koordinator");
  await page.close();
});

test('"+" on a project with a coordinator starts a new session, not the coordinator; "N erledigt" opens the finished ones there', async () => {
  const page = await open("bereich:nord|hermes~angebot");
  await page.locator(".st-done").first().click();
  await page.waitForSelector('.st-dones .st-row[data-id="hermes~fertig"]');
  assert.equal(await at(page), "bereich:nord|hermes~angebot", "the open session stays");
  await page.locator('.st-dones .st-row[data-id="hermes~fertig"] .st-main').click();
  assert.equal(await at(page), "bereich:nord|hermes~fertig");
  await line(page, "Messe").hover();
  await line(page, "Messe").locator(".st-act").click();
  assert.equal(await at(page), "bereich:nord/messe/direkt");
  assert.equal(await page.locator(".rd-coord").count(), 0);
  await page.close();
});

test('"Bereich wählen" is never covered: every point of it, six widths, with counts and a running session', async () => {
  const page = await open("bereich:nord|hermes~angebot");
  await page.evaluate(() => {
    for (let i = 0; i < 24; i++)
      (window as any).__live({ t: "session.changed", session: { id: "hermes~n" + i, harness: "hermes", native: "n" + i, area: "nord", title: "Nr " + i, seenAt: 1, createdAt: 1, project: null, item: null, buzz: null, parent: null, ask: null, asks: false, answer: "", preview: "", state: i % 2 ? "running" : "waiting", stateAt: Date.now(), updatedAt: Date.now() } });
  });
  for (const width of [900, 1100, 1101, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 860 });
    await page.waitForTimeout(300);
    const r = await page.$eval(".tb-sel", (e) => {
      const b = e.getBoundingClientRect(), bad: string[] = [];
      let n = 0;
      for (let x = Math.ceil(b.left) + 0.5; x < b.right; x += 2)
        for (let y = Math.ceil(b.top) + 0.5; y < b.bottom; y += 2) {
          // the rounded corners are not the button
          const cx = Math.min(x - b.left, b.right - x), cy = Math.min(y - b.top, b.bottom - y);
          if (cx < b.height / 2 && cy < b.height / 2 && cx + cy < b.height / 2) continue;
          n++;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !e.contains(hit)) bad.push(`${x - b.left},${y - b.top}: ${hit?.className}`);
        }
      return { n, bad: bad.slice(0, 5) };
    });
    assert.ok(r.n > 100, `${width}: ${r.n} points`);
    assert.deepEqual(r.bad, [], `${width}px`);
  }
  await page.close();
});

// ---- the session's own artifacts ----
const pane = (page: Page) => page.locator(".rd-pane:not([hidden])");
test("Artefakte: a tab with their number, newest first, only this session's; none: no tab; also without Bereich and project", async () => {
  const page = await open("bereich:nord|hermes~angebot");
  await page.getByRole("button", { name: "Nebenbereich" }).click();
  await pane(page).getByRole("tab", { name: "Artefakte, 2" }).click();
  assert.deepEqual(await pane(page).locator(".rd-art-row .rd-tr").allTextContents(), ["Angebot, zweite Fassung", "Angebot, erste Fassung"]);
  await page.evaluate(() => void ((window as any).open = (u: string) => ((window as any).opened = u)));
  await pane(page).locator(".rd-art-row").first().click();
  assert.equal(await page.evaluate(() => (window as any).opened), "https://claude.ai/artifact/neu1");
  await page.close();
  const none = await open("bereich:nord|hermes~regale");
  await none.getByRole("button", { name: /^Nebenbereich/ }).click();
  await pane(none).getByRole("tab", { name: /Unter-Sessions/ }).waitFor();
  assert.equal(await pane(none).getByRole("tab", { name: /Artefakte/ }).count(), 0);
  await none.close();
  const free = await open("jeff|hermes~frei");
  await free.getByRole("button", { name: "Nebenbereich" }).click();
  await pane(free).getByRole("tab", { name: "Artefakte, 1" }).waitFor();
  await free.close();
});

/** The Mac app's shell, empty. */
const MAC = `const off = () => () => {}, no = async () => {}; window.jeffShell = { kind: "electron", notify: no, setTheme: no, setNav: no, onKey: off, onOpen: off, onNotifyOpen: off, browser: new Proxy({ list: async () => ({ active: null, tabs: [] }), onState: off, onNotice: off }, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(String(k)) ? off : no) }) }`;
// Four tabs, "Vollbild", × (Alex' Mac app): the head of the area holds them at every width (29 Dec: 6px too many at 955).
test("Artefakte beside the browser and the terminal: the switch never runs past the area", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(MAC);
  await page.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await page.goto(url + "#" + encodeURIComponent("bereich:nord|hermes~angebot"));
  await page.getByRole("button", { name: "Nebenbereich" }).click();
  assert.equal(await pane(page).getByRole("tab").count(), 4);
  const bad: string[] = [];
  for (const tab of [/Artefakte/, /Terminal/, /Unter-Sessions/, /Browser/]) {
    await pane(page).getByRole("tab", { name: tab }).click();
    bad.push(...(await pane(page).evaluate((p: HTMLElement, name) => {
      const out: string[] = [], head = p.querySelector<HTMLElement>(".nb-head")!;
      for (let w = 360; w <= 760; w += 10) {
        p.style.cssText = `width:${w}px;min-width:0;max-width:none;flex:none`;
        const end = Math.max(...[...head.querySelectorAll("button")].map((b) => b.getBoundingClientRect().right));
        if (end > p.getBoundingClientRect().right || p.scrollWidth > p.clientWidth) out.push(`${name} ${w}px`);
      }
      p.style.cssText = "";
      return out;
    }, String(tab))));
  }
  assert.deepEqual(bad, []);
  await page.close();
});

test("an artifact in the coordinator's column opens beside its conversation, as in a session; the view stays", async () => {
  for (const width of [1440, 860]) {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript(MAC);
    await page.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
    await page.goto(url + "#" + encodeURIComponent("bereich:nord/messe"));
    await page.waitForSelector(".rd-coord .rd-ses-row");
    if (width < 900) await page.getByRole("button", { name: "Sessions und Kontext" }).click();
    await page.getByRole("tab", { name: /Artefakte/ }).click();
    await page.locator(".rd-art-row").first().click();
    await pane(page).waitFor();
    assert.equal(await pane(page).getByRole("tab", { name: /Browser/ }).getAttribute("aria-selected"), "true");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("jeff-pane:hermes~koord")!).url), "https://claude.ai/artifact/neu1");
    assert.equal(await at(page), "bereich:nord/messe");
    // the same page again after closing
    await page.keyboard.press("Escape");
    await pane(page).waitFor({ state: "detached" }).catch(() => {});
    assert.equal(await pane(page).count(), 0);
    await page.close();
  }
});
