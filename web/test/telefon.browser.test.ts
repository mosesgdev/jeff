// The phone with Jeff in the whole app (headless Chrome, never a window on screen; made-up server and call,
// telefon/main.tsx and livecall/fake.ts): one call from the navbar that goes on through every page, one bar that is
// always there and covers nothing, its own conversation without Bereich, no jump, no second call.
// Before 28 Dec the bar lived in the composer that had started the call: on the next page it was gone while the
// microphone and the shared screen went on, with no way to hang up.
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
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/telefon", publicDir: import.meta.dirname + "/../public", cacheDir: import.meta.dirname + "/../../node_modules/.vite-telefon-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

const BAR = "section.rd-live";
async function open(view = "heute", o: { width?: number; height?: number; answer?: string; touch?: boolean } = {}) {
  const p = await browser.newPage({ viewport: { width: o.width ?? 1440, height: o.height ?? 800 }, hasTouch: !!o.touch });
  await p.addInitScript(fakeLive, { answer: o.answer ?? "video" });
  await p.addInitScript(() => localStorage.setItem("jeff.nav", "top"));
  await p.goto(url + "#" + encodeURIComponent(view));
  await p.waitForSelector("header.tb", { timeout: 20_000 });
  return p;
}
const phone = (p: Page) => p.locator("header.tb").getByRole("button", { name: "Jeff anrufen" });
async function start(p: Page) {
  await phone(p).click();
  await p.waitForSelector(BAR + ".listening");
}
const go = async (p: Page, v: string) => {
  await p.evaluate((h) => void (location.hash = encodeURIComponent(h)), v);
  await p.waitForFunction((h) => decodeURIComponent(location.hash.slice(1)) === h, v);
  await p.waitForTimeout(250);
};
const at = (p: Page) => p.evaluate(() => decodeURIComponent(location.hash.slice(1)));
const live = (p: Page, f: string) => p.evaluate(`(() => { const L = window.live; return ${f}; })()`) as Promise<any>;
const posts = (p: Page, path: string) => p.evaluate((x) => (window as any).posts.filter((q: any) => q.path === x).map((q: any) => q.body), path) as Promise<any[]>;
let n = 0;
const say = (p: Page, text: string) => live(p, `(L.emit({ type: "session.input_transcript.delta", delta: ${JSON.stringify(text)} }), L.emit({ type: "session.delegation.created", delegation: { id: "d${++n}" } }))`);
const answers = (p: Page) => live(p, "L.sent.filter((e) => e.type === 'session.commentary.append').map((e) => e.content)");
/** The bar is there once, in the window, over nothing: the page starts under it. */
async function bar(p: Page, where: string) {
  assert.equal(await p.locator(BAR).count(), 1, `${where}: eine Anzeige`);
  const b = await p.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    const st = document.querySelector("main.rd-stage")!.getBoundingClientRect();
    const end = document.querySelector(s + ' [aria-label="Auflegen"]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(end.x + end.width / 2, end.y + end.height / 2);
    return { l: r.left, r: innerWidth - r.right, gap: st.top - r.bottom, hit: !!hit?.closest('[aria-label="Auflegen"]'), wide: document.documentElement.scrollWidth > innerWidth };
  }, BAR);
  assert.ok(b.l >= 0 && b.r >= 0 && b.gap >= 0 && b.hit && !b.wide, `${where}: ${JSON.stringify(b)}`);
}

