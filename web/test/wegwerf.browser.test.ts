// Der Wegwerf-Chat (views/Ghost.tsx) in the real app against a small made-up server that keeps its sessions over a
// reload: switching with text in the field, the start, the way back, putting away, a second one, Behalten, waiting.
// Headless Chrome, the navbar on top. Part of the deploy's gate (scripts/check.ts). GHOST_SHOTS=<dir> saves pictures.
// Run: node --test --test-force-exit web/test/wegwerf.browser.test.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

const SHOTS = process.env.GHOST_SHOTS;
let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/..", cacheDir: import.meta.dirname + "/../../node_modules/.vite-wegwerf-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type S = Record<string, any>;
const NOW = Date.now();
const rec = (id: string, x: S = {}): S => ({ id, native: id.split("~")[1], harness: "hermes", area: "muster", title: "Angebot für den Umbau prüfen", state: "done", preview: "Das Angebot passt.", stateAt: NOW - 600_000, activeAt: NOW - 600_000, seenAt: NOW, createdAt: NOW - 3_600_000, updatedAt: NOW - 600_000, item: null, buzz: null, workers: [], ...x });
const ghost = (id: string, x: S = {}) => rec(id, { area: null, ghost: true, archived: true, title: "Was heißt Umlaufbeschluss", state: "replied", preview: "Ein Beschluss ohne Versammlung.", ...x });

/** The server's part (server/sessions/index.ts, tested in ghost.test.ts), as far as the page sees it. */
class Fake {
  sessions: S[];
  posts: { path: string; body: S }[] = [];
  n = 0;
  uploadMs = 0;
  constructor(...extra: S[]) {
    this.sessions = [rec("hermes~a"), ...extra];
  }
  get(id: string) {
    return this.sessions.find((s) => s.id === id)!;
  }
  answer(method: string, path: string, body: S): { status?: number; json: unknown } {
    if (method === "POST") {
      this.posts.push({ path, body });
      const m = path.match(/^\/api\/sessions\/([^/]+)\/(\w+)$/);
      if (path === "/api/sessions/start") {
        for (const s of this.sessions) if (body.ghost && s.ghost && !s.ghostEnded) s.ghostEnded = Date.now();
        const s = (body.ghost ? ghost : rec)(`hermes~neu${++this.n}`, { title: body.title, area: body.area, state: "running", preview: "", createdAt: Date.now(), stateAt: Date.now(), activeAt: Date.now() });
        this.sessions.push(s);
        return { json: s };
      }
      if (m?.[2] === "move") return { json: Object.assign(this.get(decodeURIComponent(m[1])), { area: body.area }) };
      const s = m && this.get(decodeURIComponent(m[1]));
      if (!s) return { json: {} };
      if (m![2] === "end") Object.assign(s, { ghostEnded: Date.now(), autoHidden: true });
      if (m![2] === "keep") Object.assign(s, { ghost: undefined, ghostEnded: undefined, autoHidden: false, archived: false, areaPending: true });
      return { json: s };
    }
    const x: Record<string, unknown> = {
      "/api/config": { user: { name: "Alex" }, agent: { name: "Jeff" }, areas: [{ id: "muster", label: "Muster Bereich", color: "#56677f", buzz: null }] },
      "/api/sessions": { sessions: this.sessions, harnesses: [{ id: "hermes", online: true }] },
      "/api/mail/eingang": { items: [], quiet: 0 },
      "/api/mail/status": [],
    };
    if (/\/messages$/.test(path)) return { json: { messages: [{ role: "user", text: "Was heißt Umlaufbeschluss?", at: NOW - 60_000 }, { role: "assistant", text: "Ein Beschluss, den alle schriftlich fassen, ohne sich zu versammeln.", at: NOW - 50_000 }] } };
    return path in x ? { json: x[path] } : { status: 404, json: {} };
  }
}

