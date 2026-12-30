// The Buzz sidebar's write paths (headless Chrome, invented data from web/test/buzz/main.tsx, never a window
// on screen): every change is reachable by drag and drop, by the right-click menu and by keyboard, and each
// sends exactly one sidebar op to the server. With an unreadable order from Buzz nothing is written.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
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
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/buzz", cacheDir: import.meta.dirname + "/../../node_modules/.vite-buzz-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

async function open(state?: string) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url + (state ? `?state=${state}` : ""));
  await page.waitForSelector(".bz-card");
  return page;
}
/** Brings a message into view with the wheel, as a reader does, and hovers it. The list holds its end until real input
 *  (lib/stick.ts); Playwright's own scrolling is none, so a late image threw the list back to its end after the hover. */
const reach = async (p: Page, m: ReturnType<Page["locator"]>) => {
  await m.waitFor();
  await p.locator(".bz-msgs").first().hover();
  const by = () => m.evaluate((el) => { const b = el.closest(".bz-msgs")!.getBoundingClientRect(), r = el.getBoundingClientRect(); return r.top >= b.top + 40 && r.bottom <= b.bottom ? 0 : Math.round(r.top - b.top - b.height / 3); });
  for (let d = await by(), n = 0; d && n < 50; d = await by(), n++) (await p.mouse.wheel(0, d), await p.waitForTimeout(100));
  assert.equal(await by(), 0, "the message is in view");
  await m.hover();
};
const ops = (p: Page) => p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => x.path.endsWith("/sidebar")).map((x) => x.body));
const cardOf = (p: Page, row: string) => p.locator(`.bz-row[data-row="${row}"]`).first().evaluate((el) => el.closest<HTMLElement>(".bz-card")!.dataset.card);
const cards = (p: Page) => p.locator(".bz-card").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.card));

test("dragging a channel onto a group files it there", async () => {
  const p = await open();
  const dt = await p.evaluateHandle(() => new DataTransfer());
  await p.dispatchEvent('.bz-row[data-row="ch-design"]', "dragstart", { dataTransfer: dt });
  await p.dispatchEvent('[data-card="group:w-kunden"]', "dragenter", { dataTransfer: dt });
  await p.dispatchEvent('[data-card="group:w-kunden"]', "dragover", { dataTransfer: dt });
  assert.ok(await p.locator('[data-card="group:w-kunden"].drop').count(), "target card marked while dragging");
  await p.dispatchEvent('[data-card="group:w-kunden"]', "drop", { dataTransfer: dt });
  await p.waitForFunction(() => document.querySelector('[data-card="group:w-kunden"] .bz-row[data-row="ch-design"]'));
  assert.deepEqual(await ops(p), [{ op: "move", channelId: "ch-design", sectionId: "w-kunden" }]);
  await p.close();
});

test("the row menu moves a channel into a group and mutes it", async () => {
  const p = await open();
  await p.locator('.bz-row[data-row="ch-design"]').click({ button: "right" });
  await p.getByRole("menuitem", { name: "Intern" }).click();
  await p.waitForFunction(() => document.querySelector('[data-card="group:w-intern"] .bz-row[data-row="ch-design"]'));
  assert.equal(await cardOf(p, "ch-design"), "group:w-intern");
  await p.locator('.bz-row[data-row="ch-design"]').click({ button: "right" });
  await p.getByRole("menuitem", { name: "Stummschalten" }).click();
  await p.waitForSelector('.bz-row.mute[data-row="ch-design"]');
  const got = await ops(p);
  assert.deepEqual(got[0], { op: "move", channelId: "ch-design", sectionId: "w-intern" });
  assert.deepEqual(got[1], { op: "mute", channelId: "ch-design", muted: true });
  await p.close();
});

test("the keyboard opens the row menu (Shift+F10) and stars a channel", async () => {
  const p = await open();
  await p.locator('.bz-row[data-row="ch-design"] .bz-rowb').focus();
  await p.keyboard.press("Shift+F10");
  await p.waitForSelector(".rd-ctxm");
  // The first enabled item has the focus.
  assert.equal(await p.evaluate(() => document.activeElement?.textContent), "Zu Favoriten");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelector('[data-card="starred"] .bz-row[data-row="ch-design"]'));
  const got = await ops(p);
  assert.equal(got.at(-1).op, "move");
  assert.equal(got.at(-1).starred, true);
  await p.close();
});

test("cards reorder by the card menu as one order op", async () => {
  const p = await open();
  const before = await cards(p);
  await p.locator('[data-card="group:w-intern"] .bz-ch-h').click({ button: "right" });
  await p.getByRole("menuitem", { name: "Nach oben" }).click();
  await p.waitForFunction((b) => JSON.stringify([...document.querySelectorAll<HTMLElement>(".bz-card")].map((e) => e.dataset.card)) !== b, JSON.stringify(before));
  const after1 = await cards(p);
  assert.ok(after1.indexOf("group:w-intern") < after1.indexOf("group:w-kunden"), `Intern above Kunden: ${after1}`);
  const o = (await ops(p)).at(-1);
  assert.equal(o.op, "order");
  assert.ok(o.keys.indexOf("group:w-intern") < o.keys.indexOf("group:w-kunden"));
  await p.close();
});

test("a new group from the row menu creates it and files the channel", async () => {
  const p = await open();
  await p.locator('.bz-row[data-row="ch-feedback"]').click({ button: "right" });
  await p.getByRole("menuitem", { name: /Neue Gruppe/ }).click();
  await p.keyboard.type("Rechtliches");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => [...document.querySelectorAll(".bz-card")].some((c) => c.textContent?.includes("Rechtliches")));
  const o = (await ops(p)).at(-1);
  assert.equal(o.op, "move");
  assert.equal(o.channelId, "ch-feedback");
  assert.equal(o.createSection.name, "Rechtliches");
  assert.match(o.createSection.id, /^[0-9a-f-]{36}$/);
  await p.close();
});

test("an unreadable order from Buzz is reported and nothing is written", async () => {
  const p = await open("error");
  assert.match(await p.locator(".bz-warn").innerText(), /nicht lesbar/);
  await p.locator('.bz-row[data-row="ch-design"]').click({ button: "right" });
  const items = p.getByRole("menuitem");
  for (const it of await items.all()) assert.equal(await it.isDisabled(), true, `${await it.innerText()} disabled`);
  await p.keyboard.press("Escape");
  const dt = await p.evaluateHandle(() => new DataTransfer());
  await p.dispatchEvent('.bz-row[data-row="ch-design"]', "dragstart", { dataTransfer: dt });
  await p.dispatchEvent(".bz-card >> nth=1", "drop", { dataTransfer: dt });
  await p.waitForTimeout(200);
  assert.deepEqual(await ops(p), []);
  await p.close();
});

test("the open channel stays visible and marked when it falls past the card's edge (Buzz: one more row)", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url + "?ch=wissen");
  await page.waitForSelector(".bz-card");
  const card = page.locator('[data-card="channels"]');
  const rows = await card.locator(".bz-row").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.row));
  assert.equal(rows.length, 8, "7 rows plus the open one");
  assert.equal(rows.at(-1), "ch-wissen");
  assert.equal(await card.locator('.bz-row[data-row="ch-wissen"] [aria-current="true"]').count(), 1);
  assert.match(await card.locator(".bz-foot").innerText(), /Alle anzeigen/);
  await page.close();
});

test("unread that waits on Alex past the card's edge: 'N weitere ungelesen' instead of 'Alle anzeigen', opens just far enough", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url + "?waits=1");
  await page.waitForSelector(".bz-card");
  const card = page.locator('[data-card="channels"]');
  const foot = card.locator(".bz-link.waits");
  assert.equal((await foot.innerText()).trim(), "3 weitere ungelesen");
  assert.equal(await card.locator(".bz-foot").getByText("Alle anzeigen").count(), 0);
  await foot.click();
  await page.waitForFunction(() => !document.querySelector('[data-card="channels"] .bz-link.waits'));
  for (const n of ["recht", "support", "wissen"]) assert.equal(await card.locator(`.bz-row[data-row="ch-${n}"]`).count(), 1, n);
  await page.close();
});

test("messages as in Buzz: mention chips from p tags, links cut in the middle but copied whole, reactions in the bubble", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url + "?ch=termine");
  await page.waitForSelector(".bz-card-l");
  const got = await page.evaluate(() => {
    const first = document.querySelector(".bz-msg")!;
    const a = first.querySelector<HTMLAnchorElement>(".bz-a")!;
    const sel = getSelection()!;
    sel.selectAllChildren(a);
    let copied = "";
    addEventListener("copy", (e) => (copied = e.clipboardData!.getData("text/plain")), { once: true });
    document.execCommand("copy");
    sel.removeAllRanges();
    const visible = [...a.childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains("bz-lmid"))).map((n) => n.textContent).join("").replace(/\s/g, "");
    return { href: a.href, title: a.title, copied, visible, at: first.querySelector(".bz-at")?.textContent, rxInBubble: !!first.querySelector(".bz-bubble > .bz-rx"), count: first.querySelector(".bz-rc")?.textContent, thr: first.querySelector(".bz-thr")?.textContent, cards: document.querySelectorAll(".bz-card-l").length };
  });
  assert.equal(got.copied, got.href);
  assert.equal(got.title, got.href);
  assert.equal(Array.from(got.visible).length, 34 + 1 + 10);
  assert.equal(got.at, "Rhea");
  assert.ok(got.rxInBubble);
  assert.equal(got.count, "👀", "one person: no count");
  assert.equal(got.thr, "4 Antworten");
  assert.equal(got.cards, 1, "only the plain web link (Meet) gets a card; Teams and Zoom are known services");
  await page.close();
});

test("history as in Buzz: 'Neu' where unread began, older pages on scrolling up (server, then relay), jump back to the newest", async () => {
  const p = await open("long");
  await p.waitForSelector(".bz-msg");
  await settled(p, ".bz-msgs"); // the page glides in, moved and scaled: a place read meanwhile is off by a few px
  // The divider sits right above the first unread message and says so to a screen reader.
  const sep = p.locator(".bz-unread");
  assert.equal(await sep.count(), 1);
  assert.equal(await sep.getAttribute("aria-label"), "Neue Nachrichten");
  const before = await p.locator(".bz-msg").count();
  assert.equal(before, 80, "first page");
  // At the end of the list the jump capsule stays hidden.
  assert.equal(await p.locator(".bz-jump").getAttribute("data-visible"), "false");
  // Scrolling to the top brings the next page; the message on screen stays where it was.
  const box = p.locator(".bz-msgs");
  for (let i = 0; i < 6; i++) {
    const top = await p.locator(".bz-msg").first().getAttribute("data-mid");
    // Read where the first message sits at the top before the scroll event (async) starts the load.
    const was = await box.evaluate((el) => ((el.scrollTop = 0), el.querySelector(".bz-msg")!.getBoundingClientRect().top));
    await p.waitForFunction((t) => document.querySelector(".bz-msg")?.getAttribute("data-mid") !== t, top);
    const y = await p.locator(`[data-mid="${top}"]`).evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(Math.abs(y - was) < 2, `page ${i + 2}: the message on screen stays put (${was} → ${y})`);
  }
  assert.equal(await p.locator(".bz-msg").count(), 80 * 7, "seven pages");
  // Past 300 held messages the relay was asked for more.
  assert.ok((await p.evaluate(() => (window as any).__more)) >= 1, "relay asked for older history");
  // Far from the end: the capsule shows and takes the reader back.
  assert.equal(await p.locator(".bz-jump").getAttribute("data-visible"), "true");
  assert.equal((await p.locator(".bz-jump-b").innerText()).trim(), "Zum Neuesten");
  await p.locator(".bz-jump-b").click();
  await p.waitForFunction(() => {
    const el = document.querySelector(".bz-msgs")!;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  });
  await p.waitForFunction(() => document.querySelector(".bz-jump")?.getAttribute("data-visible") === "false");
  await p.close();
});