test("through every page: the bar, sharing and hanging up stay; hanging up ends microphone and picture; no jump", async () => {
  const p = await open("heute");
  await p.evaluate(() => {
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => ((window as any).mic = await g(c));
  });
  await start(p);
  assert.equal(await at(p), "heute", "the view stays");
  await p.click(BAR + " .share");
  await p.waitForSelector(BAR + " .share.on");
  for (const v of ["bereich:nord", "bereich:nord|hermes~angebot", "jeff", "eingang", "buzz", "mail", "whatsapp", "kalender", "heute"]) {
    await go(p, v);
    await bar(p, v);
    assert.equal((await p.locator(BAR + " .share.on").textContent())!.trim(), "Teilt Bildschirm", v);
    assert.equal(await live(p, "L.tracks[0].readyState"), "live");
  }
  // A question while Alex is somewhere else: his view stays.
  await go(p, "buzz");
  await say(p, "Was steht heute an?");
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => e.type === "session.commentary.append"));
  assert.equal(await at(p), "buzz");
  await p.getByRole("button", { name: "Stumm" }).click();
  assert.equal(await p.evaluate(() => (window as any).mic.getAudioTracks()[0].enabled), false);
  await go(p, "eingang");
  assert.match((await p.locator(BAR + " .rd-live-l").textContent())!, /Stumm/);
  await p.click(BAR + ' [aria-label="Auflegen"]');
  assert.equal(await p.locator(BAR).count(), 0);
  assert.equal(await p.evaluate(() => (window as any).mic.getTracks()[0].readyState), "ended");
  assert.equal(await live(p, "L.tracks[0].readyState"), "ended");
  // The next call starts with the microphone on and without a picture.
  await start(p);
  assert.equal(await p.locator(BAR + " .mute.on").count(), 0);
  assert.equal(await p.locator(BAR + " .share.on").count(), 0);
  await p.close();
});

test("its own conversation: no Bereich, no project, one per call; the place goes along, no content; a click opens it", async () => {
  const p = await open("bereich:nord|hermes~angebot");
  await start(p);
  assert.equal((await posts(p, "/api/sessions/start")).length, 0, "no session before the first hand-off");
  assert.equal(await p.getByRole("button", { name: "Gespräch öffnen" }).count(), 0);
  await say(p, "Worum geht es hier?");
  await p.waitForFunction(() => (window as any).posts.some((q: any) => q.path === "/api/sessions/start"));
  // Right after it a second one: the same session.
  await say(p, "Und was fehlt noch?");
  await p.waitForFunction(() => (window as any).live.sent.filter((e: any) => e.type === "session.commentary.append").length === 2);
  const [s, ...more] = await posts(p, "/api/sessions/start");
  assert.equal(more.length, 0);
  assert.deepEqual([s.title, s.area, s.project, s.voiceFrom], ["Gespräch mit Jeff", null, null, undefined]);
  const [said, hint] = s.prompt.split("\n\n--- Attached Context ---\n");
  assert.equal(said, "Worum geht es hier?");
  assert.match(hint, /Seite: Bereich Kunde Nord/);
  assert.match(hint, /„Angebot für Nord prüfen“ \(Id hermes~angebot\)/);
  assert.ok(!/Lieferzeit|drei Punkte/.test(hint), "only the place");
  assert.equal(s.voice, true);
  // On Buzz: the page's name and nothing from it.
  await go(p, "buzz");
  await say(p, "Und das hier?");
  await p.waitForFunction(() => (window as any).live.sent.filter((e: any) => e.type === "session.commentary.append").length === 3);
  const texts = (await p.evaluate(() => (window as any).rpcs.filter((r: any) => r.method === "prompt.submit").map((r: any) => r.params.text))) as string[];
  assert.match(texts.at(-1)!, /^Und das hier\?\n\n--- Attached Context ---\n[\s\S]*Seite: Buzz$/);
  assert.ok(!/Geheim|Mara|allgemein/.test(texts.join()));
  assert.deepEqual(await answers(p), ["Erledigt.", "Erledigt.", "Erledigt."]);
  assert.equal((await posts(p, "/api/sessions/start")).length, 1);
  assert.equal(await at(p), "buzz");
  // Counts as open in front while the call runs, so nothing is told twice; over with the call.
  const here = (await posts(p, "/api/notify/presence")).filter((x) => x.device === "web-anruf");
  assert.ok(here.length && here[0].fg && /^hermes~neu/.test(here[0].session));
  await p.getByRole("button", { name: "Gespräch öffnen" }).click();
  await p.waitForFunction(() => /jeff\|hermes~neu/.test(decodeURIComponent(location.hash)));
  assert.equal(await p.getByText("Ansicht in der Jeff-App").count(), 0, "the hint is not in the transcript");
  await bar(p, "das Gespräch");
  await p.click(BAR + ' [aria-label="Auflegen"]');
  assert.deepEqual((await posts(p, "/api/notify/presence")).filter((x) => x.device === "web-anruf").at(-1), { device: "web-anruf", fg: false, session: null, need: null });
  // The next call is the next conversation.
  await start(p);
  await say(p, "Hallo.");
  await p.waitForFunction(() => (window as any).posts.filter((q: any) => q.path === "/api/sessions/start").length === 2);
  await p.close();
});

