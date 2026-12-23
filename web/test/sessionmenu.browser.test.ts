// A session's menu in the session tree beside an open session offers the projects of the session's own Bereich
// (Alex, 22 Dec: the tree and the Kontext column called sessionMenu without projects, so "Projekt" was missing).
// Headless Chrome on web/test/sessionmenu (real components, fetch stubbed, never a real server or window).
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise). MENU_SHOTS=<dir> saves screenshots.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
const shots = process.env.MENU_SHOTS;

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/sessionmenu", cacheDir: import.meta.dirname + "/../../node_modules/.vite-sessionmenu-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function setup(height = 700) {
  const page = await browser.newPage({ viewport: { width: 900, height } });
  await page.goto(url);
  await page.waitForSelector(".st-row");
  return page;
}
const row = (page: Page, id: string) => page.locator(`.st-row[data-id="${id}"]`);
/** Opens the row's menu: right-click, or its "…". Unfolds the row's Bereich first. */
async function menu(page: Page, id: string, area: string, how: "right" | "dots" = "right") {
  if (!(await row(page, id).count())) await page.locator(`section.st-a[aria-label="${area}"] .st-hb`).first().click();
  await row(page, id).waitFor();
  if (how === "right") await row(page, id).locator(".st-main").click({ button: "right" });
  else await row(page, id).hover().then(() => row(page, id).locator(".st-act").click());
  await page.waitForSelector(".rd-ctxm:not(.out)");
  await page.waitForTimeout(60);
}
const items = (page: Page) =>
  page.$$eval(".rd-ctxm:not(.out) > *", (els) => els.map((e) => (e.classList.contains("rd-lbl") ? `# ${e.textContent}` : e.classList.contains("rd-sep") ? "---" : `${e.querySelector("svg") && (e as HTMLElement).innerHTML.includes("check") ? "" : ""}${e.textContent}`)));
const block = async (page: Page) => {
  const all = await items(page);
  const a = all.indexOf("# Projekt");
  return a < 0 ? null : all.slice(a + 1, all.indexOf("# Verschieben nach"));
};
const shot = async (page: Page, name: string) => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));

test("right-click and … in the tree offer the projects of the session's Bereich, before Verschieben nach", async () => {
  const page = await setup();
  await menu(page, "i1", "immoautomation");
  await shot(page, "1-rechtsklick");
  const all = await items(page);
  assert.deepEqual(await block(page), ["ManyChat Clone", "Editor", "Ohne Projekt", "Neues Projekt …"], `menu: ${all.join(" | ")}`);
  assert.ok(all.indexOf("# Projekt") < all.indexOf("# Verschieben nach"));
  await page.keyboard.press("Escape");
  await menu(page, "i1", "immoautomation", "dots");
  assert.deepEqual(await block(page), ["ManyChat Clone", "Editor", "Ohne Projekt", "Neues Projekt …"]);
  assert.deepEqual(await checked(page), ["Ohne Projekt"]);
  await page.close();
});
/** The project items with the check (the same icon as "Erledigt"). */
const checked = (page: Page) =>
  page.$$eval(".rd-ctxm:not(.out) .rd-mi", (els) => {
    const tick = els.find((e) => e.textContent === "Erledigt")?.querySelector("svg")?.innerHTML;
    return els.filter((e) => e.textContent !== "Erledigt" && e.querySelector("svg")?.innerHTML === tick).map((e) => e.textContent);
  });

test("picking a project moves the row into its group at once; Ohne Projekt takes it out; Neues Projekt makes and assigns", async () => {
  const page = await setup();
  await menu(page, "i1", "immoautomation");
  await page.locator(".rd-ctxm .rd-mi", { hasText: "ManyChat Clone" }).click();
  await page.waitForTimeout(80);
  const group = (id: string) => page.$eval(`.st-row[data-id="${id}"]`, (r) => r.closest(".st-p")?.querySelector(".st-pn")?.textContent ?? null).catch(() => null);
  const posts = () => page.evaluate(() => (window as unknown as { posts: { path: string; body: { project?: string | null; name?: string } }[] }).posts);
  assert.deepEqual((await posts()).at(-1), { path: "/api/sessions/i1/project", body: { project: "manychat" } });
  assert.equal(await group("i1"), "ManyChat Clone");
  await menu(page, "i1", "immoautomation");
  assert.deepEqual(await checked(page), ["ManyChat Clone"], "the current project has the check");
  await page.locator(".rd-ctxm .rd-mi", { hasText: "Ohne Projekt" }).click();
  await page.waitForTimeout(80);
  assert.deepEqual((await posts()).at(-1), { path: "/api/sessions/i1/project", body: { project: null } });
  assert.equal(await group("i1"), "Ohne Projekt");
  await menu(page, "i1", "immoautomation");
  await page.locator(".rd-ctxm .rd-mi", { hasText: "Neues Projekt" }).click();
  await page.keyboard.type("Testprojekt");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  const p = await posts();
  assert.deepEqual(p.at(-2), { path: "/api/projects", body: { area: "immo", name: "Testprojekt" } });
  assert.deepEqual(p.at(-1), { path: "/api/sessions/i1/project", body: { project: "testprojekt" } });
  await page.close();
});

test("a session from another Bereich shows its own Bereich's projects", async () => {
  const page = await setup();
  await menu(page, "b1", "Beta");
  assert.deepEqual(await block(page), ["Website", "Ohne Projekt", "Neues Projekt …"]);
  await page.close();
});

test("vault folder without projects: Ohne Projekt and Neues Projekt; no vault and no projects: no block", async () => {
  const page = await setup();
  await menu(page, "l1", "Leer");
  assert.deepEqual(await block(page), ["Ohne Projekt", "Neues Projekt …"]);
  await page.keyboard.press("Escape");
  await menu(page, "o1", "Ohne Vault");
  assert.equal(await block(page), null);
  assert.ok((await items(page)).includes("# Verschieben nach"));
  await page.close();
});

test("a menu opened before the projects arrived fills in, and a long one stays inside a low window", async () => {
  const page = await setup(360);
  await menu(page, "z1", "Spät");
  assert.equal(await block(page), null, "still loading");
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await page.waitForFunction(() => [...document.querySelectorAll(".rd-ctxm .rd-lbl")].some((e) => e.textContent === "Projekt"));
  await page.waitForTimeout(60);
  assert.equal((await block(page))?.length, 26);
  await shot(page, "5-niedrig");
  const box = await page.$eval(".rd-ctxm:not(.out)", (m) => { const r = m.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, scroll: m.scrollHeight > m.clientHeight, h: innerHeight }; });
  assert.ok(box.top >= 0 && box.bottom <= box.h, `menu ${box.top}..${box.bottom} in a ${box.h}px window`);
  assert.ok(box.scroll, "the long menu scrolls");
  // The last item is reachable.
  await page.locator(".rd-ctxm .rd-mi", { hasText: "Löschen" }).scrollIntoViewIfNeeded();
  assert.ok(await page.locator(".rd-ctxm .rd-mi", { hasText: "Löschen" }).isVisible());
  await page.close();
});