test("who reads up in the list keeps his line while messages above and below change their height; at the end the list stays there", async () => {
  const p = await open("long");
  await p.waitForSelector(".bz-msg");
  await settled(p, ".bz-msgs");
  // Heights change as late pictures, previews and answers do; read in every frame, as it is painted.
  const run = () => p.evaluate(async () => {
    const b = document.querySelector(".bz-msgs")!, all = [...b.querySelectorAll<HTMLElement>(".bz-msg")], top = b.getBoundingClientRect().top;
    const line = all.find((e) => e.getBoundingClientRect().top > top + 4)!, was = line.getBoundingClientRect().top;
    let off = 0, rest = 0, on = true;
    const read = () => { off = Math.max(off, Math.abs(line.getBoundingClientRect().top - was)); rest = Math.max(rest, b.scrollHeight - b.scrollTop - b.clientHeight); };
    const frame = () => { if (on) { const o = new ResizeObserver(() => (o.disconnect(), read(), requestAnimationFrame(frame))); o.observe(document.body); } };
    requestAnimationFrame(frame);
    const n = all.indexOf(line);
    const cards = [all[Math.max(0, n - 2)], all.at(-1)!].map((e) => e.appendChild(document.createElement("div")));
    for (const h of [220, 40, 300, 0]) for (const c of cards) { c.style.cssText = `height:${h}px`; await new Promise((r) => setTimeout(r, 80)); }
    on = false;
    return { off, rest };
  });
  assert.ok((await run()).rest <= 2, "at the end");
  await p.locator(".bz-msgs").hover();
  for (let i = 0; i < 8; i++) (await p.mouse.wheel(0, -200), await p.waitForTimeout(30));
  await p.waitForTimeout(200);
  const r = await run();
  assert.ok(r.off <= 2, `his line moved by ${r.off}px`);
  await p.close();
});

const posted = (p: Page, end: string) => p.evaluate((e) => ((window as any).__posts as { path: string; body: any }[]).filter((x) => x.path.endsWith(e)).map((x) => x.body), end);
const menuOf = async (p: Page, mid: string) => {
  await p.waitForFunction(() => !document.querySelector(".rd-ctxm")); // a closing menu fades for 100 ms
  const row = p.locator(`.bz-msg[data-mid="${mid}"]`);
  await reach(p, row); // not by Playwright's own scrolling: a late image throws the list back to its end
  await row.locator(".bz-bubble").hover();
  await row.getByRole("button", { name: "Mehr" }).click();
  await p.waitForSelector(".rd-ctxm");
  return p.locator(".rd-ctxm");
};
const midOf = (p: Page, text: string) => p.locator(".bz-msg", { hasText: text }).first().getAttribute("data-mid");

test("the ⋯ menu in Buzz's groups: read state and reminders, sharing, editing, the rest; a line between groups", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-msg");
  const id = (await midOf(p, "Kannst du kurz auf den Entwurf"))!;
  const menu = await menuOf(p, id);
  assert.deepEqual(await menu.locator(".rd-mi").allInnerTexts(), ["Als ungelesen markieren", "Merken und ungelesen lassen", "Erinnern …", "Weiterleiten …", "Text kopieren", "Link kopieren", "Thread folgen", "An den Kanal anheften"]);
  assert.equal(await menu.locator(".rd-sep").count(), 2, "someone else's message: no edit group, so two lines");
  // Reminder times as in Buzz, each with its time quietly at the end.
  await menu.getByRole("menuitem", { name: "Erinnern …" }).click();
  await p.waitForFunction(() => document.querySelector(".rd-ctxm .rd-lbl")?.textContent === "Erinnern");
  assert.deepEqual(await p.locator(".rd-ctxm .rd-mi > span").allInnerTexts(), ["In 30 Minuten", "In 1 Stunde", "In 3 Stunden", "Morgen um 9:00", "Nächsten Montag um 9:00", "Eigene Zeit und Notiz …"]);
  await p.keyboard.press("Escape");
  // Mark unread: one request for that message, nothing else.
  await (await menuOf(p, id)).getByRole("menuitem", { name: "Als ungelesen markieren" }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/unread")));
  assert.deepEqual(await posted(p, "/unread"), [{ id }]);
  // Alex's own message: edit and delete, no "mark unread".
  const mine = (await midOf(p, "Den Export schaue ich"))!;
  const own = await menuOf(p, mine);
  const texts = await own.locator(".rd-mi").allInnerTexts();
  assert.ok(texts.includes("Bearbeiten") && texts.includes("Löschen") && !texts.includes("Als ungelesen markieren"), texts.join(" / "));
  await p.close();
});

test("pins: the mark after the time, the header button opens the list, a pin and an unpin are one request each", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-msg");
  const kira = (await midOf(p, "Wochenstand"))!;
  assert.equal(await p.locator(`.bz-msg[data-mid="${kira}"] .bz-pinm`).count(), 1, "pinned message is marked");
  await p.getByRole("button", { name: "Angeheftete Nachrichten", exact: true }).click();
  await p.waitForSelector(".bz-pin");
  assert.equal(await p.locator(".bz-pin").count(), 1);
  await p.locator(".bz-pin").getByRole("button", { name: "Vom Kanal lösen" }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/pin")));
  assert.deepEqual(await posted(p, "/pin"), [{ id: kira, on: false }]);
  await p.keyboard.press("Escape");
  const other = (await midOf(p, "Kannst du kurz auf den Entwurf"))!;
  await (await menuOf(p, other)).getByRole("menuitem", { name: "An den Kanal anheften" }).click();
  await p.waitForFunction(() => (window as any).__posts.filter((x: any) => x.path.endsWith("/pin")).length === 2);
  assert.deepEqual((await posted(p, "/pin"))[1], { id: other, on: true });
  await p.close();
});

test("Merken as Buzz: bookmark marks after the time (alarm when dated), the toolbar bookmark saves and unsaves, one request each", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-msg");
  assert.equal(await p.locator(".bz-savm").count(), 2);
  assert.equal(await p.locator(".bz-savm.fill").count(), 1, "one plain, one with a reminder");
  assert.equal(await p.locator('.bz-savm[aria-label="Gemerkt, mit Erinnerung"]').count(), 1);
  const id = (await midOf(p, "Kannst du kurz auf den Entwurf"))!;
  const row = p.locator(`.bz-msg[data-mid="${id}"]`);
  await row.hover();
  await row.getByRole("button", { name: "Merken", exact: true }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/save")));
  assert.deepEqual(await posted(p, "/save"), [{ id, on: true }]);
  await row.locator(".bz-savm").waitFor();
  await row.hover();
  const btn = row.getByRole("button", { name: "Nicht mehr merken" });
  assert.equal(await btn.getAttribute("aria-pressed"), "true");
  await btn.click();
  await p.waitForFunction(() => (window as any).__posts.filter((x: any) => x.path.endsWith("/save")).length === 2);
  assert.deepEqual((await posted(p, "/save"))[1], { id, on: false });
  await row.locator(".bz-savm").waitFor({ state: "detached" });
  await p.close();
});

test("search as Buzz: ⌘⇧K, the filter guide, message hits with the words marked, arrows and Enter go to the message", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.locator(".bz-msg").last().click({ position: { x: 4, y: 4 } });
  await p.keyboard.press("Meta+Shift+k");
  const field = p.getByRole("textbox", { name: "Nachrichten, Kanäle und Personen suchen" });
  assert.ok(await field.evaluate((el) => el === document.activeElement), "⌘⇧K focuses the search");
  await p.waitForSelector(".bz-guide");
  await p.locator(".bz-guide-r", { hasText: "from:me" }).click();
  assert.equal(await field.inputValue(), "from:me ");
  await field.fill("Export");
  await p.waitForSelector(".bz-hit");
  assert.ok((await p.locator(".bz-hit").count()) >= 1);
  assert.equal((await p.locator(".bz-hit mark").first().innerText()).toLowerCase(), "export");
  assert.deepEqual(await p.evaluate(() => (window as any).__searches.at(-1)), "Export");
  const first = await p.locator(".bz-hit").first().getAttribute("data-hit");
  await field.press("Enter");
  await p.waitForSelector(`.bz-msg.hi[data-mid="${first}"]`);
  await field.fill("");
  await field.press("Escape");
  await p.close();
});

test("find in the conversation as Buzz: ⌘F, every match marked, i / n, Enter steps, Esc closes and gives focus back", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.getByRole("textbox", { name: /Nachricht an/ }).click();
  await p.keyboard.press("Meta+f");
  const q = p.getByRole("textbox", { name: "Im Gespräch suchen" });
  await q.waitFor();
  await q.fill("export");
  const count = p.locator(".bz-find-n");
  await p.waitForFunction(() => /^1 \/ \d+$/.test(document.querySelector(".bz-find-n")?.textContent ?? ""));
  const n = Number((await count.innerText()).split("/")[1]);
  assert.ok(n >= 3, `found ${n}`);
  assert.equal(await p.evaluate(() => (CSS as any).highlights.get("bz-find").size), n);
  await q.press("Enter");
  assert.equal(await count.innerText(), `2 / ${n}`);
  await q.press("Shift+Enter");
  await q.press("Shift+Enter");
  assert.equal(await count.innerText(), `${n} / ${n}`);
  await q.fill("gibtesnicht");
  assert.equal(await count.innerText(), "Keine Treffer");
  await q.press("Escape");
  await q.waitFor({ state: "detached" });
  assert.equal(await p.evaluate(() => (CSS as any).highlights.has("bz-find")), false);
  assert.match((await p.evaluate(() => document.activeElement?.getAttribute("aria-label"))) ?? "", /Nachricht an|Nachricht/);
  await p.close();
});

test("composer as Buzz: '#' links a channel, ':name' picks an emoji, ':D' becomes 😄; the channel goes out as Buzz's link", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const box = p.getByRole("textbox", { name: /Nachricht an/ });
  await box.click();
  await box.pressSequentially("Siehe #kun");
  await p.getByRole("menu", { name: "Kanal verlinken" }).waitFor();
  assert.deepEqual(await p.getByRole("menu", { name: "Kanal verlinken" }).locator(".rd-tr").allInnerTexts(), ["kunden-nord", "kunden-süd"]);
  await box.press("Tab");
  assert.equal(await box.inputValue(), "Siehe #kunden-nord ");
  await box.pressSequentially("bitte :tad");
  await p.getByRole("menu", { name: "Emoji" }).waitFor();
  await box.press("Enter");
  assert.equal(await box.inputValue(), "Siehe #kunden-nord bitte 🎉");
  await box.pressSequentially(" danke :D ");
  assert.equal(await box.inputValue(), "Siehe #kunden-nord bitte 🎉 danke 😄 ");
  await box.pressSequentially("#xyz");
  await box.press("Escape");
  assert.equal(await p.getByRole("menu", { name: "Kanal verlinken" }).count(), 0, "Esc closes the list, the text stays");
  await box.press("Backspace");
  await box.press("Backspace");
  await box.press("Backspace");
  await box.press("Backspace");
  await box.press("Enter");
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/send")));
  assert.equal((await posted(p, "/send"))[0].text, "Siehe [\\#kunden-nord](buzz://channel/ch-kunden-nord) bitte 🎉 danke 😄");
  await p.close();
});

test("a channel link in a message is a '#name' chip that opens the channel; an unknown one stays quiet text", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-chref");
  assert.deepEqual(await p.locator(".bz-chref").allInnerTexts(), ["#kunden-nord", "#geheim"]);
  assert.equal(await p.locator("span.bz-chref.off").count(), 1);
  await p.locator("button.bz-chref").click();
  await p.waitForFunction(() => document.querySelector(".bz-row.on")?.textContent?.includes("kunden-nord"));
  await p.close();
});