test("beside an open session: linked to it, in its Bereich and project, the same bar, no jump; the end is told", async () => {
  const p = await open("bereich:nord|hermes~angebot");
  await p.locator(".rd-livebtn").first().click();
  await p.waitForSelector(BAR + ".listening");
  assert.equal((await posts(p, "/api/voice/live"))[0].origin, "hermes~angebot");
  await say(p, "Was fehlt?");
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => e.type === "session.commentary.append"));
  const [s] = await posts(p, "/api/sessions/start");
  assert.deepEqual([s.title, s.area, s.project, s.voiceFrom], ["Gespräch zu „Angebot für Nord prüfen“", "nord", "messe", "hermes~angebot"]);
  assert.match(s.prompt, /--- Attached Context ---\nKontext der Session/);
  assert.equal(await at(p), "bereich:nord|hermes~angebot");
  await go(p, "heute");
  await bar(p, "heute");
  await p.click(BAR + ' [aria-label="Auflegen"]');
  await p.waitForFunction(() => (window as any).posts.some((q: any) => q.path === "/api/voice/ended"));
  await p.close();
});

test("never two calls: every voice button hangs up or does nothing while one runs", async () => {
  const p = await open("heute");
  await start(p);
  const speak = p.getByRole("button", { name: "Sprechen", exact: true });
  if (await speak.count()) await speak.first().click();
  await go(p, "jeff");
  assert.equal(await p.locator(".rd-livebtn").first().getAttribute("aria-label"), "Auflegen");
  assert.equal(await phone(p).count(), 0);
  assert.equal((await posts(p, "/api/voice/live")).length, 1);
  await p.locator(".rd-livebtn").first().click();
  assert.equal(await p.locator(BAR).count(), 0);
  // Two quick clicks: one call at most, never two lines.
  await phone(p).dblclick();
  await p.waitForTimeout(300);
  assert.ok((await p.locator(BAR).count()) <= 1);
  assert.ok((await posts(p, "/api/voice/live")).length <= 2);
  await p.close();
});

test("hung up while the microphone is still asked for: it does not stay open", async () => {
  const p = await open("heute");
  await p.evaluate(() => {
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => (await new Promise((ok) => ((window as any).allow = ok)), ((window as any).mic = await g(c)));
  });
  await phone(p).click();
  await p.click(BAR + ' [aria-label="Auflegen"]');
  await p.evaluate(() => (window as any).allow());
  await p.waitForFunction(() => (window as any).mic?.getTracks()[0].readyState === "ended");
  assert.equal(await p.locator(BAR).count(), 0);
  assert.equal((await posts(p, "/api/voice/live")).length, 0);
  await p.close();
});

test("no address starts a call: a link into Jeff may come from any web page", async () => {
  for (const q of ["#anrufen", "#call", "#jeff-call", "#jeff|call", "?call=start#jeff", "?jeff-call=start#heute"]) {
    const p = await browser.newPage();
    await p.addInitScript(fakeLive, { answer: "video" });
    await p.addInitScript(() => sessionStorage.setItem("jeff.live.start", "1")); // the old way in from Heute is gone too
    await p.goto(url + q);
    await p.waitForSelector("header.tb");
    await p.evaluate(() => window.postMessage({ type: "jeff-call", detail: "start" }, "*"));
    await p.waitForTimeout(300);
    assert.equal(await p.locator(BAR).count(), 0, q);
    assert.equal((await posts(p, "/api/voice/live")).length, 0, q);
    await p.close();
  }
});