async function open(fake: Fake, hash = "jeff", width = 1440, dark = false): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: dark ? "dark" : "light" });
  page.setDefaultTimeout(10_000);
  await page.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await page.route(/\/api\//, (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/api/uploads") return void setTimeout(() => r.fulfill({ json: { path: "/tmp/up/" + new URL(r.request().url()).searchParams.get("name"), size: 4 } }), fake.uploadMs);
    if (p === "/api/live") return r.fulfill({ status: 200, contentType: "text/event-stream", body: ": da\n\n" });
    let body = {};
    try {
      body = r.request().postDataJSON() ?? {};
    } catch {
      /* not JSON */
    }
    const a = fake.answer(r.request().method(), p, body);
    return r.fulfill({ status: a.status ?? 200, json: a.json });
  });
  await page.goto(url + "#" + encodeURIComponent(hash));
  if (dark) {
    await page.waitForSelector("header.tb");
    await page.evaluate(() => new Promise<void>((res) => {
      const r = indexedDB.open("jeff-app", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => {
        const base = { dark: true, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
        const tx = r.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(JSON.stringify({ global: base, muster: base }), "settings");
        tx.oncomplete = () => (r.result.close(), res());
      };
    }));
    await page.reload();
  }
  await page.waitForSelector("header.tb");
  assert.equal(await page.locator(".rd-rail").count(), 0, "die Leiste ist da");
  return page;
}
const field = (p: Page) => p.locator(".rd-cw textarea").last();
const toggle = (p: Page) => p.getByRole("button", { name: "Wegwerf-Chat", exact: true });
const back = (p: Page) => p.locator(".rd-ghost.open");
const edge = (p: Page) => p.locator(".rd-cw > .rd-pill").last().evaluate((e) => getComputedStyle(e).outlineStyle);

test("umschalten: der Text bleibt, das Feld wird gestrichelt, und zurück", async () => {
  const p = await open(new Fake());
  await field(p).fill("Was heißt Umlaufbeschluss?");
  assert.equal(await edge(p), "none");
  await toggle(p).click();
  assert.equal(await toggle(p).getAttribute("aria-pressed"), "true");
  assert.equal(await field(p).inputValue(), "Was heißt Umlaufbeschluss?");
  assert.equal(await edge(p), "dashed");
  assert.ok(await p.getByText("Wegwerf-Chat. Er steht in keiner Liste.").isVisible());
  assert.ok(await field(p).evaluate((e) => e === document.activeElement), "der Cursor steht im Feld");
  await toggle(p).click();
  assert.equal(await toggle(p).getAttribute("aria-pressed"), "false");
  assert.equal(await field(p).inputValue(), "Was heißt Umlaufbeschluss?");
  assert.equal(await edge(p), "none");
  await p.close();
});

test("Start ohne Einordnung, in keiner Liste; nach Neuladen führt der Geist zurück, Beenden legt ihn weg", async () => {
  const f = new Fake();
  const p = await open(f);
  await toggle(p).click();
  await field(p).fill("Was heißt Umlaufbeschluss?");
  await field(p).press("Enter");
  await p.getByRole("button", { name: "Beenden" }).waitFor();
  const start = f.posts.find((x) => x.path === "/api/sessions/start")!.body;
  assert.equal(start.ghost, true);
  assert.equal(start.area ?? null, null);
  assert.equal("project" in start || "harness" in start, false);
  assert.equal(await edge(p), "dashed");
  for (const v of ["jeff", "heute", "eingang", "bereich:muster"]) {
    await p.goto(url + "#" + encodeURIComponent(v));
    await p.reload();
    await p.waitForSelector("header.tb");
    await p.waitForTimeout(500);
    if (v !== "jeff") await p.getByText("Wegwerf-Chat offen").waitFor({ state: "detached" });
    assert.equal(await p.locator("header.tb").getByText(/^\d+$/).count(), 0, `ein Zähler in ${v}`);
    assert.equal(await p.locator(".rd-stage").getByText("Was heißt Umlaufbeschluss").count(), 0, `steht in ${v}`);
  }
  await p.goto(url + "#jeff");
  await p.reload();
  await back(p).waitFor();
  assert.equal(await back(p).innerText(), "Wegwerf-Chat offen");
  await field(p).fill("und noch etwas");
  await back(p).click();
  await p.getByRole("button", { name: "Beenden" }).waitFor();
  assert.equal(await field(p).inputValue(), "und noch etwas", "der getippte Text kommt mit");
  // It still works: put away, nothing is stopped.
  await p.getByRole("button", { name: "Beenden" }).click();
  await p.getByText("Jeff schreibt seine Antwort noch fertig").waitFor();
  assert.equal(await p.locator(".rd-toast").count(), 1, "die Meldung steht einmal da");
  assert.ok(f.posts.some((x) => x.path.endsWith("/end")));
  assert.ok(!f.posts.some((x) => /stop|close|interrupt/.test(x.path)));
  await toggle(p).waitFor();
  assert.equal(await toggle(p).getAttribute("aria-pressed"), "false");
  await p.close();
});

test("Behalten macht eine normale Session daraus", async () => {
  const f = new Fake(ghost("hermes~g"));
  const p = await open(f, "session:hermes~g");
  await p.getByRole("button", { name: "Behalten" }).click();
  await p.getByRole("button", { name: "Beenden" }).waitFor({ state: "detached" });
  assert.equal(f.get("hermes~g").archived, false);
  await p.close();
});

test("wartet er auf Alex, sagt es der Geist; ein weggelegter ist über den Link noch da", async () => {
  const f = new Fake(ghost("hermes~g", { state: "waiting", stateAt: NOW, ask: { question: "Welcher Verein?", options: [] }, question: "Welcher Verein?" }), ghost("hermes~alt", { ghostEnded: NOW - 1000, autoHidden: true }));
  const p = await open(f);
  await back(p).waitFor();
  assert.equal(await back(p).innerText(), "Wegwerf-Chat wartet auf dich");
  await p.goto(url + "#" + encodeURIComponent("session:hermes~alt"));
  await p.getByText("Weggelegt. Die Suche findet diesen Chat.").waitFor();
  assert.equal(await p.getByRole("button", { name: "Beenden" }).count(), 0);
  assert.equal(await p.getByRole("button", { name: "Behalten" }).count(), 1);
  await p.close();
});

const pick = (p: Page, ...names: string[]) => p.locator('input[type="file"]').last().setInputFiles(names.map((name) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("test") })));
const chips = (p: Page) => p.locator(".rd-achip").allInnerTexts();