test("channel header as Buzz: the topic after the name, member faces with the count open the list (people, then agents)", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  assert.equal(await p.locator(".bz-topic").innerText(), "Alles, was alle angeht: Termine, Stände, Fragen in die Runde.");
  const btn = p.locator(".bz-mem");
  assert.equal(await btn.locator(".bz-stack > *").count(), 3);
  const n = Number(await btn.locator(".rd-num").innerText());
  assert.ok(n >= 4);
  await btn.click();
  const rows = p.locator(".bz-memr");
  assert.equal(await rows.count(), n);
  const tags = await rows.locator(".bz-meta").allInnerTexts();
  assert.equal(tags[0], "Du", "Alex first among the people");
  assert.equal(tags.at(-1), "Agent", "agents last");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".bz-mems").count(), 0);
  await p.close();
});

test("Canvas as Buzz: the header offers it only where one is saved, the pane shows it as Markdown; a thread takes the pane, Esc closes", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const btn = p.getByRole("button", { name: "Canvas ansehen" });
  await btn.waitFor();
  await btn.click();
  const pane = p.locator(".bz-canvas");
  assert.equal(await pane.locator(".bz-cnv h1").innerText(), "Jahresplan");
  assert.equal(await pane.locator(".bz-cnv table tr").count(), 3);
  assert.match(await pane.locator(".bz-cnv-by").innerText(), /Mara/);
  assert.equal(await btn.getAttribute("aria-pressed"), "true");
  await p.keyboard.press("Escape");
  assert.equal(await pane.count(), 0);
  await p.locator(".bz-side").getByText("kunden-nord", { exact: true }).click();
  await p.waitForSelector(".bz-msg");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await p.getByRole("button", { name: "Canvas ansehen" }).count(), 0, "no Canvas, no button");
  await p.close();
});

const canvasPosts = (p: Page) => p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => /\/canvas\//.test(x.path)).map((x) => x.body));
async function openCanvas(state = "") {
  const p = await open(state);
  await p.waitForSelector(".bz-msg");
  await p.getByRole("button", { name: "Canvas ansehen" }).click();
  await p.locator(".bz-canvas .bz-cnv h1").waitFor();
  return p;
}

test("Canvas editing as Buzz: Bearbeiten with the formatting tools and marks set apart, Speichern over the version it began from", async () => {
  const p = await openCanvas();
  const pane = p.locator(".bz-canvas");
  await pane.getByRole("radio", { name: "Bearbeiten" }).click();
  const box = pane.getByRole("textbox", { name: "Canvas", exact: true });
  assert.match(await box.inputValue(), /^# Jahresplan/);
  assert.equal(await pane.getByRole("button", { name: "Speichern" }).isDisabled(), true, "nothing to save yet");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await box.focus();
  await p.keyboard.type("\n\nNeu im Plan");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length - 4, el.value.length));
  await pane.getByRole("button", { name: /^Fett/ }).click();
  assert.match(await box.inputValue(), /Neu im \*\*Plan\*\*$/);
  assert.equal(await pane.locator(".bz-cnv-mir .bz-dm.b").last().innerText(), "**Plan**", "the mirror sets the bold mark apart");
  await pane.getByRole("button", { name: "Speichern" }).click();
  await pane.locator(".bz-cnv strong", { hasText: "Plan" }).waitFor();
  const [post] = await canvasPosts(p);
  assert.equal(post.expected, "0".repeat(61) + "322", "saved over Mara's version");
  assert.match(post.content, /Neu im \*\*Plan\*\*$/);
  assert.equal(post.restoreFrom, undefined);
  assert.equal(await pane.getByRole("radio", { name: "Ansehen" }).getAttribute("aria-checked"), "true");
  await p.close();
});

test("Canvas source and conflict: Markdown-Quelle is the plain text; a version saved meanwhile keeps the draft and offers to load", async () => {
  const p = await openCanvas("canvasconflict");
  const pane = p.locator(".bz-canvas");
  await pane.getByRole("radio", { name: "Bearbeiten" }).click();
  await pane.getByRole("button", { name: "Markdown-Quelle" }).click();
  const src = pane.getByRole("textbox", { name: "Canvas-Markdown" });
  assert.equal(await pane.locator(".bz-cnv-tools").count(), 0, "no tools over the source");
  assert.match(await src.evaluate((el) => getComputedStyle(el).fontFamily), /mono|Menlo|SF Mono/i);
  await src.fill("# Neu");
  await pane.getByRole("button", { name: "Speichern" }).click();
  await pane.getByRole("alert").filter({ hasText: "inzwischen geändert" }).waitFor();
  assert.equal(await src.inputValue(), "# Neu", "the draft stays");
  await pane.getByRole("button", { name: "Gespeicherten Canvas laden" }).click();
  await p.waitForFunction(() => (document.querySelector(".bz-canvas textarea") as HTMLTextAreaElement)?.value.startsWith("# Jahresplan"));
  await p.close();
});

test("Canvas versions as Buzz: the list with the current one, a version's changes against it, restore after asking", async () => {
  const p = await openCanvas();
  const pane = p.locator(".bz-canvas");
  await pane.getByRole("button", { name: "Versionen" }).click();
  const rows = pane.getByRole("list", { name: "Gespeicherte Versionen" }).getByRole("button");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  assert.match(await rows.first().innerText(), /Mara[\s\S]*Aktuell/);
  await rows.nth(1).click();
  const diff = pane.getByLabel("Änderungen");
  assert.ok((await diff.locator(".bz-cnv-dl.add").count()) > 0 && (await diff.locator(".bz-cnv-dl.del").count()) > 0);
  assert.match(await diff.locator(".bz-cnv-dl.add").first().innerText(), /Was wir dieses Jahr vorhaben\.$/);
  await pane.getByRole("button", { name: "Diese Version wiederherstellen" }).click();
  const dlg = p.getByRole("dialog", { name: "Diese Version wiederherstellen?" });
  await dlg.waitFor();
  assert.equal((await canvasPosts(p)).length, 0, "nothing before Alex confirms");
  await dlg.getByRole("button", { name: "Wiederherstellen" }).click();
  await pane.locator(".bz-cnv h1").waitFor();
  const [post] = await canvasPosts(p);
  assert.equal(post.restoreFrom, "0".repeat(61) + "321");
  assert.equal(post.expected, "0".repeat(61) + "322");
  assert.doesNotMatch(await pane.locator(".bz-cnv").innerText(), /Stand 12/, "the older version is shown again");
  await p.close();
});

test("Canvas from the channel menu: a channel without one opens it empty, to start one; read only without the right", async () => {
  for (const state of ["", "canvasro"]) {
    const p = await open(state);
    await p.locator(".bz-side").getByText("kunden-nord", { exact: true }).click();
    await p.waitForSelector(".bz-msg");
    await p.getByRole("button", { name: "Kanalaktionen" }).click();
    await p.getByRole("menuitem", { name: "Canvas ansehen" }).click();
    const pane = p.locator(".bz-canvas");
    await pane.getByText(/noch keinen Canvas/).waitFor();
    assert.equal(await pane.getByRole("radio", { name: "Bearbeiten" }).count(), state ? 0 : 1);
    if (!state) {
      await pane.getByRole("radio", { name: "Bearbeiten" }).click();
      await pane.getByRole("textbox", { name: "Canvas", exact: true }).fill("# Erster Canvas");
      await pane.getByRole("button", { name: "Speichern" }).click();
      await pane.locator(".bz-cnv h1", { hasText: "Erster Canvas" }).waitFor();
      assert.equal((await canvasPosts(p))[0].expected, null);
    }
    await p.close();
  }
});

test("threads as Buzz: the open thread returns after a restart; its channel name goes to the message in the channel", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.getByText("6 Antworten").first().click();
  await p.waitForSelector(".bz-thread .bz-msg");
  const root = await p.locator(".bz-thread .bz-msg").first().getAttribute("data-mid");
  await p.goto(new URL("?keep=1", p.url()).href);
  await p.waitForSelector(".bz-thread .bz-msg");
  assert.equal(await p.locator(".bz-thread .bz-msg").first().getAttribute("data-mid"), root, "the thread is open again");
  await p.locator(".bz-thread").getByRole("button", { name: "#allgemein" }).click();
  await p.waitForSelector(".bz-msg.hi");
  assert.equal(await p.locator(".bz-thread").count(), 0);
  assert.equal(await p.locator(".bz-msg.hi").getAttribute("data-mid"), root, "the thread's first message, marked in the channel");
  await p.goto(new URL("?keep=1", p.url()).href);
  await p.waitForSelector(".bz-msg");
  assert.equal(await p.locator(".bz-thread").count(), 0, "closed stays closed");
  await p.close();
});

test("keyboard as Buzz: ↑ in the empty field selects the newest message, ↑/↓ move, a follow-up shows its time, ↓ past the newest and Esc return", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const box = p.locator(".bz-read > .mo-comp textarea");
  await box.fill("x");
  await box.press("ArrowUp");
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), "TEXTAREA", "only in an empty field");
  await box.fill("");
  await box.press("ArrowUp");
  const sel = () => p.evaluate(() => (document.activeElement as HTMLElement)?.dataset.mid ?? null);
  const rows = await p.locator(".bz-read > .bz-msgs .bz-msg").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.mid));
  assert.equal(await sel(), rows.at(-1));
  assert.equal(await p.locator(".bz-msg:focus-visible .bz-acts").isVisible(), true, "its actions show");
  await p.keyboard.press("ArrowUp");
  assert.equal(await sel(), rows.at(-2));
  // A follow-up (no name and time above it) shows its time in the action bar while selected.
  for (let i = 0; i < 12 && !(await p.locator(".bz-msg:focus-visible:not(.first)").count()); i++) await p.keyboard.press("ArrowUp");
  const t = p.locator(".bz-msg:focus-visible .bz-acts-t");
  assert.match(await t.innerText(), /^\d\d:\d\d$/);
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
  await box.press("ArrowUp");
  await p.keyboard.press("ArrowDown");
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), "TEXTAREA", "↓ past the newest");
  await p.close();
});

test("profiles as Buzz: pointing at a name shows presence, local time, about; npub kopieren; Nachricht opens the DM; Esc closes", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const name = p.locator(".bz-read .bz-head").getByRole("button", { name: "Profil von Mara" }).first();
  await name.hover();
  const peek = p.getByRole("dialog", { name: "Profil von Mara" });
  await peek.waitFor();
  assert.match(await peek.innerText(), /Online/);
  assert.match(await peek.innerText(), /\d\d:\d\d Ortszeit/);
  assert.match(await peek.innerText(), /Vertrieb Nord/);
  assert.equal(await p.locator(".bz-read .bz-face .bz-pres.online").count() > 0, true, "the face carries the presence dot");
  await peek.getByRole("button", { name: "npub kopieren" }).click();
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^npub1[02-9ac-hj-np-z]{58}$/);
  await p.keyboard.press("Escape");
  await peek.waitFor({ state: "detached" });
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Profil von Mara", "focus back on the name");
  await p.keyboard.press("Enter");
  await peek.getByRole("button", { name: "Nachricht" }).click();
  await p.waitForFunction(() => document.querySelector(".bz-rh .bz-title")?.textContent?.includes("Mara"));
  await p.close();
});

test("status live as Buzz: a status changed elsewhere shows without reloading", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.evaluate(() => fetch("/api/buzz/demo/__status"));
  await p.waitForFunction(() => [...document.querySelectorAll(".bz-status")].some((e) => e.getAttribute("data-tip")?.includes("Urlaub bis Montag")));
  await p.close();
});

test("thread titles as Buzz: one line each (face, name, title without marks, replies, time) that opens the thread", async () => {
  const p = await open("titles");
  await p.waitForSelector(".bz-msg");
  const rows = p.locator(".bz-read .bz-ttl");
  assert.equal(await rows.count(), 2);
  assert.equal(await rows.nth(1).locator(".bz-ttl-t").innerText(), "Export: große Listen prüfen", "Markdown marks dropped");
  assert.match(await rows.first().innerText(), /Kira[\s\S]*Release 2\.4 vorbereiten[\s\S]*3 Antworten[\s\S]*\d\d:\d\d/);
  const h = await rows.first().evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(h <= 40, `one line (${h}px)`);
  await rows.first().getByRole("button").click();
  await p.waitForSelector(".bz-thread");
  await p.close();
});