test("a deploy during the call reloads the page only after hanging up", async () => {
  const p = await open("heute");
  await start(p);
  await p.evaluate(() => (((window as any).same = true), (window as any).__live({ t: "app.build", build: "neu" })));
  await p.waitForTimeout(400);
  assert.equal(await p.evaluate(() => (window as any).same), true);
  await bar(p, "nach dem Deploy");
  await Promise.all([p.waitForEvent("load"), p.click(BAR + ' [aria-label="Auflegen"]')]);
  assert.equal(await p.evaluate(() => (window as any).same), undefined);
  await p.close();
});

test("an error stays readable on every page until closed; the next call starts", async () => {
  const p = await open("heute", { answer: "fail" });
  await phone(p).click();
  await p.waitForSelector(BAR + ".error");
  await go(p, "eingang");
  assert.match((await p.locator(BAR).textContent())!, /zu viele Anfragen/);
  assert.equal(await phone(p).count(), 1);
  await p.getByRole("button", { name: "Schließen" }).click();
  assert.equal(await p.locator(BAR).count(), 0);
  await p.close();
});

for (const width of [900, 955, 1100])
  test(`${width}px and Fokusmodus: the phone in the navbar, the bar in the window, the transcript opens in place`, async () => {
    const p = await open("jeff", { width });
    const b = (await phone(p).boundingBox())!;
    assert.ok(b.x > 0 && b.x + b.width < width);
    await start(p);
    await live(p, `(L.emit({ type: "session.input_transcript.delta", delta: "Hallo Jeff" }), L.emit({ type: "session.output_transcript.delta", delta: "Hallo Alex" }))`);
    await bar(p, "jeff");
    await p.getByRole("button", { name: "Mitschrift" }).click();
    assert.match((await p.locator(BAR + " .rd-live-t").textContent())!, /Hallo Jeff.*Hallo Alex/);
    await bar(p, "mit Mitschrift");
    await p.keyboard.press("Control+Shift+F");
    await p.waitForSelector(".rd-root.focus");
    await p.waitForTimeout(300);
    await bar(p, "Fokusmodus");
    await p.close();
  });

test("on a phone: fullscreen, made small it goes on in the bar through the app", async () => {
  const p = await open("jeff", { width: 390, height: 800, touch: true });
  await p.locator(".rd-livebtn").first().click();
  await p.waitForSelector(".rd-livefs.listening");
  assert.equal(await p.locator(BAR).count(), 0, "one display");
  await p.getByRole("button", { name: "Anruf klein anzeigen" }).click();
  assert.equal(await p.locator(".rd-livefs").count(), 0);
  await go(p, "eingang");
  await bar(p, "eingang");
  await p.close();
});

const kid = (id: string, title: string, state = "running") => ({ id: `t3~${id}`, harness: "t3", native: id, title, state });
const kids = (p: Page, list: object[]) => p.evaluate((l) => (window as any).kids(l), list);
const steered = (p: Page) => p.evaluate(() => (window as any).rpcs.filter((r: any) => r.method === "session.steer").map((r: any) => r.params.text)) as Promise<string[]>;
const started = (p: Page) => p.waitForFunction(() => (window as any).posts.some((q: any) => q.path === "/api/sessions/start"));
const hear = (p: Page, text: string) => live(p, `L.emit({ type: "session.input_transcript.delta", delta: ${JSON.stringify(text)} })`);

