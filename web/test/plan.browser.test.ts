// Kalender → Planen in a real browser (headless Chrome, never a window on screen; PRODUCT.md "Kalender"): open work
// dragged into the grid becomes a block (POST), a block dragged down moves (PATCH), a click opens it, "Block löschen"
// deletes it (DELETE). Other people's events are shown, never sent anywhere; all-day events have their row.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise). PLAN_SHOTS=<dir> saves screenshots.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
const shots = process.env.PLAN_SHOTS;

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/plan", cacheDir: import.meta.dirname + "/../../node_modules/.vite-plan-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  const a = vite.httpServer!.address() as { port: number };
  url = `http://127.0.0.1:${a.port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const day0 = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const at = (h: number) => day0() + h * 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

/** A fake Jeff server for the page: the plan, one foreign meeting today, one all-day event, one project. */
async function setup(page: Page) {
  const calls: string[] = [];
  const plan = { blocks: [] as any[], tasks: [{ id: "t1", title: "Steuer vorbereiten", area: null, at: 1 }], work: [8, 19], calendar: "primary" };
  let n = 0;
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname, m = req.method();
    if (m !== "GET") calls.push(`${m} ${p}`);
    if (p === "/api/config") return route.fulfill({ json: { user: { name: "A" }, agent: { name: "Jeff" }, areas: [{ id: "immo", label: "immoautomation", color: "#5f8f6b", buzz: null }] } });
    if (p === "/api/calendar")
      return route.fulfill({
        json: {
          calendars: [{ id: "primary", area: "immo" }],
          error: null,
          events: [
            { id: "x1", title: "Daily Stand-Up", start: iso(at(9)), end: iso(at(9.5)), allDay: false, link: null, where: null, cal: "primary", area: "immo", html: null, desc: null, organizer: null, attendees: [] },
            { id: "x2", title: "Zuhause", start: new Date(day0()).toLocaleDateString("sv"), end: new Date(day0() + 864e5).toLocaleDateString("sv"), allDay: true, link: null, where: null, cal: "primary", area: null, html: null, desc: null, organizer: null, attendees: [] },
          ],
        },
      });
    if (p === "/api/plan" && m === "GET") return route.fulfill({ json: plan });
    if (p === "/api/plan/blocks" && m === "POST") {
      const b = JSON.parse(req.postData()!);
      const block = { id: `ev${++n}`, cal: "primary", html: null, remind: true, ...b };
      plan.blocks.push(block);
      return route.fulfill({ json: block });
    }
    const one = /^\/api\/plan\/blocks\/(.+)$/.exec(p);
    if (one && m === "PATCH") {
      const b = plan.blocks.find((x) => x.id === one[1]);
      Object.assign(b, JSON.parse(req.postData()!));
      calls.push(`  ${JSON.stringify(JSON.parse(req.postData()!))}`);
      return route.fulfill({ json: b });
    }
    if (one && m === "DELETE") {
      plan.blocks = plan.blocks.filter((x) => x.id !== one[1]);
      return route.fulfill({ json: { ok: true } });
    }
    if (p === "/api/projects") return route.fulfill({ json: { projects: [{ id: "manychat", area: "immo", name: "ManyChat Clone", path: "", aliases: [], people: [], updated: 1, closed: null }], vault: "x", vaultWant: "x" } });
    if (p === "/api/sessions") return route.fulfill({ json: { sessions: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  // 10:00 today, whatever the clock says: the free stretches and "not in the past" do not depend on when it runs.
  await page.clock.setFixedTime(new Date(at(10)));
  await page.goto(url);
  await page.locator(".kal-col").first().waitFor();
  await page.getByText("ManyChat Clone").waitFor();
  return { calls, plan };
}

/** The y of hour h inside the day column (from the gutter's hour labels). */
const yOf = (page: Page, h: number) =>
  page.evaluate((h) => {
    const col = document.querySelector(".kal-col")!.getBoundingClientRect();
    const first = Number(document.querySelector(".kal-tg-body .kal-gut span")!.textContent!.slice(0, 2));
    const hour = parseFloat(getComputedStyle(document.querySelector(".kal-tg-body")!).getPropertyValue("--hour"));
    return { x: col.left + col.width / 2, y: col.top + (h - first) * hour, hour, top: col.top };
  }, h);

test("drag work into the day, move the block, open it, delete it", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { calls, plan } = await setup(page);
  // all-day row and the foreign meeting are there, the free stretches too
  assert.equal(await page.locator(".kal-tg-all .kal-chip").count(), 1);
  assert.equal(await page.locator(".kal-ev.plan-their").count(), 1);
  assert.ok((await page.locator(".plan-gap").count()) >= 1);

  // drag the project to 14:00 (once the grid has settled: it scrolls to the working day after its first layout)
  await page.waitForFunction(() => new Promise((ok) => { const el = document.querySelector(".kal-tg-scroll")!; const a = el.scrollTop; requestAnimationFrame(() => requestAnimationFrame(() => ok(el.scrollTop === a))); }));
  const p14 = await yOf(page, 14);
  await page.locator(".plan-w", { hasText: "ManyChat Clone" }).dragTo(page.locator(".kal-col").first(), { targetPosition: { x: 40, y: p14.y - p14.top + 2 } });
  await page.locator(".plan-blk:not(.pending)").waitFor();
  assert.deepEqual(calls, ["POST /api/plan/blocks"]);
  assert.equal(plan.blocks[0].s, at(14));
  assert.equal(plan.blocks[0].e, at(15.5), "a project is planned for 1 h 30");
  assert.equal(plan.blocks[0].kind, "project");
  assert.equal(plan.blocks[0].ref, "immo/manychat");
  // the new block is chosen: its inspector
  await page.getByRole("button", { name: "Zum Projekt" }).click();
  assert.deepEqual(await page.evaluate(() => (window as any).opened), ["bereich:immo/manychat"]);
  if (shots) await page.screenshot({ path: `${shots}/plan-day.png` });

  // move it one hour down
  const blk = page.locator(".plan-blk").first();
  const box = (await blk.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 10 + p14.hour / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + 10 + p14.hour, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".plan-blk .kal-ev-m")?.textContent?.startsWith("15:00"));
  assert.equal(plan.blocks[0].s, at(15));
  assert.equal(plan.blocks[0].e, at(16.5));

  // a click (no movement) selects; delete
  await blk.click();
  await page.getByRole("button", { name: "Block löschen" }).click();
  await page.waitForFunction(() => !document.querySelector(".plan-blk"));
  assert.deepEqual(
    calls.filter((c) => !c.startsWith(" ")),
    ["POST /api/plan/blocks", "PATCH /api/plan/blocks/ev1", "DELETE /api/plan/blocks/ev1"],
  );
  assert.ok(!calls.some((c) => c.includes("x1")), "the foreign meeting is never touched");
  await page.close();
});

test("a click on a task places it into the next free stretch; the week shows Monday to Friday", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { plan } = await setup(page);
  await page.locator(".plan-w-b", { hasText: "Steuer vorbereiten" }).click();
  await page.locator(".plan-blk:not(.pending)").waitFor();
  assert.equal(plan.blocks[0].e - plan.blocks[0].s, 30 * 60_000, "a task: 30 minutes");
  assert.ok(plan.blocks[0].s >= at(10), "not in the past (the page's clock stands at 10:00)");
  await page.getByRole("tab", { name: "Woche" }).click();
  assert.ok((await page.locator(".kal-dh").count()) >= 5);
  if (shots) await page.screenshot({ path: `${shots}/plan-week.png` });
  await page.close();
});

test("a narrow day in the week keeps the block's title on its own line", async () => {
  const page = await browser.newPage({ viewport: { width: 955, height: 900 } });
  await setup(page);
  await page.locator(".plan-w", { hasText: "Steuer vorbereiten" }).click();
  await page.locator(".plan-blk:not(.pending)").waitFor();
  await page.getByRole("tab", { name: "Woche" }).click();
  // Monday to Friday; on a Saturday or Sunday today's block brings the weekend in as well.
  await page.waitForFunction(() => document.querySelectorAll(".kal-col").length >= 5);
  const g = await page.locator(".plan-blk").first().evaluate((e) => {
    (e as HTMLElement).style.height = "53px";
    e.classList.remove("short");
    const box = e.getBoundingClientRect(), t = e.querySelector(".kal-ev-t")!.getBoundingClientRect(), m = e.querySelector(".kal-ev-m")!.getBoundingClientRect();
    return { title: t.height, inside: t.top >= box.top && m.bottom <= box.bottom, apart: m.top >= t.bottom };
  });
  assert.ok(g.title >= 14, `title is ${g.title}px high`);
  assert.ok(g.inside && g.apart, JSON.stringify(g));
  await page.close();
});

test("the grid: events, blocks, working hours and labels sit on the hour lines", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { plan } = await setup(page);
  const block = (id: string, s: number, e: number) => ({ id, cal: "primary", html: null, remind: true, title: id, area: "immo", kind: "task", ref: null, s: at(s), e: at(e) });
  plan.blocks.push(block("Kurz", 11, 11.25), block("Lang", 14, 16.5));
  await page.reload();
  await page.locator(".plan-blk").nth(1).waitFor();
  const want = { "Daily Stand-Up": [9, 9.5], Kurz: [11, 11.25], Lang: [14, 16.5] } as Record<string, number[]>;
  const off = await page.evaluate((want) => {
    const hour = parseFloat(getComputedStyle(document.querySelector(".kal-tg-body")!).getPropertyValue("--hour"));
    const labels = [...document.querySelectorAll<HTMLElement>(".kal-tg-body .kal-gut span")];
    const first = parseInt(labels[0].textContent!);
    const col = document.querySelector(".kal-col")!;
    const y = (h: number) => col.getBoundingClientRect().top + (h - first) * hour; // the lines: the column's background, one per --hour
    const out: string[] = [];
    const check = (what: string, is: number, should: number, max: number) => Math.abs(is - should) > max && out.push(`${what}: ${(is - should).toFixed(2)}px`);
    for (const [title, [s, e]] of Object.entries(want)) {
      const r = [...col.querySelectorAll(".kal-ev")].find((x) => x.querySelector(".kal-ev-t")!.textContent === title)!.getBoundingClientRect();
      check(`${title} top`, r.top, y(s), 0.5);
      check(`${title} end`, r.bottom, Math.max(y(e) - 2, y(s) + 18), 0.5);
    }
    const [before, after] = [...col.querySelectorAll(".plan-off")].map((x) => x.getBoundingClientRect());
    check("work from", before.bottom, Math.max(y(8), y(first)), 0.5);
    check("work to", after.top, y(19), 0.5);
    for (const l of labels.slice(1)) {
      const r = l.getBoundingClientRect();
      check(`label ${l.textContent}`, r.top + r.height / 2, y(parseInt(l.textContent!)), 1);
    }
    return out;
  }, want);
  assert.deepEqual(off, []);
  await page.close();
});