test("own status as Buzz: Alex's name opens his profile with Status setzen; a suggestion, how long, Speichern; it shows beside his name", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const alex = p.locator(".bz-read .bz-head").getByRole("button", { name: "Profil von Alex" }).last();
  await alex.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("dialog", { name: "Profil von Alex" }).getByRole("button", { name: "Status setzen" }).click();
  const dlg = p.getByRole("dialog", { name: "Dein Status" });
  await dlg.getByRole("button", { name: /Im Urlaub/ }).click();
  assert.equal(await dlg.getByLabel("Status", { exact: true }).inputValue(), "Im Urlaub");
  await dlg.getByLabel("Löschen nach").selectOption("week");
  await dlg.getByRole("button", { name: "Speichern" }).click();
  await dlg.waitFor({ state: "detached" });
  const post = await p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).find((x) => x.path.endsWith("/status"))?.body);
  assert.equal(post.text, "Im Urlaub");
  assert.equal(post.emoji, "🌴");
  assert.ok(post.expiresAt > Date.now() / 1000, "an expiration in the future");
  await p.waitForFunction(() => [...document.querySelectorAll(".bz-status")].some((e) => e.getAttribute("data-tip")?.includes("Im Urlaub")));
  await p.close();
});

test("composer formatting as Buzz: the toggle shows the tools, a tool and its shortcut wrap the selection, a pasted table becomes Markdown", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const box = p.locator(".bz-read > .mo-comp textarea");
  await box.fill("ein Wort");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 8));
  await p.keyboard.press("Meta+b");
  assert.equal(await box.inputValue(), "ein **Wort**");
  await p.keyboard.press("Meta+b");
  assert.equal(await box.inputValue(), "ein Wort", "a second press takes it off");
  await p.getByRole("button", { name: "Formatierung" }).click();
  const tools = p.getByRole("toolbar", { name: "Formatierung" });
  assert.equal(await tools.getByRole("button").count(), 9);
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 8));
  await tools.getByRole("button", { name: "Liste (⌘⇧8)" }).click();
  assert.equal(await box.inputValue(), "- ein Wort");
  await box.fill("");
  await box.focus();
  await box.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "Thema\tWer\nNord\tJonas");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  assert.equal(await box.inputValue(), "| Thema | Wer |\n| --- | --- |\n| Nord | Jonas |\n");
  await box.fill("");
  await p.evaluate(() => localStorage.removeItem("jeff.buzz.format"));
  await p.close();
});

test("a community without pins shows no pin item and no pin button", async () => {
  const p = await open("nopins");
  await p.waitForSelector(".bz-msg");
  const id = (await midOf(p, "Kannst du kurz auf den Entwurf"))!;
  const texts = await (await menuOf(p, id)).locator(".rd-mi").allInnerTexts();
  assert.ok(!texts.some((t) => t.includes("anheften")));
  assert.equal(await p.getByRole("button", { name: "Angeheftete Nachrichten", exact: true }).count(), 0);
  await p.close();
});

test("forward: pick one conversation, add a note, see the copy, the button names the target; one request", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-msg");
  const id = (await midOf(p, "Kannst du kurz auf den Entwurf"))!;
  await (await menuOf(p, id)).getByRole("menuitem", { name: "Weiterleiten …" }).click();
  const dlg = p.getByRole("dialog", { name: "Nachricht weiterleiten" });
  await dlg.waitFor();
  assert.equal(await dlg.getByRole("button", { name: "Weiterleiten", exact: true }).isDisabled(), true, "no target yet");
  await dlg.getByLabel("Ziel suchen").fill("kunden-n");
  await dlg.getByRole("button", { name: "kunden-nord" }).click();
  await dlg.getByLabel("Notiz (optional)").fill("Zur Info");
  assert.match(await dlg.locator(".bz-fwd").innerText(), /Mara[\s\S]*#allgemein[\s\S]*kannst du kurz/i);
  assert.match(await dlg.innerText(), /Alle in #kunden-nord können diese Nachricht lesen/);
  await dlg.getByRole("button", { name: "Weiterleiten an #kunden-nord" }).click();
  await p.waitForFunction(() => !document.querySelector(".bz-dlg"));
  assert.deepEqual(await posted(p, "/forward"), [{ id, target: "ch-kunden-nord", note: "Zur Info" }]);
  await p.close();
});

test("a forwarded copy shows as Buzz's card: label, original author, place, text; 'Original öffnen' goes there", async () => {
  const p = await open("acts");
  await p.waitForSelector(".bz-fwd");
  const card = p.locator(".bz-msg .bz-fwd").first();
  const t = await card.innerText();
  assert.match(t, /Weitergeleitet/);
  assert.match(t, /Mara/);
  assert.match(t, /#kunden-nord/);
  assert.match(t, /auch die Filter mitnimmt/);
  await card.getByRole("button", { name: "Original öffnen" }).click();
  await p.waitForFunction(() => document.querySelector(".bz-title")?.textContent === "#kunden-nord");
  await p.close();
});

test("typing as in Buzz: people above the composer for 8 s or until they post, agents as 'arbeitet' in the list and a badge in the row; Alex's typing is sent", async () => {
  const p = await open();
  await p.waitForSelector(".bz-msg");
  const live = (e: object) => p.evaluate((x) => (window as any).__live(x), e);
  const now = () => p.evaluate(() => Math.floor(Date.now() / 1000));
  const hex = (n: number) => n.toString(16).padStart(64, "0");
  const ev = async (pk: number, o: object = {}) => ({ t: "buzz.typing", community: "demo", channel: "ch-allgemein", root: null, pubkey: hex(pk), at: await now(), bot: false, ...o });
  await live(await ev(1));
  await p.waitForSelector(".bz-typing-p");
  assert.equal(await p.locator(".bz-typing-p").innerText(), "Mara schreibt");
  await live(await ev(2));
  await p.waitForFunction(() => document.querySelector(".bz-typing-p")?.textContent === "Mara und Tomás schreiben");
  // Typing in a thread does not show in the channel.
  await live(await ev(4, { root: hex(999) }));
  await p.waitForTimeout(100);
  assert.equal(await p.locator(".bz-typing-p").innerText(), "Mara und Tomás schreiben");
  // Mara's message ends her typing.
  await live({ t: "buzz.msg", community: "demo", msg: { id: hex(5555), ch: "ch-allgemein", pubkey: hex(1), at: await now(), text: "Fertig.", root: null, mentions: [], from: "Mara", bot: false, mine: false, reactions: {} } });
  await p.waitForFunction(() => document.querySelector(".bz-typing-p")?.textContent === "Tomás schreibt");
  // An entry lapses 8 s after its event time.
  // (Tomás's entry is from the start of the test; one 5 s old lapses within about 3 s: long enough to be seen on a busy machine, and
  // sooner than the 8 s it would take counted from its arrival.)
  await live(await ev(5, { at: (await now()) - 5 }));
  await p.waitForFunction(() => document.querySelector(".bz-typing-p")?.textContent?.includes("Rhea"));
  await p.waitForFunction(() => !document.querySelector(".bz-typing-p")?.textContent?.includes("Rhea"), null, { timeout: 6000 });
  // An agent: no pill, but "Kira arbeitet" in the list and the dots in its sidebar row.
  await live(await ev(3, { bot: true }));
  await p.waitForSelector(".bz-work");
  assert.match(await p.locator(".bz-work").innerText(), /Kira arbeitet/);
  assert.equal(await p.locator('.bz-row[data-row="ch-allgemein"] .bz-wbadge').count(), 1);
  assert.doesNotMatch((await p.locator(".bz-typing").innerText()), /Kira/, "agents are not in the people's line");
  // Alex types: one typing request with the place, never the text.
  await p.locator(".mo-comp textarea, .mo-comp [contenteditable]").first().click();
  await p.keyboard.type("Hallo");
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/typing")));
  const sent = await posted(p, "/typing");
  assert.ok(sent.every((b: any) => b.channel === "ch-allgemein" && b.root === null && Object.keys(b).length === 2));
  await p.close();
});

test("media as in Buzz: pictures leave the text, five become a 240px masonry with +N, the viewer pages; files as cards; hide is kept", async () => {
  const p = await open("media");
  await p.waitForSelector(".bz-masonry");
  const msg = p.locator(".bz-msg", { hasText: "Fotos vom Termin" });
  assert.equal((await msg.locator(".bz-bubble .mo-text, .bz-bubble").first().innerText()).includes("foto-1.jpg"), false, "no file names in the text");
  const box = await msg.locator(".bz-masonry").boundingBox();
  assert.equal(Math.round(box!.height), 240);
  const tiles = await msg.locator(".bz-mtile").count();
  assert.ok(tiles >= 2 && tiles <= 5);
  if (tiles < 5) assert.equal(await msg.locator(".bz-mmore").innerText(), `+${5 - tiles + 1}`);
  // The viewer: counter, arrows, Esc.
  await msg.locator(".bz-mtile").first().click();
  await p.waitForSelector(".bz-view");
  assert.equal(await p.locator(".bz-view-bar > span").innerText(), "1 / 5");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator(".bz-view-bar > span").innerText(), "2 / 5");
  assert.equal(await p.getByRole("button", { name: "Vorheriges" }).isDisabled(), false);
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.querySelector(".bz-view"));
  // Hide the group: only the label stays, and it stays after a reload.
  await msg.locator(".bz-bubble").hover();
  await msg.getByRole("button", { name: "5 Bilder ausblenden" }).click();
  await msg.getByRole("button", { name: "5 Bilder" }).waitFor();
  assert.equal(await msg.locator(".bz-masonry").count(), 0);
  await p.goto(url + "?state=media&keep=1"); // the page clears local storage on load unless asked to keep it
  await p.waitForSelector(".bz-msg");
  assert.equal(await p.locator(".bz-msg", { hasText: "Fotos vom Termin" }).locator(".bz-masonry").count(), 0);
  // Files: cards under the bubble with type and size; the voice note plays in its card.
  const f = p.locator(".bz-msg", { hasText: "Kurz gesprochen" });
  assert.match(await f.locator(".bz-fcard", { hasText: "unterlagen.zip" }).innerText(), /ZIP · 3,2 MB/);
  assert.equal(await f.locator(".bz-fcard.aud audio").count(), 1);
  // A single picture keeps Buzz's 360px.
  const one = await p.locator(".bz-msg", { hasText: "Hier der Entwurf" }).locator(".bz-mone").boundingBox();
  assert.ok(one!.width <= 360);
  await p.close();
});

test("Neu as Buzz: a new channel (name, description, private) goes out once and opens", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.getByRole("button", { name: "Neu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Neuer Kanal …" }).click();
  const d = p.getByRole("dialog", { name: "Neuer Kanal" });
  const create = d.getByRole("button", { name: "Kanal anlegen" });
  assert.equal(await create.isDisabled(), true, "no name, no channel");
  await d.getByLabel("Name").fill("#projekt-süd");
  await d.getByLabel("Beschreibung").fill("Alles zum Projekt Süd");
  await d.getByRole("switch").click();
  await create.click();
  await p.waitForFunction(() => document.querySelector(".bz-title")?.textContent === "#projekt-süd");
  assert.deepEqual(await posted(p, "/demo/channels"), [{ name: "projekt-süd", about: "Alles zum Projekt Süd", priv: true }]);
  await p.close();
});

test("Kanäle durchsuchen as Buzz: open channels Alex is not in, Beitreten joins and opens with a composer", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.getByRole("button", { name: "Neu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Kanäle durchsuchen …" }).click();
  const d = p.getByRole("dialog", { name: "Kanäle durchsuchen" });
  await d.locator(".bz-jr-n").first().waitFor();
  assert.deepEqual(await d.locator(".bz-jr-n").allInnerTexts(), ["einkauf", "veranstaltungen"]);
  await d.getByLabel("Kanal suchen").fill("ein");
  assert.deepEqual(await d.locator(".bz-jr-n").allInnerTexts(), ["einkauf"]);
  await d.getByRole("button", { name: "Beitreten" }).click();
  await p.waitForFunction(() => document.querySelector(".bz-title")?.textContent === "#einkauf");
  assert.equal((await posted(p, "/channel/ch-einkauf/join")).length, 1);
  await p.locator(".bz-read > .mo-comp textarea").waitFor();
  await p.close();
});