test("a sentence with a pause to think is one order; what he adds while Jeff works reaches the running task, also while sharing, and is answered once", async () => {
  const p = await open("heute");
  await p.evaluate(() => void ((window as any).slow = true));
  await start(p);
  await p.locator(BAR).getByRole("button", { name: /teilen/i }).first().click();
  await p.waitForFunction(() => (window as any).live.line.includes("track"));
  // 29 Dec: the first half went to Jeff here, the second waited 99 s behind it.
  await say(p, "Prüf mal, was bei dir, ");
  await p.waitForTimeout(1200);
  assert.equal((await posts(p, "/api/sessions/start")).length, 0, "he is still thinking");
  await say(p, "was da falsch läuft");
  await started(p);
  const first = (await posts(p, "/api/sessions/start"))[0].prompt as string;
  assert.match(first, /^Prüf mal, was bei dir, was da falsch läuft\n/);
  await say(p, ", aber nur auf dem iPhone.");
  await p.waitForFunction(() => (window as any).rpcs.some((r: any) => r.method === "session.steer"));
  // Said without a delegation of the voice model.
  await hear(p, "und auf Deutsch");
  await p.waitForFunction(() => (window as any).rpcs.filter((r: any) => r.method === "session.steer").length === 2, undefined, { timeout: 8000 });
  // An order of its own, shown with a picture: still not behind the running one.
  await p.waitForTimeout(4500);
  await say(p, "Schreib auch Daniel.");
  await p.waitForFunction(() => (window as any).rpcs.filter((r: any) => r.method === "session.steer").length === 3, undefined, { timeout: 8000 });
  const all = await steered(p);
  assert.match(all[0], /^aber nur auf dem iPhone\.\n\n--- Attached Context ---\n\[Jeff-App: gesprochen, während du arbeitest\]/);
  assert.match(all[1], /^und auf Deutsch\n/);
  assert.match(all[2], /^Schreib auch Daniel\.\n\n\[Angehängte Datei: .*still\.jpg/);
  assert.deepEqual(await p.evaluate(() => (window as any).queued), [], "nothing waits behind the turn");
  await p.evaluate(() => (window as any).finish("Beides ist fertig."));
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => e.content === "Beides ist fertig."));
  await p.waitForTimeout(1500);
  assert.deepEqual(await answers(p), ["Beides ist fertig."], "said once");
  assert.equal(await p.locator(BAR + ".listening").count(), 1);
  assert.equal((await posts(p, "/api/sessions/start")).length, 1);
  await p.close();
});

test("two orders one after the other: each on its own, each answered", async () => {
  const p = await open("heute");
  await start(p);
  await say(p, "Starte die Prüfung.");
  await said(p, 1);
  await p.waitForTimeout(300);
  await say(p, "Schreib Daniel.");
  await said(p, 2);
  const texts = (await p.evaluate(() => (window as any).rpcs.filter((r: any) => r.method === "prompt.submit").map((r: any) => r.params.text))) as string[];
  assert.equal(texts.length, 1);
  assert.match(texts[0], /^Schreib Daniel\./);
  assert.ok(!/während du arbeitest/.test(texts[0]));
  assert.deepEqual(await steered(p), []);
  await p.close();
});

test("hanging up: half a sentence never becomes an order, a finished one still does", async () => {
  const p = await open("heute");
  await start(p);
  await say(p, "Lösch bitte die");
  await p.waitForTimeout(200);
  await p.click(BAR + ' [aria-label="Auflegen"]');
  await p.waitForTimeout(3000);
  assert.equal((await posts(p, "/api/sessions/start")).length, 0);
  await start(p);
  await say(p, "Räum die Ablage auf.");
  await p.click(BAR + ' [aria-label="Auflegen"]');
  await started(p);
  await p.waitForTimeout(500);
  assert.deepEqual((await posts(p, "/api/sessions/start")).map((x) => x.prompt.split("\n")[0]), ["Räum die Ablage auf."]);
  await p.close();
});

const knows = (p: Page) => live(p, "L.sent.filter((e) => e.type === 'session.thinking.append').map((e) => e.content)") as Promise<string[]>;
const three = [kid("a", "Navbar umbauen"), kid("b", "Auto-Bereich"), kid("c", "Mockup Kalender")];

test("three Unter-Sessions run: the voice knows their number and titles without asking Jeff", async () => {
  const p = await open("heute");
  await start(p);
  await say(p, "Starte drei Sessions.");
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => e.type === "session.commentary.append"));
  await kids(p, three);
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => /Navbar umbauen/.test(e.content ?? "")), undefined, { timeout: 6000 });
  const k = (await knows(p)).at(-1)!;
  assert.match(k, /3 laufen/);
  for (const t of three) assert.ok(k.includes(`„${t.title}“: läuft`));
  assert.deepEqual(await answers(p), ["Erledigt."], "knowing is silent");
  await p.close();
});

