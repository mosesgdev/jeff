// Where a chat stands while Jeff works (DESIGN.md "Nichts springt"): who is at the end stays there, who scrolled up keeps
// his line. The real views against made-up data (web/test/stand/main.tsx), the navbar on top; the paragraph he reads is
// measured in every painted frame, a jump that corrects itself afterwards is a failure too.
// Part of the deploy's gate (scripts/check.ts). Run: node --test web/test/stand.browser.test.ts   (MESS=1 prints all numbers;
// TEIL=a gives a second run beside it a cache of its own)
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/stand", cacheDir: import.meta.dirname + "/../../node_modules/.vite-stand-test" + (process.env.TEIL ?? ""), plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

type Kind = "hermes" | "koord" | "btw" | "t3" | "wa";
const KINDS: Kind[] = ["hermes", "koord", "btw", "t3"];
const WORDS = "Die Karten folgen der Skala und der Abstand bleibt im Verlauf gleich, auch wenn die Woche neu geladen wird. ";
const para = (id: string, n: number) => `Absatz ${id} ${WORDS.repeat(1 + (n % 3))}`;
const answer = (i: number, n: number) => Array.from({ length: n }, (_, k) => para(`${i}.${k}`, i + k)).join("\n\n");

/** One chat on screen and what happens to it, the same for Hermes and T3. */
class Chat {
  turns: { q: string; a: string; steps: number }[] = [];
  live = false;
  readonly p: Page;
  readonly k: Kind;
  constructor(p: Page, k: Kind) { this.p = p; this.k = k; }
  get t3() { return this.k === "t3"; }
  private rows(): unknown[] {
    return this.turns.flatMap((t, i): unknown[] => {
      const run = this.live && i === this.turns.length - 1;
      const at = 1_790_000_000 + i * 100;
      if (this.t3) return [{ id: `u${i}`, kind: "user", text: t.q, at: at * 1000 }, ...Array.from({ length: t.steps }, (_, s) => this.step(i, s, run && s === t.steps - 1)).flat(), ...(t.a ? [{ id: `a${i}`, kind: "assistant", text: t.a, at: at * 1000 + 50_000 }] : [])];
      return [{ role: "user", content: t.q, timestamp: at }, ...Array.from({ length: t.steps }, (_, s) => [{ role: "assistant", content: `Zwischenstand ${i}.${s}: ich sehe mir die Karten an.`, timestamp: at + s, tool_calls: [{ id: `c${i}.${s}`, function: { name: "terminal", arguments: `{"command":"pnpm test ${s}"}` } }] }, { role: "tool", tool_call_id: `c${i}.${s}`, content: "ok" }]).flat(), ...(t.a ? [{ role: "assistant", content: t.a, timestamp: at + 50 }] : [])];
    });
  }
  private step(i: number, s: number, running: boolean) {
    const at = (1_790_000_000 + i * 100) * 1000 + s * 1000;
    return [{ id: `s${i}.${s}`, kind: "assistant", text: `Zwischenstand ${i}.${s}: ich sehe mir die Karten an.`, at }, { id: `w${i}.${s}`, kind: "tool", name: "Bash", input: `pnpm test ${s}`, output: "ok", status: running ? "running" : "done", at }];
  }
  /** Tells the page what is stored now. */
  store() { return this.p.evaluate(([r, l]) => (window as any).hist(r, l), [this.rows(), this.live] as const); }
  gw(type: string, payload: object = {}) { return this.p.evaluate(([t, p]) => (window as any).gw(t, p), [type, payload] as const); }
  item(x: object) { return this.p.evaluate((x) => (window as any).item(x), x); }
  get last() { return this.turns.length - 1; }
  /** A turn starts: a message from somewhere (a report of an Unter-Session) and Jeff at work. */
  async begin(q: string) {
    this.turns.push({ q, a: "", steps: 0 });
    this.live = true;
    await this.store();
    if (this.t3) { await this.item({ id: `u${this.last}`, kind: "user", text: q, at: Date.now() }); await this.p.evaluate(() => (window as any).t3state("running")); }
    else await this.gw("message.start");
    await this.p.evaluate(() => (window as any).list("running"));
  }
  async work(n = 1) {
    for (let j = 0; j < n; j++) {
      const i = this.last, s = this.turns[i].steps++;
      await this.store();
      if (this.t3) for (const x of this.step(i, s, false)) await this.item(x);
      else {
        await this.gw("message.interim", { text: `Zwischenstand ${i}.${s}: ich sehe mir die Karten an.` });
        await this.gw("tool.start", { tool_id: `c${i}.${s}`, name: "terminal", args: { command: `pnpm test ${s}` } });
        await this.gw("tool.complete", { tool_id: `c${i}.${s}`, result: "ok" });
      }
      await this.p.waitForTimeout(30);
    }
  }
  async say(text: string) {
    this.turns[this.last].a += text;
    await this.store();
    if (this.t3) await this.item({ id: `a${this.last}`, kind: "assistant", text: this.turns[this.last].a, at: Date.now() });
    else await this.gw("message.delta", { text });
    await this.p.waitForTimeout(25);
  }
  async finish() {
    this.live = false;
    await this.store();
    if (this.t3) await this.p.evaluate(() => (window as any).t3state("done"));
    else await this.gw("message.complete", { text: this.turns[this.last].a });
    await this.p.evaluate(() => (window as any).list("replied"));
    await this.p.waitForTimeout(400);
  }
  /** The whole history once more: the window came to the front, or the line broke. */
  async reread(broken = false) {
    await this.store();
    if (this.t3 || broken) await this.p.evaluate(() => (window as any).drop());
    else await this.p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await this.p.waitForTimeout(broken ? 1500 : 400);
  }
  async up(px: number) {
    await this.p.locator(this.k === "wa" ? ".mo-msgs.wa" : (this.k === "btw" ? ".is-btw " : "") + ".rd-scr").hover();
    for (let left = px; left > 0; left -= 200) (await this.p.mouse.wheel(0, -Math.min(200, left)), await this.p.waitForTimeout(20));
    await this.p.waitForTimeout(250);
  }
  /** Follows `words` (default: the first paragraph in view) through every frame of `f`. */
  async watch(what: string, f: () => Promise<unknown>, words?: string): Promise<{ off: number; end: number; lost: number; rest: number; restEnd: number; frames: number }> {
    const w = words ?? (await this.p.evaluate(() => (window as any).reading()));
    assert.ok(!String(w).startsWith("undefined"), "a paragraph is in view");
    await this.p.evaluate((w) => (window as any).tape(w), w);
    await this.p.waitForTimeout(60);
    await f();
    await this.p.waitForTimeout(250);
    const r = await this.p.evaluate(() => (window as any).tapeEnd());
    if (process.env.MESS) console.log(`MESSUNG ${this.k} ${what}: „${w.trim()}“ höchstens ${r.off.toFixed(1)} px, am Schluss ${r.end.toFixed(1)} px, ${r.lost}x weg, Ende ${Math.round(r.restEnd)} px entfernt, ${r.frames} Bilder`);
    return r;
  }
  async keeps(what: string, f: () => Promise<unknown>, words?: string) {
    const r = await this.watch(what, f, words);
    assert.ok(r.off <= 2 && r.lost === 0, `${this.k}, ${what}: the line he reads moved by ${r.off.toFixed(1)}px, ${r.lost} frames without it`);
  }
}