test("channel menu as Buzz: archive and leave ask first (Abbrechen writes nothing); details show role and edit", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const menu = () => p.getByRole("button", { name: "Kanalaktionen" }).click();
  await menu();
  await p.getByRole("menuitem", { name: "Kanaldetails" }).click();
  const d = p.getByRole("dialog", { name: "#allgemein" });
  assert.match(await d.locator(".bz-det").innerText(), /Inhaber/);
  await d.getByRole("button", { name: "Bearbeiten" }).click();
  await p.getByLabel("Beschreibung").fill("Neue Beschreibung");
  await p.getByRole("button", { name: "Änderungen speichern" }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/details/ch-allgemein")));
  assert.deepEqual(await posted(p, "/details/ch-allgemein"), [{ name: "allgemein", about: "Neue Beschreibung" }]);
  await p.getByRole("button", { name: "Fertig" }).click();
  await menu();
  await p.getByRole("menuitem", { name: "Kanal archivieren …" }).click();
  const c = p.getByRole("dialog", { name: "Kanal archivieren: #allgemein" });
  assert.match(await c.innerText(), /für alle archiviert/);
  await c.getByRole("button", { name: "Abbrechen" }).click();
  assert.equal((await posted(p, "/archive")).length, 0, "Abbrechen writes nothing");
  await menu();
  await p.getByRole("menuitem", { name: "Kanal archivieren …" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Kanal archivieren" }).click();
  await p.waitForFunction(() => !document.querySelector('.bz-row[data-row="ch-allgemein"]'));
  assert.equal((await posted(p, "/channel/ch-allgemein/archive")).length, 1);
  await p.close();
});

test("new message as Buzz: pick people, the first message opens the DM; a person from the search starts one too", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  await p.getByRole("button", { name: "Neu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Neue Nachricht …" }).click();
  let d = p.getByRole("dialog", { name: "Neue Nachricht" });
  await d.getByLabel("Person suchen").fill("Jo");
  await d.getByRole("option", { name: /Jonas/ }).click();
  d = p.getByRole("dialog", { name: "Nachricht an Jonas" });
  await d.getByLabel("Nachricht").fill("Hallo Jonas");
  await d.getByRole("button", { name: "Senden" }).click();
  await p.waitForFunction(() => document.querySelector(".bz-title")?.textContent === "Jonas");
  assert.equal((await posted(p, "/demo/dm")).length, 1);
  assert.equal((await posted(p, "/demo/send")).at(-1).text, "Hallo Jonas");
  const search = p.getByLabel("Nachrichten, Kanäle und Personen suchen");
  await search.fill("Rhea");
  await p.locator(".bz-row", { hasText: "Neue Nachricht" }).first().locator("button").click();
  await p.getByRole("dialog", { name: "Nachricht an Rhea" }).waitFor();
  await p.keyboard.press("Escape");
  await search.fill("Mara");
  await p.waitForTimeout(400);
  assert.equal(await p.locator(".bz-row", { hasText: "Neue Nachricht" }).count(), 0, "Mara has a DM: no second row for her");
  await p.close();
});

// Activity (Buzz bundled/inbox): rows, filters, read/unread, follow, and the conversation beside the list.
test("Aktivität lists DMs, mentions, threads and reactions; filters as in Buzz", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Aktivität" }).click();
  await p.waitForSelector(".bz-arow");
  assert.equal(await p.locator(".bz-arow").count(), 6);
  assert.match(await p.locator(".bz-arow").first().innerText(), /Mara[\s\S]*DM[\s\S]*Es geht um den Export[\s\S]*und 1 weitere Nachricht/);
  assert.match(await p.locator('.bz-arow[data-act^="reaction:"]').last().innerText(), /Mara und Tomás[\s\S]*haben 👍 reagiert/);
  await p.getByRole("tab", { name: "Reaktionen" }).click();
  assert.equal(await p.locator(".bz-arow").count(), 2);
  await p.getByRole("tab", { name: "Erwähnungen" }).click();
  assert.equal(await p.locator(".bz-arow").count(), 2);
  await p.getByRole("button", { name: "Von Allen" }).click();
  await p.getByRole("menuitemradio", { name: "Agenten" }).click();
  assert.equal(await p.locator(".bz-arow").count(), 1, "only Kira's mention");
  assert.match(await p.locator(".bz-arow").innerText(), /Kira/);
  await p.getByRole("tab", { name: "Reaktionen" }).click();
  await p.waitForSelector(".bz-act-e");
  assert.match(await p.locator(".bz-act-e").innerText(), /Keine Aktivität in dieser Ansicht|Noch keine Reaktionen/);
  await p.getByRole("button", { name: "Filter zurücksetzen" }).click();
  assert.equal(await p.locator(".bz-arow").count(), 6);
  await p.getByRole("switch", { name: "Ungelesen" }).click();
  assert.equal(await p.locator(".bz-arow").count(), 3, "reactions are never unread");
  // kept on this device
  assert.deepEqual(JSON.parse((await p.evaluate(() => localStorage.getItem("jeff.buzz.activity.filter")))!), { view: "all", sender: "everyone", unread: true });
  await p.close();
});

test("Aktivität: a row opens its conversation beside the list; read, unread and follow from the menu", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Aktivität" }).click();
  await p.waitForSelector(".bz-arow");
  await p.locator('.bz-arow[data-act^="thread:"] .bz-arow-b').click();
  await p.waitForFunction(() => document.querySelector(".bz-pane .bz-thread")?.textContent?.includes("Kommt heute Abend"));
  assert.ok(await p.locator('.bz-pane [aria-label="Im Thread antworten, als Alex"], .bz-pane textarea').count(), "the normal composer answers");
  await p.locator('.bz-arow[data-act^="dm:"] .bz-arow-b').click();
  await p.waitForFunction(() => document.querySelector(".bz-pane")?.textContent?.includes("Hast du kurz Zeit?"));
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.querySelector(".bz-pane"));
  // A conversation open for 0.6 s counts as read (useReadMark), and on a slow machine these two were: counted from here.
  await p.evaluate(() => void ((window as any).__posts.length = 0));
  // Mark read from the row's quick button, unread from the menu.
  const dm = p.locator('.bz-arow[data-act^="dm:"]');
  await dm.hover();
  await dm.getByRole("button", { name: "Als gelesen markieren" }).click();
  await p.waitForFunction(() => !document.querySelector('.bz-arow[data-act^="dm:"]')?.classList.contains("unread"));
  await dm.click({ button: "right" });
  await p.getByRole("menuitem", { name: "Als ungelesen markieren" }).click();
  await p.waitForSelector('.bz-arow.unread[data-act^="dm:"]');
  // Follow: the thread row can be unfollowed, a DM row offers no follow.
  await p.locator('.bz-arow[data-act^="thread:"]').click({ button: "right" });
  await p.getByRole("menuitem", { name: "Thread nicht mehr folgen" }).click();
  await dm.click({ button: "right" });
  assert.equal(await p.getByRole("menuitem", { name: /folgen/ }).count(), 0);
  await p.keyboard.press("Escape");
  const posts = await p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => /\/(read|unread|follow)$/.test(x.path)));
  assert.deepEqual(posts.map((x) => x.path.split("/").pop()), ["read", "unread", "follow"].filter((k) => posts.some((x) => x.path.endsWith("/" + k))));
  const f = posts.find((x) => x.path.endsWith("/follow"))!;
  assert.equal(f.body.on, false);
  // Picking a channel leaves the Activity.
  await p.locator('.bz-row[data-row="ch-design"] .bz-rowb').click();
  await p.waitForFunction(() => !document.querySelector(".bz-act"));
  await p.close();
});

// Block 3: the full emoji picker (reactions and composer), community emoji, message links, "Auch an #kanal senden",
// details messages folded to their brief, diffs.
test("emoji picker: search, community emoji, a reaction goes out as :code:; the composer inserts at the caret", async () => {
  const p = await open("kinds");
  const m = p.locator(".bz-msg").filter({ hasText: "Sieht gut aus." });
  await reach(p, m);
  await m.getByRole("button", { name: "Reagieren" }).click();
  const dlg = p.getByRole("dialog", { name: "Reaktion" });
  await dlg.waitFor();
  assert.ok(await dlg.getByText("Oft genutzt").count());
  await dlg.locator(".bz-ep-h", { hasText: "Community" }).waitFor();
  await dlg.getByLabel("Emoji suchen").fill("party");
  await dlg.getByRole("button", { name: "party bee" }).click();
  await p.waitForFunction(() => !document.querySelector(".bz-ep"));
  const reacts = await p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => x.path.endsWith("/react")).map((x) => x.body.emoji));
  assert.deepEqual(reacts, [":party_bee:"]);
  assert.equal(JSON.parse((await p.evaluate(() => localStorage.getItem("jeff.buzz.emoji.recent")))!)[0], ":party_bee:", "a use goes first in Oft genutzt");
  // Search with Enter takes the first hit; Esc closes.
  await reach(p, m);
  await m.getByRole("button", { name: "Reagieren" }).click();
  await p.getByLabel("Emoji suchen").fill("thumbsup");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => x.path.endsWith("/react")).length === 2);
  // Composer: the emoji goes in at the caret.
  const field = p.locator(".bz-read > .mo-comp textarea");
  await field.fill("Danke  dir");
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));
  await p.locator(".bz-read > .mo-comp").getByRole("button", { name: "Emoji", exact: true }).click();
  await p.getByLabel("Emoji suchen").fill("tada");
  await p.keyboard.press("Enter");
  assert.equal(await field.inputValue(), "Danke 🎉 dir");
  // Community emoji in text and reactions are pictures.
  assert.ok(await p.locator('.bz-bubble img.bz-cemo[alt=":party_bee:"]').count(), "in the text");
  assert.ok(await p.locator('.bz-rc img.bz-cemo[alt=":party_bee:"]').count(), "as a reaction");
  await p.close();
});

test("message links open the message here; a reply sent to the channel shows there and opens its thread", async () => {
  const p = await open("kinds");
  const chip = p.locator(".bz-chref.msg");
  assert.match(await chip.innerText(), /#allgemein · Nachricht/);
  await chip.click();
  await p.waitForSelector(".bz-msg.hi");
  assert.match(await p.locator(".bz-msg.hi").innerText(), /kannst du kurz auf den Entwurf schauen/);
  const bc = p.locator(".bz-msg").filter({ hasText: "Gute Idee, machen wir so" });
  await bc.getByRole("button", { name: "Antwort im Thread" }).click();
  await p.waitForFunction(() => document.querySelector(".bz-thread")?.textContent?.includes("Kommt heute Abend"));
  // The thread composer offers "Auch an #allgemein senden" and sends it with the reply.
  await p.locator(".bz-thread").getByText("Auch an #allgemein senden").click();
  const tf = p.locator(".bz-thread .mo-comp textarea");
  await tf.fill("Passt");
  await tf.press("Enter");
  await p.waitForFunction(() => ((window as any).__posts as { path: string }[]).some((x) => x.path.endsWith("/send")));
  const sent = await p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => x.path.endsWith("/send")).map((x) => x.body));
  assert.equal(sent[0].broadcast, true);
  assert.ok(sent[0].root);
  assert.equal(await p.locator(".bz-thread .bz-also input").isChecked(), false, "back off after sending");
  await p.close();
});