test("Text und Anhänge kommen mit in den offenen Chat und überleben einen Ansichtswechsel", async () => {
  const p = await open(new Fake(ghost("hermes~g")));
  await back(p).waitFor();
  await field(p).fill("schau dir das an");
  await pick(p, "plan.pdf", "liste.pdf");
  await p.locator(".rd-achip button").nth(1).waitFor();
  await back(p).click();
  await p.getByRole("button", { name: "Beenden" }).waitFor();
  assert.equal(await field(p).inputValue(), "schau dir das an");
  assert.deepEqual(await chips(p), ["plan.pdf", "liste.pdf"]);
  await p.evaluate(() => void (location.hash = "heute"));
  await p.getByRole("button", { name: "Beenden" }).waitFor({ state: "detached" });
  await p.evaluate(() => void (location.hash = "session:hermes~g"));
  await p.getByRole("button", { name: "Beenden" }).waitFor();
  assert.deepEqual(await chips(p), ["plan.pdf", "liste.pdf"]);
  await p.close();
});

test("lädt ein Anhang noch oder sind es zu viele, bleibt alles im Startfeld und ein Hinweis sagt es", async () => {
  const f = new Fake(ghost("hermes~g"));
  f.uploadMs = 1500;
  const p = await open(f);
  await back(p).waitFor();
  await field(p).fill("schau dir das an");
  await pick(p, "plan.pdf");
  await p.getByText("lädt hoch").waitFor();
  await back(p).click();
  await p.locator(".rd-toast").getByText("lädt noch").waitFor();
  assert.equal(await field(p).inputValue(), "schau dir das an");
  await p.locator(".rd-achip button").waitFor();
  f.uploadMs = 0;
  await pick(p, ...Array.from({ length: 20 }, (_, i) => `blatt${i}.pdf`));
  await p.locator(".rd-achip button").nth(20).waitFor();
  await back(p).click();
  await p.locator(".rd-toast").getByText("höchstens 20 Anhänge").waitFor();
  assert.equal((await chips(p)).length, 21);
  await p.close();
});

test("Kurzmeldungen: „Verschoben nach …“ steht genau einmal in der Ansicht, in der er ist, auch im Eingang", async () => {
  for (const [w, dark] of [[1440, false], [955, true]] as const) {
    const f = new Fake(rec("hermes~b", { title: "Rückfrage zum Vertrag", state: "waiting", question: "Welcher?", stateAt: NOW, seenAt: 0 }));
    const p = await open(f, "bereich:muster", w, dark);
    await p.locator(".rd-stage").getByText("Rückfrage zum Vertrag").first().click({ button: "right" });
    await p.getByText("Verschieben nach").waitFor();
    await p.getByRole("menuitem", { name: "Jeff", exact: true }).click();
    const toast = p.locator(".rd-toast");
    await toast.getByText("Verschoben nach Jeff.").waitFor();
    assert.equal(await toast.count(), 1);
    const [t, c] = [await toast.boundingBox(), await p.locator(".rd-stage .rd-cw").last().boundingBox()];
    assert.ok(t!.y + t!.height <= c!.y, "liegt über dem Feld, nicht darauf");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/5-meldung-${w}-${dark ? "dunkel" : "hell"}.png` });
    await p.evaluate(() => void (location.hash = "eingang"));
    await p.waitForSelector(".rd-inb");
    assert.equal(await toast.count(), 1, "im Eingang nicht doppelt");
    await toast.waitFor({ state: "detached" });
    await p.close();
  }
});

test("1440, 1100 und 955 px, hell und dunkel: nichts läuft über, der Knopf ist einfarbig", async () => {
  await Promise.all(
    [false, true].flatMap((dark) =>
      [1440, 1100, 955].map(async (w) => {
        const f = new Fake();
        const p = await open(f, "jeff", w, dark);
        const shot = async (n: string) => {
          await p.waitForTimeout(500);
          assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w} ${n}: läuft über`);
          if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${w}-${dark ? "dunkel" : "hell"}.png` });
        };
        await field(p).fill("Was heißt Umlaufbeschluss?");
        await shot("1-aus");
        await toggle(p).click();
        await shot("2-an");
        const c = await toggle(p).evaluate((e) => getComputedStyle(e).color.match(/[\d.]+/g)!.slice(0, 3).map(Number));
        assert.ok(Math.max(...c) - Math.min(...c) < 24, `Farbe ${c}`);
        f.sessions.push(ghost("hermes~g"));
        await p.reload();
        await back(p).waitFor();
        await shot("3-offen");
        await back(p).click();
        await p.getByRole("button", { name: "Beenden" }).waitFor();
        await shot("4-chat");
        await p.close();
      }),
    ),
  );
});
