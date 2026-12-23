// Fokus in the real app (web/index.html with its own navbar, stage and Eingang; made-up answers instead of a server):
// the card and everything in it end inside the stage, at 955, 1100 and 1440, light and dark. Headless Chrome, the navbar on top.
// Part of the deploy's gate (scripts/check.ts). FOKUS_SHOTS=<dir> saves pictures.
// Run: node --test web/test/fokus.browser.test.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";
import { settled } from "./settle.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/..", cacheDir: import.meta.dirname + "/../../node_modules/.vite-fokus-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const NOW = Date.now();
const long = "Rückfrage zur Übergabe der Unterlagen für die Besprechung am kommenden Donnerstag im großen Saal";
const mail = { box: "muster", id: "t1", subject: long, last_at: NOW - 600_000, last_from: "Kim Beispiel", last_addr: "kim@example.com", snippet: "Könnten Sie mir bitte bis morgen sagen, ob https://example.com/ein/sehr/langer/pfad/ohne/jede/trennstelle/zu-den-unterlagen-fuer-donnerstag so stimmt? Danke!", area: "muster", msg_count: 2, unread: 1, starred: 0, in_inbox: 1, has_attach: 0, labels: "[]", last_is_me: 0, draft: "Hallo Kim,\n\nja, das passt so.\n\nViele Grüße\nAlex" };
const ses = { id: "hermes~frage", native: "frage", harness: "hermes", area: "muster", title: "Welche Fassung der Vorlage soll in die nächste Runde gehen und wer sieht sie vorher durch", state: "waiting", question: "Welche Fassung soll es werden?", ask: { question: "Welche Fassung soll es werden?", options: [{ label: "Fassung A mit allen Anhängen und dem langen Vorwort (Recommended)", description: "Vollständig, dafür zwanzig Seiten." }, { label: "Fassung B", description: "Kurz." }] }, stateAt: NOW - 60_000, activeAt: NOW - 60_000, seenAt: 0, createdAt: NOW - 3_600_000, updatedAt: NOW - 60_000, item: null, buzz: null, workers: [] };

async function open(width: number, dark: boolean): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: dark ? "dark" : "light" });
  page.setDefaultTimeout(15_000);
  await page.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await page.route(/\/api\//, (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/api/live") return r.fulfill({ status: 200, contentType: "text/event-stream", body: ": da\n\n" });
    const x: Record<string, unknown> = {
      "/api/config": { user: { name: "Alex" }, agent: { name: "Jeff" }, areas: [{ id: "muster", label: "Muster Bereich", color: "#56677f", buzz: null }] },
      "/api/sessions": { sessions: [ses], harnesses: [{ id: "hermes", online: true }] },
      "/api/mail/eingang": { items: [mail], quiet: 3 },
      "/api/mail/status": [{ id: "muster", label: "Muster", email: "alex@example.com", area: "muster", mode: "send", ready: true, error: null, counts: { inbox: 1, unread: 1 } }],
    };
    return p in x ? r.fulfill({ json: x[p] }) : r.fulfill({ status: 404, json: {} });
  });
  await page.goto(url + "#eingang");
  if (dark) {
    await page.waitForSelector(".rd-inb");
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
  await page.waitForSelector(".rd-card[data-card]");
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/** Everything of the card that ends outside the stage or outside the card (sideways; downwards its two columns scroll). */
const outside = (page: Page) =>
  page.evaluate(() => {
    const card = document.querySelector<HTMLElement>(".rd-fcard")!;
    const stage = document.querySelector<HTMLElement>(".rd-stage")!.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    const px = (n: number) => Math.round(n * 10) / 10;
    const bad: string[] = [];
    if (stage.right > innerWidth + 0.5 || document.documentElement.scrollWidth > innerWidth) bad.push("die Seite ist breiter als das Fenster");
    for (const [k, over] of Object.entries({ links: stage.left - c.left, rechts: c.right - stage.right, oben: stage.top - c.top, unten: c.bottom - stage.bottom })) if (over > 0.5) bad.push(`Karte ragt ${k} ${px(over)}px aus der Bühne`);
    for (const e of card.querySelectorAll<HTMLElement>("*")) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.closest("svg") !== null && e.tagName !== "svg") continue;
      const over = Math.max(c.left - r.left, r.right - c.right);
      if (over > 0.5) bad.push(`${e.className || e.tagName}: ragt ${px(over)}px aus der Karte`);
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "auto") bad.push(`${e.className}: scrollt quer (${e.scrollWidth} > ${e.clientWidth})`);
    }
    // the foot of each column stays in the card, whatever scrolls above it
    for (const e of card.querySelectorAll<HTMLElement>(".rd-fpin, .rd-fgrid, .rd-card-h")) if (e.getBoundingClientRect().bottom > c.bottom + 0.5) bad.push(`${e.className}: ragt unten aus der Karte`);
    return { bad: [...new Set(bad)], card: `${px(c.left)}–${px(c.right)} von ${px(stage.left)}–${px(stage.right)}` };
  });

for (const dark of [false, true])
  for (const width of [955, 1100, 1440])
    test(`${width} px, ${dark ? "dunkel" : "hell"}: the Fokus card and all of its parts lie inside the stage`, async () => {
      const page = await open(width, dark);
      assert.equal(await page.evaluate(() => document.body.classList.contains("rd-dark")), dark);
      for (const id of [`mail:${mail.box}:${mail.id}`, `ses:${ses.id}`]) {
        const card = page.locator(`.rd-card[data-card]`, { hasText: id.startsWith("mail") ? "Rückfrage zur Übergabe" : "Welche Fassung der Vorlage" }).first();
        await card.getByRole("button", { name: "Mit Jeff daran arbeiten (C)" }).click();
        await page.waitForSelector(".rd-fcard:not(.pre)");
        await settled(page, ".rd-fcard .rd-fgrid");
        const what = id.split(":")[0];
        const g = await outside(page);
        assert.deepEqual(g.bad, [], `${what}: ${g.card}`);
        if (process.env.FOKUS_SHOTS) await page.screenshot({ path: `${process.env.FOKUS_SHOTS}/fokus-${what}-${width}-${dark ? "dark" : "light"}.png` });
        // the form "Als Session weiterführen" is the tallest the right column gets
        await page.locator(".rd-fcard").getByRole("button", { name: "Als Session weiterführen" }).click();
        await page.waitForSelector(".rd-fconf");
        assert.deepEqual((await outside(page)).bad, [], `${what}, Formular`);
        await page.locator(".rd-fconf").getByRole("button", { name: "Abbrechen" }).click();
        await page.keyboard.press("Escape");
        await page.waitForSelector(".rd-fcard", { state: "detached" });
      }
      await page.close();
    });