test("details messages read as their brief with Mehr anzeigen; a diff shows file, commit and marked lines", async () => {
  const p = await open("kinds");
  const d = p.locator(".bz-msg").filter({ hasText: "Export-Lauf: Bericht" });
  const clip = d.locator(".bz-det-clip");
  const h = await clip.evaluate((el) => el.clientHeight);
  await d.getByRole("button", { name: "Mehr anzeigen" }).click();
  assert.ok((await clip.evaluate((el) => el.clientHeight)) > h + 40);
  await d.getByRole("button", { name: "Weniger anzeigen" }).click();
  const diff = p.locator(".bz-diff");
  assert.match(await diff.locator(".bz-diff-f").innerText(), /web\/src\/lib\/export\.ts[\s\S]*4f2a9c1/);
  assert.equal(await diff.locator(".add").count(), 1);
  assert.equal(await diff.locator(".del").count(), 1);
  await p.close();
});

// Saved (Buzz bundled/reminders RemindersPage): groups, label filters, row actions, deleting with Rückgängig.
const savedPosts = (p: Page) => p.evaluate(() => ((window as any).__posts as { path: string; body: any }[]).filter((x) => /\/(saved\/change|saved\/delete|save)$/.test(x.path)));
const gespeichert = async (p: Page) => (await p.getByRole("button", { name: /^Gespeichert/ }).click(), void (await p.locator(".bz-svr").first().waitFor()));

test("Gespeichert lists 'Jetzt fällig' and 'Später' as Buzz sorts them; label filters with counts; Erledigt one row per message", async () => {
  const p = await open();
  assert.match(await p.locator(".bz-actc").innerText(), /Gespeichert\s*1/, "the sidebar counts what is due now");
  await gespeichert(p);
  const heads = await p.locator(".bz-sv-gh").allInnerTexts();
  assert.deepEqual(heads.map((h) => h.replace(/\s+/g, " ").trim()), ["Jetzt fällig 1", "Später 3"]);
  // Later: the scheduled one first, then undated newest first.
  const later = await p.locator('.bz-sv-g[aria-label="Später"] .bz-svr .bz-arow-n').allInnerTexts();
  assert.deepEqual(later, ["Kira", "Mara", "Alex"]);
  assert.match(await p.locator('.bz-sv-g[aria-label="Später"] .bz-svr').first().innerText(), /Zahlen mit Mara abgleichen/, "the note under the text");
  assert.match(await p.locator('.bz-sv-g[aria-label="Jetzt fällig"] .bz-svr-chip.due.over').innerText(), /Fällig/);
  assert.deepEqual((await p.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()), ["Alle 4", "To-do 1", "Nachfassen 1", "Behalten 1", "Erledigt"]);
  await p.getByRole("tab", { name: /Nachfassen/ }).click();
  assert.equal(await p.locator(".bz-svr").count(), 1);
  assert.equal(await p.locator(".bz-svr-chip").filter({ hasText: "Nachfassen" }).count(), 0, "the label tab hides the label chip");
  await p.getByRole("tab", { name: /Erledigt/ }).click();
  assert.deepEqual(await p.locator(".bz-svr").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.status)), ["done", "cancelled"]);
  assert.match(await p.locator(".bz-svr").first().innerText(), /Erledigt · vor 2 Std\./);
  assert.equal(await p.evaluate(() => localStorage.getItem("jeff.buzz.saved.filter")), "completed");
  await p.close();
});

test("Gespeichert: done and restore, label, due presets, own time with a note, dismiss, delete waits for Rückgängig", async () => {
  const p = await open();
  await gespeichert(p);
  const ids: Record<string, number> = { Kira: 2, Mara: 3, Alex: 4 };
  const row = (name: string) => p.locator(`.bz-svr[data-saved$="${ids[name]}"]`);
  // Label from the chip
  await row("Alex").getByRole("button", { name: /Label ändern/ }).click();
  await p.getByRole("menuitem", { name: /^To-do/ }).click();
  await p.waitForFunction(() => document.querySelector('.bz-svr[data-saved$="4"] .bz-svr-chip')?.textContent?.includes("To-do"));
  // A preset due time, then own time and note
  await row("Mara").getByRole("button", { name: /Erinnerung setzen/ }).click();
  await p.getByRole("menuitem", { name: /In 3 Stunden/ }).click();
  await p.waitForFunction(() => document.querySelector('.bz-svr[data-saved$="3"] .bz-svr-chip.due.set'));
  await row("Mara").getByRole("button", { name: /Später erinnern/ }).click();
  await p.getByRole("menuitem", { name: "Eigene Zeit und Notiz …" }).click();
  await p.getByRole("dialog").getByLabel("Notiz", { exact: true }).fill("Rückruf vorbereiten");
  await p.getByRole("dialog").getByRole("button", { name: "Speichern" }).click();
  await p.waitForFunction(() => document.querySelector('.bz-svr[data-saved$="3"]')?.textContent?.includes("Rückruf vorbereiten"));
  // Done, then restore from Erledigt
  await row("Kira").getByRole("button", { name: /^Erledigt: Kira/ }).click();
  await p.waitForFunction(() => !document.querySelector('.bz-svr[data-saved$="2"][data-status="pending"]'));
  await p.getByRole("tab", { name: /Erledigt/ }).click();
  await row("Kira").getByRole("button", { name: /Wiederherstellen: Kira/ }).click();
  await p.waitForFunction(() => !document.querySelector('.bz-svr[data-saved$="2"]'));
  // Delete one, undo it; then Alle löschen and leave the page: the deletion goes out then, once.
  const done = p.locator('.bz-svr[data-saved$="5"]');
  await done.click({ button: "right" });
  await p.getByRole("menuitem", { name: "Löschen" }).click();
  await done.waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Rückgängig" }).click();
  await done.waitFor();
  await p.getByRole("button", { name: "Alle löschen" }).click();
  await p.locator(".bz-sv-undo").waitFor();
  assert.equal(await p.locator(".bz-svr").count(), 0);
  await p.getByRole("button", { name: "Aktivität" }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/saved/delete")));
  const posts = await savedPosts(p);
  const ch = posts.filter((x) => x.path.endsWith("/saved/change")).map((x) => x.body);
  const d = (n: number) => n.toString(16).padStart(32, "0");
  assert.deepEqual(ch[0], { id: d(4), label: "to-do" });
  assert.equal(ch[1].id, d(3));
  assert.ok(Math.abs(ch[1].notBefore - (Date.now() / 1000 + 3 * 3600)) < 120, "in 3 hours");
  assert.equal(ch[2].note, "Rückruf vorbereiten");
  assert.deepEqual(ch.slice(3), [{ id: d(2), status: "done" }, { id: d(2), status: "pending" }]);
  const del = posts.filter((x) => x.path.endsWith("/saved/delete"));
  assert.equal(del.length, 1, "one deletion, after the wait");
  assert.deepEqual(del[0].body.ids.sort(), [d(5), d(6)].sort(), "Rückgängig sent nothing; Alle löschen both closed items, once");
  await p.close();
});

test("⋯ 'Merken und ungelesen lassen' saves with the unread mark; 'Erinnern …' offers Buzz's own time and note", async () => {
  const p = await open();
  const m = p.locator(".bz-read .bz-msg").filter({ hasText: "Kann man das alte Formular abschalten" }).first();
  await m.hover();
  await m.getByRole("button", { name: "Mehr", exact: true }).click();
  await p.getByRole("menuitem", { name: "Merken und ungelesen lassen" }).click();
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/save")));
  const s = (await savedPosts(p)).find((x) => x.path.endsWith("/save"))!;
  assert.equal(s.body.unread, true);
  assert.equal(s.body.on, true);
  await m.hover();
  await m.getByRole("button", { name: "Mehr", exact: true }).click();
  await p.getByRole("menuitem", { name: /^Erinnern/ }).click();
  await p.getByRole("menuitem", { name: "Eigene Zeit und Notiz …" }).waitFor();
  await p.close();
});

// Composer (Buzz mention-draft, quiet-mentions, useOutsideMentions, ComposerLinkPreviews, composer-kept-agents).
test("composer chips as Buzz: a picked person is a chip, '@.' names quietly (dashed), someone outside gets 'Beim Senden hinzufügen'", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const box = p.getByRole("textbox", { name: /Nachricht an/ });
  await box.click();
  await box.pressSequentially("@Tom");
  await p.getByRole("menu", { name: "Erwähnen" }).waitFor();
  await box.press("Tab");
  await box.pressSequentially("und @.Rh");
  assert.match(await p.getByRole("menu", { name: "Erwähnen" }).innerText(), /Rhea · ohne Benachrichtigung/);
  await box.press("Tab");
  await box.pressSequentially("und @Le");
  assert.match(await p.getByRole("menu", { name: "Erwähnen" }).innerText(), /Lena · nicht im Kanal/);
  await box.press("Tab");
  assert.equal(await box.inputValue(), "@Tomás und @Rhea und @Lena ");
  // The mirror draws the same text with the chips; the field's own text is transparent over it.
  const mirror = p.locator(".bz-read .rd-mirror");
  assert.equal((await mirror.innerText()).replace(/\u200b/g, ""), await box.inputValue());
  assert.deepEqual(await mirror.locator(".bz-cm").evaluateAll((els) => els.map((e) => `${e.textContent}:${e.className}`)), ["@Tomás:bz-cm", "@Rhea:bz-cm quiet", "@Lena:bz-cm out"]);
  const [fb, mb] = await Promise.all([box.boundingBox(), mirror.boundingBox()]);
  assert.deepEqual([fb!.x, fb!.y, fb!.width, fb!.height].map(Math.round), [mb!.x, mb!.y, mb!.width, mb!.height].map(Math.round), "the mirror sits exactly under the field");
  assert.match(await p.locator(".bz-outs").innerText(), /Lena ist nicht in diesem Kanal und wird nicht benachrichtigt/);
  await p.getByRole("switch", { name: "Beim Senden hinzufügen" }).click();
  assert.match(await p.locator(".bz-outs").innerText(), /Lena wird beim Senden zu diesem Kanal hinzugefügt/);
  await box.press("Enter");
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/send")));
  const sent = (await posted(p, "/send"))[0];
  const hex = (n: number) => n.toString(16).padStart(64, "0");
  assert.equal(sent.text, "@Tomás und @Rhea und @Lena");
  assert.deepEqual(sent.mentions.sort(), [hex(2), hex(6)].sort());
  assert.deepEqual(sent.quiet, [hex(5)]);
  assert.deepEqual(sent.add, [hex(6)]);
  await p.close();
});

test("composer as Buzz: Markdown marks while typing, a link's card with × (sent as <url>), ⌘A keeps the agents, ⌘L and a click beside give the caret back", async () => {
  const p = await open("");
  await p.waitForSelector(".bz-msg");
  const box = p.getByRole("textbox", { name: /Nachricht an/ });
  await box.click();
  await box.pressSequentially("Bitte **bis Freitag** prüfen: `export.ts` ~~alt~~");
  const mirror = p.locator(".bz-read .rd-mirror");
  assert.deepEqual(await mirror.locator(".bz-dm").evaluateAll((els) => els.map((e) => e.className)), ["bz-dm b", "bz-dm c", "bz-dm s"]);
  await box.fill("Mehr unter https://www.example-handbuch.de/kapitel/export ");
  await p.locator(".bz-dcards .bz-card-l").waitFor();
  await p.getByRole("button", { name: /Keine Vorschau für/ }).click();
  assert.equal(await box.inputValue(), "Mehr unter <https://www.example-handbuch.de/kapitel/export> ");
  await p.waitForTimeout(700);
  assert.equal(await p.locator(".bz-dcards").count(), 0, "no card for <url>");
  // ⌘A, Backspace: the agent tagged first stays.
  await box.fill("");
  await box.pressSequentially("@Kir");
  await box.press("Tab");
  await box.pressSequentially("bitte den Export neu starten");
  await box.press("Meta+a");
  await box.press("Backspace");
  assert.equal(await box.inputValue(), "@Kira ");
  // ⌘L from elsewhere, and a click on the composer's empty space.
  await p.locator(".bz-title").first().click();
  await p.keyboard.press("Meta+l");
  assert.equal(await p.evaluate(() => document.activeElement?.closest(".bz-read > .mo-comp") !== null), true);
  await p.locator(".bz-title").first().click();
  const bar = await p.locator(".bz-read > .mo-comp .rd-cbar").boundingBox();
  await p.mouse.click(bar!.x + bar!.width / 2, bar!.y + bar!.height / 2);
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
  await p.close();
});