const said = (p: Page, n: number) => p.waitForFunction((k) => (window as any).live.sent.filter((e: any) => e.type === "session.commentary.append").length === k, n, { timeout: 15_000 });
async function withThree(p: Page) {
  await start(p);
  await say(p, "Starte drei Sessions.");
  await said(p, 1);
  await kids(p, three);
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => /3 laufen/.test(e.content ?? "")));
}

test("one answers, one waits: one message in a pause; Jeff's later answer comes too and counts as read; a refused word ends nothing", async () => {
  const p = await open("heute");
  await start(p);
  assert.match((await knows(p))[0], /Es gibt gerade keine/);
  await say(p, "Starte drei Sessions.");
  await said(p, 1);
  await kids(p, three);
  await p.waitForFunction(() => (window as any).live.sent.some((e: any) => /3 laufen/.test(e.content ?? "")));
  // Alex is speaking while it happens.
  await live(p, `L.emit({ type: "session.input_transcript.delta", delta: "Ich erzähl dir noch " })`);
  await kids(p, [{ ...three[0], state: "replied" }, { ...three[1], state: "waiting" }]);
  for (let i = 0; i < 6; i++) await p.waitForTimeout(500), await live(p, `L.emit({ type: "session.input_transcript.delta", delta: "etwas " })`);
  assert.equal((await answers(p)).length, 1, "not while he speaks");
  await said(p, 2);
  assert.equal((await answers(p))[1], "„Auto-Bereich“ wartet auf dich. „Navbar umbauen“ hat geantwortet, geprüft ist das noch nicht.");
  await p.evaluate(() => (window as any).jeff("Der Navbar-Umbau ist geprüft."));
  await said(p, 3);
  assert.equal((await answers(p))[2], "Jeff meldet nach: Der Navbar-Umbau ist geprüft.");
  await p.waitForFunction(() => (window as any).posts.some((q: any) => /^\/api\/sessions\/hermes~neu\d+\/read$/.test(q.path)));
  const own = await live(p, "L.sent.filter((e) => /^stand_/.test(e.event_id))");
  assert.ok(own.every((e: any) => e.delegation_id === null && /^session\.(thinking|commentary)\.append$/.test(e.type)));
  await live(p, `L.emit({ type: "error", error: { client_event_id: "stand_1", message: "x" } })`);
  assert.equal(await p.locator(BAR + ".listening").count(), 1);
  await p.close();
});

test("hung up meanwhile: nothing more goes out, and the next call is a new one", async () => {
  const p = await open("heute");
  await withThree(p);
  await kids(p, [{ ...three[0], state: "replied" }]);
  await p.click(BAR + ' [aria-label="Auflegen"]');
  const n = await live(p, "L.sent.length");
  await p.waitForTimeout(3000);
  assert.equal(await live(p, "L.sent.length"), n);
  await start(p);
  assert.match((await knows(p)).at(-1)!, /Es gibt gerade keine/);
  assert.equal(await p.getByRole("button", { name: "Gespräch öffnen" }).count(), 0);
  await p.close();
});

test("the line breaks: the next call goes on in the same session with its Unter-Sessions", async () => {
  const p = await open("heute");
  await withThree(p);
  await live(p, `L.emit({ type: "error", error: { message: "weg" } })`);
  await p.waitForSelector(BAR + ".error");
  await kids(p, [{ ...three[2], state: "replied" }]);
  // The first try does not get through: the next one still goes on there.
  await phone(p).click();
  await p.click(BAR + ' [aria-label="Auflegen"]');
  await start(p);
  await p.waitForFunction(() => /2 laufen, 1 hat geantwortet/.test((window as any).live.sent.filter((e: any) => e.type === "session.thinking.append").at(-1)?.content ?? ""));
  assert.match((await posts(p, "/api/voice/live")).at(-1).context, /dasselbe Gespräch/);
  await p.waitForFunction(() => (window as any).live.sent.at(-1)?.content === "„Mockup Kalender“ hat geantwortet, geprüft ist das noch nicht.", undefined, { timeout: 10_000 });
  await say(p, "Und weiter?");
  await p.waitForFunction(() => (window as any).live.sent.at(-1)?.content === "Erledigt.");
  assert.equal((await posts(p, "/api/sessions/start")).length, 1, "no second session");
  await p.close();
});
