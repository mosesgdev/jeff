// Sharing the screen in a GPT Live call (headless Chrome, never a window on screen; WebRTC and the picker are
// stand-ins, livecall/fake.ts): every call starts without a picture, one button shares and ends it, a delegation
// carries one still only while sharing, no button where the answer or the model takes no video.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";
import { fakeLive } from "./livecall/fake.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/livecall", cacheDir: import.meta.dirname + "/../../node_modules/.vite-livecall-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const share = (p: Page) => p.locator(".rd-live .share");
const live = (p: Page, f: string) => p.evaluate(`(() => { const L = window.live; return ${f}; })()`) as Promise<any>;
async function call(answer = "video", before?: (p: Page) => Promise<unknown>, query = "") {
  const p = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await p.addInitScript(fakeLive, { answer });
  await p.goto(url + query);
  await before?.(p);
  await p.click(".rd-livebtn");
  await p.waitForSelector(answer === "fail" ? ".rd-live.error" : ".rd-live.listening");
  return p;
}
const delegate = async (p: Page, n: number) => {
  await live(p, `(L.emit({ type: "session.input_transcript.delta", delta: "Was ist das?" }), L.emit({ type: "session.delegation.created", delegation: { id: "d${n}" } }))`);
  await p.waitForFunction((k) => (window as any).asks.length === k, n);
  return p.evaluate((k) => (window as any).asks[k - 1], n);
};

test("starts without a picture; share, delegate with one still, end: the line is empty and the track stopped", async () => {
  const p = await call();
  assert.deepEqual(await live(p, "L.transceivers.map((t) => t.kind + ' ' + t.init.direction)"), ["video sendonly"]);
  assert.equal((await share(p).textContent())!.trim(), "Bildschirm teilen");
  assert.deepEqual([await live(p, "L.line"), await live(p, "L.tracks.length")], [[], 0]);
  assert.equal((await delegate(p, 1)).still, null);
  await share(p).click();
  await p.waitForSelector(".rd-live .share.on");
  assert.equal((await share(p).textContent())!.trim(), "Teilt Bildschirm");
  assert.deepEqual(await live(p, "L.line"), ["track"]);
  assert.equal(await live(p, "L.tracks[0].contentHint"), "detail");
  const a = await delegate(p, 2); // at once: the first picture may still be on its way
  assert.ok(a.still > 1000);
  assert.equal(a.type, "image/jpeg");
  await p.waitForTimeout(1200); // the screen stands still by now and sends nothing more
  assert.ok((await delegate(p, 3)).still > 1000);
  await share(p).click();
  await p.waitForSelector(".rd-live .share:not(.on)");
  assert.deepEqual(await live(p, "L.line"), ["track", null]);
  assert.equal(await live(p, "L.tracks[0].readyState"), "ended");
  assert.equal((await delegate(p, 4)).still, null);
  const told = await live(p, "L.sent.filter((e) => e.type === 'session.instructions.append').map((e) => e.content)");
  assert.equal(told.length, 2);
  assert.match(told[0], /teilt jetzt/);
  assert.match(told[1], /nur noch Verlauf/);
  // A refused word about sharing does not end the call.
  await live(p, "L.emit({ type: 'error', error: { client_event_id: 'share_2', message: 'x' } })");
  assert.equal(await p.locator(".rd-live.error").count(), 0);
  await p.close();
});

test("cancelled: no word; refused by macOS and broken: a note, the call goes on; the note can be closed", async () => {
  const p = await call();
  for (const [pick, note] of [["cancel", null], ["system", /Systemeinstellungen/], ["broken", /Gespräch läuft weiter/]] as const) {
    await live(p, `L.pick = "${pick}"`);
    await share(p).click();
    await p.waitForTimeout(100);
    if (note) assert.match((await p.locator(".rd-live-n").textContent())!, note);
    else assert.equal(await p.locator(".rd-live-n").count(), 0);
    assert.equal(await p.locator(".rd-live.listening").count(), 1);
  }
  await p.click('.rd-live-n [aria-label="Hinweis schließen"]');
  assert.equal(await p.locator(".rd-live-n").count(), 0);
  await p.close();
});

test("hanging up while sharing, and while the picker is still open, stops the capture", async () => {
  const p = await call();
  await share(p).click();
  await p.waitForSelector(".rd-live .share.on");
  await p.click(".rd-live-h .rd-live-x:last-child");
  assert.equal(await live(p, "L.tracks[0].readyState"), "ended");
  await p.click(".rd-livebtn");
  await p.waitForSelector(".rd-live.listening");
  assert.equal(await p.locator(".rd-live .share.on").count(), 0); // the next call starts without a picture
  await live(p, `L.pick = "open"`);
  await share(p).click();
  await p.click(".rd-live-h .rd-live-x:last-child");
  await live(p, "L.release()");
  await p.waitForFunction(() => (window as any).live.tracks.length === 2);
  await p.waitForTimeout(50);
  assert.equal(await live(p, "L.tracks[1].readyState"), "ended");
  assert.equal(await live(p, "L.line.length"), 1);
  await p.close();
});

test("no button where video is refused, the model does not see, or the browser cannot share", async () => {
  for (const [answer, before] of [["audio", undefined], ["blind", undefined], ["video", (p: Page) => p.evaluate(() => ((navigator.mediaDevices as any).getDisplayMedia = undefined))]] as const) {
    const p = await call(answer, before);
    assert.equal(await share(p).count(), 0, answer);
    if (before) assert.deepEqual(await live(p, "L.transceivers"), []);
    await p.close();
  }
});

test("the bar fits a narrow composer beside a session: nothing over the edge, both buttons whole", async () => {
  const p = await call("video", undefined, "?w=360");
  await share(p).click();
  await p.waitForSelector(".rd-live .share.on");
  const [bar, ...btns] = await p.$$eval(".rd-live-h, .rd-live-h .rd-live-x", (els) => els.map((e) => ({ l: e.getBoundingClientRect().left, r: e.getBoundingClientRect().right, h: e.getBoundingClientRect().height })));
  for (const b of btns) assert.ok(b.l >= bar.l && b.r <= bar.r + 0.5 && b.h < 32, JSON.stringify([bar, btns]));
  await p.close();
});

test("in the Mac app a refusal right after the click leads to macOS' settings; an app from before asks for a restart", async () => {
  for (const [old, note] of [[false, /macOS erlaubt Jeff/], [true, /neu starten/]] as const) {
    const p = await call("video", (q) => q.evaluate((o) => void ((window as any).jeffShell = { kind: "electron", ...(o ? {} : { screenBlocked: async () => true, screenSettings: async () => void ((window as any).opened = true) }) }), old), "?w=360");
    await live(p, `L.pick = "broken"`);
    await share(p).click();
    assert.match((await p.locator(".rd-live-n").textContent())!, note);
    const settings = p.getByRole("button", { name: "Einstellungen öffnen" });
    assert.equal(await settings.count(), old ? 0 : 1);
    if (!old) await settings.click(), assert.equal(await p.evaluate(() => (window as any).opened), true);
    const over = await p.$eval(".rd-live", (e) => e.scrollWidth - e.clientWidth);
    assert.ok(over <= 0, `${over}px über den Rand`);
    await p.close();
  }
});