test("a new message keeps a draft per set of people (Buzz NewMessage)", async () => {
  const p = await open("");
  await p.getByRole("button", { name: "Neu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Neue Nachricht …" }).click();
  await p.getByLabel("Person suchen").fill("Jo");
  await p.getByRole("option", { name: /Jonas/ }).click();
  await p.getByRole("dialog").getByLabel("Nachricht").fill("Entwurf für Jonas");
  await p.getByRole("button", { name: "Abbrechen" }).click();
  await p.getByRole("button", { name: "Neu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Neue Nachricht …" }).click();
  await p.getByLabel("Person suchen").fill("Rh");
  await p.getByRole("option", { name: /Rhea/ }).click();
  assert.equal(await p.getByRole("dialog").getByLabel("Nachricht").inputValue(), "", "another set, another draft");
  await p.getByRole("button", { name: "Rhea entfernen" }).click();
  await p.getByLabel("Person suchen").fill("Jo");
  await p.getByRole("option", { name: /Jonas/ }).click();
  assert.equal(await p.getByRole("dialog").getByLabel("Nachricht").inputValue(), "Entwurf für Jonas");
  await p.close();
});

test("a person named without notifying ('@.') reads as a dashed chip in the message", async () => {
  const p = await open("kinds");
  await p.waitForSelector(".bz-msg");
  const m = p.locator(".bz-msg").filter({ hasText: "zur Info" });
  assert.equal(await m.locator(".bz-at.quiet").innerText(), "Rhea");
  assert.match((await m.locator(".bz-at.quiet").getAttribute("data-tip"))!, /nicht benachrichtigt/);
  await p.close();
});

// ---------------------------------------------------------------- "Jeff fragen" (BuzzJeff.tsx): the panel above the composer
const PARA = "Der Export läuft seit gestern wieder, die Liste ist vollständig und die Freigabe von Mara steht noch aus. ";
const LONG = Array.from({ length: 12 }, (_, i) => `**Punkt ${i + 1}.** ${PARA.repeat(3)}`).join("\n\n") + "\n\n```\nHallo Mara, der Export läuft wieder.\nKannst du die Freigabe heute noch geben?\n```";
const five = (w: string) => Array.from({ length: 5 }, (_, i) => `${w} ${i + 1}`).join("\n");
const askFld = (p: Page) => p.locator(".mo-ask").getByRole("textbox", { name: "Frage an Jeff" });

async function openAsk(place: "dm" | "kanal" | "spalte" | "blatt", w: number, h: number) {
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  // Always noon: shortly after midnight the thread's messages span two days, and the day line makes the list just taller
  // than its column. Then it rests at its end and rightly follows it when the panel grows.
  await p.clock.setSystemTime(new Date().setHours(12, 0));
  // the Mac app's clipboard button sits in front of the field, as Alex has it
  await p.addInitScript(() => ((window as any).jeffShell = { onKey: () => () => {}, clipboard: { onPasteFiles: () => () => {} } }));
  await p.goto(url);
  await p.waitForSelector(".bz-msg");
  if (place === "dm") {
    await p.locator(`.bz-row[data-row="${"0".repeat(61)}065"] .bz-rowb`).first().click();
    await p.waitForFunction(() => document.querySelector(".bz-read .bz-title")?.textContent === "Mara" && document.querySelector(".bz-read .bz-msg"));
  }
  if (place === "dm" || place === "kanal") await p.locator(".bz-rh").getByRole("button", { name: "Jeff fragen" }).click();
  else {
    await p.locator(".bz-thr").first().click();
    if (place === "spalte") await p.getByRole("button", { name: "In die Seitenspalte" }).click();
    await p.waitForSelector(place === "blatt" ? ".bz-thread.sheet .bz-msg" : ".bz-pane .bz-thread .bz-msg");
    await p.locator(".bz-thread").getByRole("button", { name: "Jeff zu diesem Thread fragen" }).click();
  }
  await p.waitForSelector(".mo-ask");
  await settled(p, ".mo-ask");
  return p;
}
/** What is wrong with the panel right now: nothing may leave it, cover the composer or be cut off. */
const askFaults = (p: Page) =>
  p.evaluate(() => {
    const out: string[] = [];
    const ask = document.querySelector<HTMLElement>(".mo-ask")!, col = ask.closest<HTMLElement>(".bz-thread, .bz-read")!;
    const r = (e: Element) => e.getBoundingClientRect();
    const a = r(ask), c = r(col.querySelector(":scope > .mo-comp .rd-pill")!), o = r(col);
    if (a.bottom > c.top - 12) out.push(`panel ends at ${a.bottom}, the message field begins at ${c.top}`);
    if (c.bottom > o.bottom || o.bottom > innerHeight) out.push("the message field leaves its card");
    if (a.top < r(col.querySelector(".bz-rh")!).bottom) out.push("panel over the header");
    const t = ask.querySelector<HTMLElement>(".mo-askt")!;
    for (const [n, e] of [["close", ask.querySelector(".mo-askh .rd-ib")], ["field", ask.querySelector(".mo-askc .rd-pill")], ["send", ask.querySelector(".mo-askc .rd-send")], ["quick", ask.querySelector(".mo-askquick")]] as const) {
      if (!e) { if (n !== "quick") out.push(n + " missing"); continue; }
      const b = r(e);
      if (b.top < a.top || b.bottom > a.bottom || b.left < a.left || b.right > a.right) out.push(`${n} leaves the panel (${b.top}–${b.bottom} in ${a.top}–${a.bottom})`);
      const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
      if (!hit || !e.contains(hit)) out.push(`${n} is covered`);
      if (t.childElementCount > 0 && t.offsetHeight && n !== "close" && b.top < r(t).bottom) out.push(`${n} over the conversation`);
    }
    if (t.scrollHeight > t.clientHeight + 1 && t.clientHeight < 60) out.push(`conversation only ${t.clientHeight}px high`);
    return out;
  });

for (const place of ["dm", "kanal", "spalte", "blatt"] as const)
  test(`Jeff fragen (${place}): the panel never covers the message field, its own field stays whole, only its conversation scrolls`, async () => {
    const bad: string[] = [];
    for (const [w, h] of [[1440, 900], [1100, 900], [955, 900], [1440, 650], [955, 650]]) {
      const p = await openAsk(place, w, h);
      const look = async (state: string) => bad.push(...(await askFaults(p)).map((x) => `${w}x${h} ${state}: ${x}`));
      const say = async (a: string, q = "Was ist offen?") => {
        await p.evaluate((t) => ((window as any).__answer = t), a);
        const n = await p.locator(".mo-askturn").count();
        await askFld(p).fill(q);
        await askFld(p).press("Enter");
        await p.waitForFunction((k) => document.querySelectorAll(".mo-askturn .md").length > 0 && document.querySelectorAll(".mo-askturn").length === k + 1 && document.querySelector(".mo-ask")?.getAttribute("aria-busy") === "false", n);
      };
      await look("leer");
      await say("Nichts zu tun.");
      await look("kurz");
      const list = p.locator(place === "dm" || place === "kanal" ? ".bz-read > .bz-msgs" : ".bz-thread .bz-msgs");
      const outer = () => p.evaluate(() => [scrollY, ...[...document.querySelectorAll(".rd-stage, .mo-page, .bz-read, .bz-thread, .bz-pane")].map((e) => e.scrollTop)].join());
      await list.hover();
      await p.mouse.wheel(0, -80);
      await p.waitForTimeout(150);
      const top = await list.evaluate((e) => e.scrollTop), was = await outer();
      await say(LONG);
      await look("lang");
      const t = await p.locator(".mo-askt").evaluate((e) => ({ over: e.scrollHeight - e.clientHeight, off: e.lastElementChild!.getBoundingClientRect().top - e.getBoundingClientRect().top, y: getComputedStyle(e).overflowY }));
      if (t.over < 50 || t.y !== "auto") bad.push(`${w}x${h} lang: the conversation does not scroll`);
      if (Math.abs(t.off) > 2) bad.push(`${w}x${h} lang: the new answer does not start at the top (${t.off})`);
      if ((await list.evaluate((e) => e.scrollTop)) !== top || (await outer()) !== was) bad.push(`${w}x${h} lang: the page or the message list moved`);
      await askFld(p).fill(five("Zeile"));
      await look("fünf Zeilen");
      await askFld(p).fill(five("Zeile").repeat(5));
      await look("langer Text");
      await askFld(p).fill(five("Zeile"));
      await p.locator(place === "dm" || place === "kanal" ? ".bz-read > .mo-comp textarea" : ".bz-thread .mo-comp textarea").fill(five("Nachricht"));
      await look("beide mehrzeilig");
      await p.close();
    }
    assert.deepEqual(bad, []);
  });

test("Jeff fragen about one message: the quote stays short, the draft goes into the message field, nothing is sent", async () => {
  const p = await openAsk("dm", 955, 650);
  const m = p.locator(".bz-msg").first();
  await m.locator(".bz-bubble").hover();
  await m.getByRole("button", { name: "Jeff dazu fragen" }).click();
  await p.waitForSelector(".mo-askq");
  await p.evaluate((t) => ((window as any).__answer = t), LONG);
  await p.getByRole("button", { name: "Antwort entwerfen" }).click();
  await p.waitForSelector(".mo-askdraft");
  await askFld(p).fill(five("Zeile"));
  assert.deepEqual(await askFaults(p), []);
  await p.getByRole("button", { name: "In Nachricht übernehmen" }).click();
  assert.equal(await p.locator(".bz-read > .mo-comp textarea").inputValue(), "Hallo Mara, der Export läuft wieder.\nKannst du die Freigabe heute noch geben?");
  assert.deepEqual(await posted(p, "/send"), []);
  await p.close();
});

// ---------------------------------------------------------------- "Jeff fragen" outlives a reload (server/asks)
const askSay = async (p: Page, q: string, a: string) => {
  await p.evaluate((t) => ((window as any).__answer = t), a);
  await askFld(p).fill(q);
  await askFld(p).press("Enter");
  await p.locator(".mo-askturn .md", { hasText: a }).waitFor();
};
const askSees = (p: Page) => p.locator(".mo-askme").allInnerTexts();
const askMenu = async (p: Page, item: string | RegExp) => (await p.getByRole("button", { name: "Chats hier" }).click(), await p.getByRole("menuitem", { name: item }).click());
const reopen = async (p: Page, place: "dm" | "blatt") => {
  await again(p);
  if (place === "blatt") {
    if (!(await p.locator(".bz-thread").count())) await p.locator(".bz-thr").first().click();
    await p.locator(".bz-thread").getByRole("button", { name: "Jeff zu diesem Thread fragen" }).click();
  } else await p.locator(".bz-rh").getByRole("button", { name: "Jeff fragen" }).click();
  await p.waitForSelector(".mo-ask");
  await settled(p, ".mo-ask");
};

for (const place of ["dm", "blatt"] as const)
  test(`Jeff fragen (${place}): after a reload the conversation is there again and goes on in the same chat`, async () => {
    const p = await openAsk(place, 1100, 900);
    assert.equal(await p.getByRole("button", { name: "Chats hier" }).count(), 0, "nothing to choose from yet");
    assert.equal(await p.locator(".mo-asklast").count(), 0);
    await askSay(p, "Ist der Export fertig?", "Ja, seit gestern.");
    await reopen(p, place);
    await p.locator(".mo-askturn .md", { hasText: "Ja, seit gestern." }).waitFor();
    assert.deepEqual(await askFaults(p), []);
    await askSay(p, "Sicher?", "Ganz sicher.");
    assert.deepEqual(await askSees(p), ["Ist der Export fertig?", "Sicher?"]);
    const sent = (await posted(p, "/api/ask")).at(-1);
    assert.equal(sent.chat, "ask-1");
    assert.equal(sent.context, "", "Jeff has the Buzz text already");
    await p.close();
  });

