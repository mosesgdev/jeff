// What is said in a call with Jeff (the page and helpers of telefon/): when Alex's words go to Jeff (lib/callTurn.ts) and
// what the voice knows of the call's Unter-Sessions (lib/callStand.ts). Beside telefon.browser.test.ts, so both stay
// well inside the two minutes of scripts/check.ts.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BAR, answers, browser, live, open, phone, posts, say, serve, start, url } from "./telefon/page.ts";

serve("gespraech");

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

test("a session's field while Jeff works: words and a pasted picture go into the running turn, and stop ends it", async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  p.setDefaultTimeout(8000);
  await p.goto(url + "?laeuft#" + encodeURIComponent("session:hermes~angebot"));
  const field = p.locator("textarea").last();
  await field.fill("Nimm Blau");
  await field.press("Enter");
  await p.getByText("Gelenkt").waitFor();
  await field.evaluate((el) => {
    const d = new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0))], "bild.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  });
  await p.waitForTimeout(300);
  await field.fill("So wie hier");
  await field.press("Enter");
  await p.waitForFunction(() => (window as any).rpcs.filter((r: any) => r.method === "session.steer").length === 2);
  const texts = await steered(p);
  assert.equal(texts[0], "Nimm Blau");
  assert.match(texts[1], /^So wie hier\n\n\[Angehängte Datei: bild\.png.* → \/tmp\/still\.jpg\]$/);
  assert.deepEqual(await p.evaluate(() => (window as any).queued), [], "nothing waits behind the turn");
  await p.getByRole("button", { name: "Stoppen" }).click();
  await p.getByRole("button", { name: "Stoppen" }).waitFor({ state: "detached" });
  assert.deepEqual(await p.evaluate(() => (window as any).rpcs.filter((r: any) => r.method === "session.interrupt").map((r: any) => r.params.execution_generation)), [1]);
  await p.close();
});