const waMsgs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, at: 1_790_000_000_000 + i * 60_000, fromMe: i % 4 === 1, type: "chat", body: para(`w${i}`, i), hasMedia: false, filename: null, author: `Person ${i % 3}`, authorId: `p${i % 3}`, quoted: null }));

async function open(k: Kind, o: { width?: number; turns?: number; steps?: number } = {}): Promise<Chat> {
  const p = await browser.newPage({ viewport: { width: o.width ?? 1100, height: 760 } });
  p.setDefaultTimeout(10_000);
  p.on("pageerror", (e) => assert.fail(e.message));
  // Pictures come when the test lets them.
  await p.route(/bild-\d+\.png/, async (r) => { await p.waitForFunction(() => (window as any).pics, null, { timeout: 0 }).catch(() => {}); await r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="380"><rect width="500" height="380" fill="#89a"/></svg>' }).catch(() => {}); });
  await p.goto(url + "?k=" + k);
  await p.waitForFunction(() => (window as any).start);
  const c = new Chat(p, k);
  c.turns = Array.from({ length: o.turns ?? (k === "btw" ? 32 : 45) }, (_, i) => ({ q: `Frage ${i}`, a: answer(i, 1 + ((i * 7) % 5)), steps: i % 3 }));
  await c.store();
  if (k === "wa") await p.evaluate((m) => (window as any).wa(m), waMsgs(70));
  await p.evaluate(() => (window as any).start());
  if (k === "btw") {
    if (!(await p.locator(".rd-ses-row > .rd-pane:not([hidden])").count())) await p.locator(".nb-toggle").click();
    await p.getByRole("tab", { name: /^Nebenfrage/ }).click();
  }
  await p.waitForFunction(() => (window as any).box()?.querySelectorAll("p, .mo-wb").length > 10);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  assert.deepEqual(await p.evaluate(() => [localStorage.getItem("jeff.nav"), !!document.querySelector("header.tb"), !!document.querySelector(".rd-rail")]), ["top", true, false], "navbar on top, no rail");
  return c;
}
/** The kinds run side by side, each in its own page. */
const all: Record<Kind, [string, () => Promise<void>][]> = { hermes: [], koord: [], btw: [], t3: [], wa: [] };
const chat = (name: string, kinds: Kind[], f: (c: Chat) => Promise<void>, o?: Parameters<typeof open>[1]) => {
  for (const k of kinds) all[k].push([`${k}: ${name}`, async () => { const c = await open(k, o); try { await f(c); } finally { await c.p.close(); } }]);
};

// ---- at the end ----
chat("who is at the end stays there: steps, an answer that grows, the steps folding, read anew", KINDS, async (c) => {
  const r = await c.watch("am Ende", async () => {
    await c.begin("Bau das um");
    await c.work(10);
    for (let i = 0; i < 25; i++) await c.say(i ? (i % 6 ? " " : "\n\n") + WORDS : "Fertig. ");
    await c.finish();
    await c.reread();
    await c.reread(true);
  }, " ");
  assert.ok(r.rest <= 2, `${c.k}: up to ${r.rest}px away from the end`);
});

// ---- he scrolled up ----
chat("he reads an older answer while a whole turn runs", KINDS, async (c) => {
  await c.begin("Bau das um");
  await c.work(3);
  await c.up(1500);
  await c.keeps("ganzer Zug", async () => {
    await c.work(8);
    for (let i = 0; i < 12; i++) await c.say(" " + WORDS);
    await c.finish();
  });
});
chat("a report of an Unter-Session arrives, and the next one", KINDS, async (c) => {
  await c.up(900);
  await c.keeps("Rückmeldungen", async () => {
    for (const n of [1, 2]) {
      await c.begin(`[Rückmeldung aus Unter-Session] T3 „Karten prüfen ${n}“ hat geantwortet.\n\nFertig.\n\nSession-Id: hermes~kind. Prüf das Ergebnis.`);
      await c.work(2);
      await c.say(WORDS);
      await c.finish();
    }
  });
});
chat("he reads the answer while the steps above it fold away", KINDS, async (c) => {
  await c.begin("Bau das um");
  await c.work(14);
  await c.say(answer(99, 14));
  await c.up(500);
  await c.keeps("Schritte über ihm", () => c.finish());
});
chat("the step he reads folds away: the next line in view stays", KINDS, async (c) => {
  await c.begin("Bau das um");
  await c.work(24);
  await c.say(answer(99, 9));
  // the answer's first paragraph low in the window, steps above it
  const at = await c.p.evaluate(() => { const b = (window as any).box(); const e = [...b.querySelectorAll("p")].find((e: any) => e.textContent.startsWith("Absatz 99.0 ")) as HTMLElement; return e.getBoundingClientRect().top - b.getBoundingClientRect().top; });
  await c.up(420 - at);
  await c.keeps("Lesezeile klappt ein", () => c.finish(), "Absatz 99.0 ");
});
chat("the history is read again: the oldest messages fell out of it", KINDS, async (c) => {
  await c.up(1200);
  await c.begin("Noch eins");
  await c.say(WORDS);
  await c.finish();
  await c.keeps("neu gelesen", () => c.reread());
  await c.keeps("neu verbunden", () => c.reread(true));
});
chat("the history is replaced by a shorter one (Kompression)", KINDS, async (c) => {
  await c.up(1200);
  await c.keeps("Kompression", async () => {
    c.turns.splice(c.k === "btw" ? 1 : 0, c.turns.length - 20);
    await c.reread();
  });
});
chat("read again while the turn runs, then the answer goes on", KINDS, async (c) => {
  await c.begin("Bau das um");
  await c.work(6);
  await c.say(answer(99, 3));
  await c.up(1300);
  await c.keeps("Snapshot im Lauf", async () => {
    await c.reread();
    await c.say("\n\n" + WORDS);
    await c.work(3);
    await c.reread(true);
    await c.finish();
  });
});
chat("pictures above and below his line load late", KINDS, async (c) => {
  for (const i of [-20, -9, -6, -3, -2].map((n) => c.turns.length + n)) c.turns[i].a = `MEDIA:/w/bild-${i}.png\n\n` + c.turns[i].a + `\n\nMEDIA:/w/bild-${i}${i}.png`;
  await c.reread();
  await c.up(900);
  await c.keeps("Bilder", async () => {
    await c.p.evaluate(() => ((window as any).pics = true));
    await c.p.waitForFunction(() => [...(window as any).box().querySelectorAll("img.rd-mimg")].some((e: any) => e.complete && e.naturalWidth), null, { timeout: 3000 }).catch(() => {});
    await c.p.waitForTimeout(500);
  });
});
chat("cards above and below his line change their height", KINDS, async (c) => {
  await c.up(1500);
  await c.keeps("Karten", async () => {
    for (const h of [180, 40, 260, 0])
      for (const [edge, more] of [["first", h], ["last", 200 - h / 2]] as const) {
        await c.p.evaluate(([edge, h]) => {
          const b = (window as any).box(), items = [...b.querySelectorAll("[data-message-id]")];
          const top = b.getBoundingClientRect().top, over = items.filter((e: any) => e.getBoundingClientRect().bottom < top).at(-2);
          const host = edge === "first" ? (window as any).over ??= over : items.at(-1);
          const card = host.querySelector(":scope > .karte") ?? host.appendChild(Object.assign(document.createElement("div"), { className: "karte" }));
          (card as HTMLElement).style.cssText = `height:${h}px;flex:none;transition:height 120ms`;
        }, [edge, more] as const);
        await c.p.waitForTimeout(200);
      }
  });
});
chat("he stands just above the end and the page gets shorter, then longer", KINDS, async (c) => {
  await c.begin("Bau das um");
  await c.work(12);
  await c.say(answer(99, 6));
  await c.up(180);
  await c.keeps("kurz über dem Ende", async () => {
    await c.finish();
    await c.begin("Weiter");
    await c.work(4);
    for (let i = 0; i < 12; i++) await c.say(" " + WORDS);
    await c.finish();
  });
});
chat("sending takes him to the end, and it follows again", ["hermes", "koord", "t3"], async (c) => {
  await c.up(1500);
  await c.p.locator(".rd-scomp textarea").first().fill("Und noch die Uhr");
  await c.p.keyboard.press("Enter");
  if (c.t3) await c.begin("Und noch die Uhr");
  await c.p.waitForTimeout(500);
  const r = await c.watch("gesendet", async () => { if (!c.t3) { c.turns.push({ q: "Und noch die Uhr", a: "", steps: 0 }); c.live = true; } for (let i = 0; i < 8; i++) await c.say(" " + WORDS); }, " ");
  assert.ok(r.rest <= 2, `up to ${r.rest}px away from the end`);
});

// ---- the window's widths Alex uses: a column of its own beside the side column, and the full window ----
for (const width of [955, 1440])
  chat(`${width}px: he reads through a whole turn and the history read anew; at the end he stays there`, KINDS, async (c) => {
    await c.up(1500);
    const turn = async (q: string) => {
      await c.begin(q);
      await c.work(6);
      for (let i = 0; i < 8; i++) await c.say(" " + WORDS);
      await c.finish();
      c.turns.splice(c.k === "btw" ? 1 : 0, 6); // older turns are gone
      await c.reread();
    };
    // T3 names its items by number: they stay when nothing is summed up.
    if (c.t3) c.turns.splice = () => [];
    await c.keeps(`${width}px`, () => turn("Bau das um"));
    for (let i = 0; i < 80 && (await c.p.evaluate(() => { const b = (window as any).box(); return b.scrollHeight - b.scrollTop - b.clientHeight > 1; })); i++) (await c.p.mouse.wheel(0, 600), await c.p.waitForTimeout(20));
    const r = await c.watch(`${width}px am Ende`, () => turn("Und noch eins"), " ");
    assert.ok(r.rest <= 2, `up to ${r.rest}px away from the end`);
  }, { width });

// ---- WhatsApp: the server only tells the newest 60, so every new message takes the oldest one away ----
chat("he reads older messages while new ones come; at the end he stays there", ["wa"], async (c) => {
  const more = (n: number) => c.p.evaluate((m) => (window as any).wa(m), waMsgs(n)).then(() => c.p.waitForTimeout(400));
  const r = await c.watch("am Ende", async () => { for (let n = 71; n < 75; n++) await more(n); }, " ");
  assert.ok(r.rest <= 2, `up to ${r.rest}px away from the end`);
  await c.up(1500);
  await c.keeps("neue Nachrichten", async () => { for (let n = 75; n < 82; n++) await more(n); });
});

describe("stand", { concurrency: 5 }, () => {
  for (const list of Object.values(all)) describe("", { concurrency: 1 }, () => { for (const [name, f] of list) test(name, f); });
});