test("Jeff fragen: another message is another chat, the old ones stay in the menu; Neu starts over; as a session it opens beside", async () => {
  const p = await openAsk("dm", 1440, 900);
  await askSay(p, "Was ist mit dem Export?", "Läuft.");
  const m = p.locator(".bz-msg").first();
  await m.locator(".bz-bubble").hover();
  await m.getByRole("button", { name: "Jeff dazu fragen" }).click();
  await p.waitForSelector(".mo-askq");
  await p.locator(".mo-asklast", { hasText: "Was ist mit dem Export?" }).waitFor();
  assert.deepEqual(await askFaults(p), []);
  assert.deepEqual(await askSees(p), []);
  await askSay(p, "Was meint sie?", "Den Termin.");
  await askMenu(p, /Was ist mit dem Export/);
  await p.locator(".mo-askturn .md", { hasText: "Läuft." }).waitFor();
  assert.equal(await p.locator(".mo-askq").count(), 0, "back to the whole conversation");
  await askMenu(p, "Neu");
  await p.waitForSelector(".mo-askquick");
  assert.deepEqual(await askSees(p), []);
  await askMenu(p, /Was meint sie/);
  await p.locator(".mo-askturn .md", { hasText: "Den Termin." }).waitFor();
  assert.equal(await p.locator(".mo-askq").count(), 1, "its message is quoted again");
  await askMenu(p, "Als Session öffnen");
  await p.waitForSelector(".bz-pane.sess");
  assert.equal(await p.locator(".mo-ask").count(), 0);
  assert.deepEqual(await posted(p, "/send"), []);
  await p.close();
});

test("Jeff fragen: reloaded while Jeff answers, the answer still comes; a chat Hermes lost says so and offers a new one", async () => {
  const p = await openAsk("dm", 1100, 900);
  await p.evaluate(() => ((window as any).__askHang = true));
  await askFld(p).fill("Dauert das?");
  await askFld(p).press("Enter");
  await p.waitForFunction(() => localStorage.getItem("test.asks")?.includes("Dauert"));
  await reopen(p, "dm");
  await p.getByText("Jeff liest …").waitFor();
  await p.evaluate(() => localStorage.setItem("test.asks", localStorage.getItem("test.asks")!.replace('"q":"Dauert das?"', '"q":"Dauert das?","a":"Fertig."')));
  await p.locator(".mo-askturn .md", { hasText: "Fertig." }).waitFor();
  await p.evaluate(() => localStorage.setItem("test.asks", localStorage.getItem("test.asks")!.replace('"place"', '"gone":true,"place"')));
  await reopen(p, "dm");
  await p.getByText("Hermes hat diesen Chat nicht mehr").waitFor();
  assert.deepEqual((await askFaults(p)), []);
  await p.locator(".mo-ask").getByRole("button", { name: "Neu" }).click();
  await askSay(p, "Neuer Anlauf", "Gern.");
  assert.deepEqual(await askSees(p), ["Neuer Anlauf"]);
  await p.close();
});

// ---------------------------------------------------------------- Jeff's draft and a failed send never cost typed text
const DRAFT = "Hallo Mara, der Export läuft wieder.\nKannst du die Freigabe heute noch geben?";
const ALLG = "jeff.buzz.draft:demo:ch-allgemein:";
const inChannel = ".bz-read > .mo-comp textarea", inThread = ".bz-thread .mo-comp textarea";
const stored = (p: Page, k: string) => p.evaluate((x) => localStorage.getItem(x) ?? "", k);
/** Same page again with everything it stored, as after a reload. */
const again = async (p: Page) => (await p.goto(url + "?keep=1"), void (await p.waitForSelector(".bz-msg")));
async function takeDraft(p: Page, label: string) {
  await p.evaluate((d) => ((window as any).__answer = "Vorschlag:\n\n```\n" + d + "\n```"), DRAFT);
  await askFld(p).fill("Entwirf eine Antwort");
  await askFld(p).press("Enter");
  await p.getByRole("button", { name: label }).last().click();
}
const caretAtEnd = (p: Page, sel: string) => p.waitForFunction((s) => { const e = document.querySelector<HTMLTextAreaElement>(s); return !!e && document.activeElement === e && e.selectionStart === e.value.length && e.selectionEnd === e.value.length && e.scrollTop + e.clientHeight >= e.scrollHeight - 1; }, sel, { timeout: 3000 });

for (const place of ["dm", "kanal", "blatt"] as const)
  test(`Jeff's draft (${place}): alone in an empty field, below typed text otherwise; the store says the same, also after a reload`, async () => {
    const sel = place === "blatt" ? inThread : inChannel, label = place === "blatt" ? "In Antwort übernehmen" : "In Nachricht übernehmen";
    const p = await openAsk(place, 1100, 900);
    const key = "jeff.buzz.draft:" + (await p.locator(sel).evaluate((e) => (e.closest("[data-place]") as HTMLElement).dataset.place!.replaceAll("|", ":")));
    await takeDraft(p, label);
    await caretAtEnd(p, sel);
    assert.equal(await p.locator(sel).inputValue(), DRAFT);
    assert.equal(await stored(p, key), DRAFT);
    await p.locator(sel).fill("Moin Mara,\nkurz zum Export:");
    await takeDraft(p, label);
    await caretAtEnd(p, sel);
    const both = "Moin Mara,\nkurz zum Export:\n\n" + DRAFT;
    assert.equal(await p.locator(sel).inputValue(), both);
    assert.equal(await stored(p, key), both);
    await again(p);
    if (place === "blatt" && !(await p.locator(inThread).count())) await p.locator(".bz-thr").first().click();
    assert.equal(await p.locator(sel).inputValue(), both);
    assert.deepEqual(await posted(p, "/send"), []);
    await p.close();
  });

test("Jeff's draft for a closed thread with a stored draft: the thread opens with both, focus at the end", async () => {
  const p = await openAsk("kanal", 1100, 900);
  const m = p.locator(".bz-msg", { has: p.locator(".bz-thr") }).first();
  const root = (await m.getAttribute("data-mid"))!;
  await p.evaluate(([k, t]) => localStorage.setItem(k, t), [ALLG + root, "Schon angefangen"]);
  await p.locator(inChannel).fill("Bleibt im Kanal");
  await m.locator(".bz-bubble").first().hover();
  await m.getByRole("button", { name: "Jeff dazu fragen" }).click();
  await p.waitForSelector(".mo-askq");
  await takeDraft(p, "In Thread-Antwort übernehmen");
  await caretAtEnd(p, inThread);
  assert.equal(await p.locator(inThread).inputValue(), "Schon angefangen\n\n" + DRAFT);
  assert.equal(await stored(p, ALLG + root), "Schon angefangen\n\n" + DRAFT);
  assert.equal(await p.locator(inChannel).inputValue(), "Bleibt im Kanal");
  await p.close();
});

/** Sends "@Mara das Bild" with one attachment; the send hangs until fail(). */
async function hangingSend(p: Page) {
  await p.evaluate(() => {
    (window as any).__hold = true;
    // the upload runs over XMLHttpRequest: answered here, nothing leaves the page
    (window as any).XMLHttpRequest = class { upload = {}; status = 200; responseText = JSON.stringify({ url: "https://relay.example/" + "e".repeat(64) + ".pdf", sha256: "e".repeat(64), size: 3, type: "application/pdf", name: "angebot.pdf" }); onload?: () => void; open() {} setRequestHeader() {} send() { setTimeout(() => this.onload?.(), 5); } };
  });
  await p.locator(".bz-read > .mo-comp input[type=file]").setInputFiles({ name: "angebot.pdf", mimeType: "application/pdf", buffer: Buffer.from("pdf") });
  await p.locator(".bz-read .rd-achip", { hasText: "angebot.pdf" }).waitFor();
  await p.locator(inChannel).pressSequentially("Hallo @Mar");
  await p.getByRole("menu", { name: "Erwähnen" }).waitFor();
  await p.keyboard.press("Tab");
  await p.locator(inChannel).pressSequentially("das Angebot");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => !!(window as any).__fail);
  assert.equal(await p.locator(inChannel).inputValue(), "");
}
const FAILED = "Hallo @Mara das Angebot";
/** The next send must carry the restored attachment and the mention. */
async function resend(p: Page) {
  await p.evaluate(() => ((window as any).__hold = false));
  await p.locator(inChannel).press("Enter");
  await p.waitForFunction(() => (window as any).__posts.some((x: any) => x.path.endsWith("/send")));
  return (await posted(p, "/send"))[0];
}

test("a failed send over newly typed text: both stay, the caret keeps its place, attachment and mention survive, also a reload", async () => {
  const p = await open();
  await hangingSend(p);
  await p.locator(inChannel).pressSequentially("Neuer Text");
  await p.keyboard.press("ArrowLeft");
  await p.evaluate(() => (window as any).__fail());
  const both = FAILED + "\n\nNeuer Text";
  await p.waitForFunction(([s, t]) => document.querySelector<HTMLTextAreaElement>(s)?.value === t, [inChannel, both], { timeout: 3000 });
  assert.equal(await p.locator(inChannel).evaluate((e: HTMLTextAreaElement) => e.selectionStart), both.length - 1);
  assert.equal(await stored(p, ALLG), both);
  await again(p);
  assert.equal(await p.locator(inChannel).inputValue(), both);
  assert.equal(await p.locator(".bz-read .rd-achip", { hasText: "angebot.pdf" }).count(), 1, "the attachment is back");
  const s = await resend(p);
  assert.equal(s.text, both);
  assert.match(JSON.stringify(s), /angebot\.pdf/);
  assert.match(JSON.stringify(s), new RegExp("0{63}1"), "Mara is still named");
  await p.close();
});

test("a failed send: two at once both come back; a failed thread reply leaves the channel's text alone", async () => {
  const p = await open();
  await p.evaluate(() => ((window as any).__hold = true));
  for (const t of ["Erste", "Zweite"]) (await p.locator(inChannel).fill(t), await p.locator(inChannel).press("Enter"));
  await p.locator(inChannel).fill("Getippt");
  await p.locator(".bz-thr").first().click();
  await p.locator(inThread).fill("Antwort");
  await p.locator(inThread).press("Enter");
  await p.waitForFunction(() => (window as any).__posts.filter((x: any) => x.path.endsWith("/send")).length === 3);
  await p.evaluate(() => (window as any).__fail());
  await p.waitForFunction((s) => document.querySelector<HTMLTextAreaElement>(s)?.value === "Antwort", inThread, { timeout: 3000 });
  assert.deepEqual((await p.locator(inChannel).inputValue()).split("\n\n").sort(), ["Erste", "Getippt", "Zweite"]);
  assert.equal(await stored(p, ALLG), await p.locator(inChannel).inputValue());
  await p.close();
});

test("a send that fails after its channel was left is back when the channel opens again, with what was stored there", async () => {
  const p = await open();
  await hangingSend(p);
  await p.locator(inChannel).fill("Neuer Text");
  await p.locator('.bz-row[data-row="ch-design"] .bz-rowb').click();
  await p.waitForFunction(() => document.querySelector(".bz-read .bz-title")?.textContent === "#design");
  await p.evaluate(() => (window as any).__fail());
  await p.waitForFunction(() => document.body.textContent?.includes("Nicht gesendet"));
  assert.equal(await p.locator(inChannel).inputValue(), "", "nothing lands in the other channel");
  await p.locator('.bz-row[data-row="ch-allgemein"] .bz-rowb').first().click();
  await p.waitForFunction(() => document.querySelector(".bz-read .bz-title")?.textContent === "#allgemein");
  assert.equal(await p.locator(inChannel).inputValue(), FAILED + "\n\nNeuer Text");
  assert.equal(await p.locator(".bz-read .rd-achip", { hasText: "angebot.pdf" }).count(), 1);
  await p.close();
});
