// Generative UI in the real app, headless (never a window on screen): an artifact card, a ::preview widget with a
// chart, a resize and a send button, an unknown directive, light and dark, wide and narrow, navbar on top. Then
// the checks that need the running app: a click on the widget's button sends exactly its text into this session
// (and nothing before the click), the widget grows with its content, a rewritten file shows after the next turn,
// a click on the card opens the link through the session's browser path.
//
// Real: this checkout's web app and the Jeff server behind JEFF_URL (the mini1 tunnel) for everything it reads.
// Seeded, in this page only: one demo session (made-up names) in the session list, its history answered on the
// page's own gateway socket, and its widget file. Nothing reaches Hermes or the server: every non-GET request is
// answered locally, and the demo session's prompt.submit is recorded here instead of sent.
//
// Run: JEFF_URL=http://127.0.0.1:4410 OUT=dir node web/test/genui-shots.ts
import { chromium, type Page, type WebSocketRoute } from "playwright-core";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const JEFF = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const OUT = process.env.OUT ?? "genui-shots";
const PORT = Number(process.env.PORT ?? 5198);
mkdirSync(OUT, { recursive: true });

const vite = await createServer({
  configFile: join(import.meta.dirname, "../vite.config.ts"),
  logLevel: "error",
  server: {
    port: PORT,
    strictPort: true,
    proxy: {
      "/api": {
        target: JEFF,
        ws: true,
        changeOrigin: false,
        configure: (proxy) => {
          proxy.on("proxyReq", (req) => req.setHeader("origin", "http://127.0.0.1:5173"));
          proxy.on("proxyReqWs", (req) => req.setHeader("origin", "http://127.0.0.1:5173"));
        },
      },
    },
  },
});
await vite.listen();
const BASE = `http://127.0.0.1:${PORT}/`;
const areas = ((await (await fetch(JEFF + "/api/config")).json()) as { areas: { id: string }[] }).areas.map((a) => a.id);

// ---------- the demo session (made up) ----------
const NATIVE = "genui-demo-0001";
const SID = "hermes~" + NATIVE;
const FILE = "/Users/demo/projects/muster/umsatz.html";
const ART = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c";
const now = Date.now();
const SESSION = { id: SID, harness: "hermes", native: NATIVE, profile: "default", area: areas[0] ?? null, project: null, title: "Generative UI · Testsession", titleSource: "user", state: "done", stateAt: now - 60_000, createdAt: now - 3_600_000, updatedAt: now - 60_000, item: null, buzz: null, preview: "Fragen und Umsatz-Widget" };
const ANSWER = [
  "Die Fragen für das Gespräch mit der Muster GmbH stehen als Artefakt:",
  `::artifact{url="${ART}" title="Muster GmbH: Fragen für unser Gespräch am Donnerstag mit allen offenen Punkten aus dem Angebot" kind="document"}`,
  "Und die Umsätze je Quartal als Widget:",
  `::preview{file="${FILE}"}`,
  "Klick auf **Q4 im Detail**, dann rechne ich das Quartal nach.",
  '::status{title="Entwurf liegt im Projektordner"}',
  "Das Angebot als Datei:",
  "MEDIA:/Users/demo/projects/muster/angebot.pdf",
  '::link{url="https://example.com/muster" title="Musterseite"}',
  `::browser{url="${ART}?sk=demo-token" title="Fragen"}`,
].join("\n");
const HISTORY = [
  { role: "user", content: "Mach mir die Fragen für Donnerstag fertig und zeig mir die Umsätze kurz als Diagramm.", timestamp: (now - 3_500_000) / 1000 },
  { role: "assistant", content: ANSWER, timestamp: (now - 3_400_000) / 1000 },
];
/** The widget: bars in the theme's colours, a button that adds bars (the frame grows), one that sends. */
const widget = (v: number) => `<!doctype html><html><head><title>Umsatz</title><style>
.c{display:flex;flex-direction:column;gap:6px;max-width:520px;padding:2px 0}
.r{display:grid;grid-template-columns:48px 1fr 64px;align-items:center;gap:10px;font-size:13px}
.b{height:14px;border-radius:4px;background:var(--accent);opacity:.85}
.l{color:var(--muted-foreground)} .n{text-align:right;font-variant-numeric:tabular-nums}
.a{display:flex;gap:8px;margin-top:10px}
button{font:inherit;font-size:13px;color:var(--foreground);background:var(--card);border:1px solid var(--border);border-radius:8px;padding:5px 10px;cursor:pointer}
h3{font-size:13px;font-weight:600;margin:0 0 6px}
</style></head><body><div class="c"><h3>Umsatz 2026 je Quartal${v > 1 ? " · neu gerechnet" : ""}</h3><div id="rows"></div>
<div class="a"><button id="more">Monate zeigen</button><button id="send" data-hermes-send="Zeig mir Q4 im Detail">Q4 im Detail</button></div></div>
<script>
var q=[["Q1",42],["Q2",58],["Q3",${v > 1 ? 71 : 64}],["Q4",80]];
function row(l,n,max){return '<div class="r"><span class="l">'+l+'</span><div class="b" style="width:'+Math.round(n/max*100)+'%"></div><span class="n">'+n+' T€</span></div>'}
function draw(list){var m=Math.max.apply(null,list.map(function(x){return x[1]}));rows.innerHTML=list.map(function(x){return row(x[0],x[1],m)}).join("")}
draw(q);
more.onclick=function(){draw(["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"].map(function(m,i){return [m,12+((i*7)%11)+i]}))};
</script></body></html>`;
let version = 1;

const SHELL_STUB = () => {
  const off = () => () => {};
  const never = () => new Promise(() => {});
  (window as unknown as { __opened: string[] }).__opened = [];
  (window as unknown as { jeffShell: unknown }).jeffShell = {
    kind: "electron",
    notify: async () => {},
    onNotifyOpen: off,
    setBadge: async () => {},
    setTheme: async () => {},
    onKey: off,
    onOpen: off,
    browser: { list: async () => ({ active: null, tabs: [] }), open: async (u: string) => ((window as unknown as { __opened: string[] }).__opened.push(u), 1), activate: async () => {}, close: async () => {}, navigate: async (_id: number, u: string) => void (window as unknown as { __opened: string[] }).__opened.push(u), back: async () => {}, forward: async () => {}, reload: async () => {}, setBounds: async () => {}, agent: never, onState: off, onNotice: off },
  };
};
const READ = /^(session\.resume|[\w.]*\.list|commands\.catalog|session\.info)$/;
// A real scale factor 2 (Chromium's switch), not Playwright's emulation: emulated, the sandboxed frame (its own
// process) gets half the viewport of its element, which no real window does (checked in Electron at factor 2).
const browsers = new Map<number, Awaited<ReturnType<typeof chromium.launch>>>();
const browserFor = async (width: number) => {
  if (!browsers.has(width)) browsers.set(width, await chromium.launch({ headless: true, channel: "chrome", args: ["--force-device-scale-factor=2", `--window-size=${width},900`] }));
  return browsers.get(width)!;
};
const report: Record<string, unknown> = { cuts: {}, shots: [] as string[] };

async function open(theme: "light" | "dark", width: number) {
  const ctx = await (await browserFor(width)).newContext({ viewport: null, colorScheme: theme });
  await ctx.addInitScript(SHELL_STUB);
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("jeff.rail", "c");
      localStorage.setItem("jeff.nav", "top");
    } catch {}
  });
  // The session list arrives in the live stream's hello: the demo session is added there, in this page only.
  await ctx.addInitScript((demo) => {
    const ES = window.EventSource;
    class Seeded extends ES {
      set onmessage(f: ((m: MessageEvent) => void) | null) {
        super.onmessage = f
          ? (m: MessageEvent) => {
              try {
                const e = JSON.parse(m.data);
                if (e.t === "session.list") return f(new MessageEvent("message", { data: JSON.stringify({ ...e, sessions: [demo, ...e.sessions] }) }));
              } catch {}
              f(m);
            }
          : null;
      }
      get onmessage() {
        return super.onmessage;
      }
    }
    window.EventSource = Seeded as typeof EventSource;
  }, SESSION);
  const page = await ctx.newPage();
  const posted: { url: string; body: string }[] = [];
  await page.route("**/api/**", async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    if (req.method() !== "GET") return (posted.push({ url: u.pathname, body: req.postData() ?? "" }), r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    if (u.pathname === "/api/sessions") {
      const res = await r.fetch();
      const j = (await res.json()) as { sessions: unknown[] };
      return r.fulfill({ response: res, json: { ...j, sessions: [SESSION, ...j.sessions] } });
    }
    if (u.pathname === "/api/media" && u.searchParams.get("path") === FILE) {
      assert.equal(u.searchParams.get("session"), SID, "the widget asks for its file with its session");
      return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "content-disposition": 'attachment; filename="umsatz.html"' }, body: widget(version) });
    }
    if (u.pathname === "/api/media" && u.searchParams.get("path") === "/Users/demo/projects/muster/angebot.pdf") {
      return r.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4 demo" });
    }
    return r.continue();
  });
  const submits: string[] = [];
  let gw: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/gw/, (ws) => {
    gw = ws;
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const f = JSON.parse(String(m));
      if (f.method === "session.resume" && f.params?.session_id === NATIVE) return ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: { session_id: "rt-" + NATIVE, messages: HISTORY } }));
      if (f.method === "prompt.submit") {
        submits.push(String(f.params?.text ?? "").split("\n\n[Jeff · App]\n")[0]);
        return ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: {} }));
      }
      if (f.method && READ.test(f.method)) return server.send(m);
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: {} }));
    });
    server.onMessage((m) => {
      try {
        if (JSON.parse(String(m)).method === "event") return;
      } catch {}
      ws.send(m);
    });
  });
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push((e.stack ?? e.message).split("\n").slice(0, 2).join(" | ")));
  await page.goto(BASE + "#eingang");
  await page.evaluate(
    ([dark, keys]) =>
      new Promise<void>((res) => {
        const r = indexedDB.open("jeff-app", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          const base = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
          const tx = r.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify(Object.fromEntries((keys as string[]).map((k) => [k, base]))), "settings");
          tx.oncomplete = () => res();
        };
      }),
    [theme === "dark", ["global", ...areas]] as [boolean, string[]],
  );
  for (let i = 0; i < 6; i++) {
    await page.reload();
    if (await page.waitForSelector(".rd-rail, .tb", { timeout: 20_000 }).then(() => true, () => false)) break;
  }
  await page.evaluate((v) => (location.hash = "#" + encodeURIComponent(v)), "session:" + SID);
  await page.waitForSelector(".rd-art", { timeout: 30_000 }).catch(async (e) => {
    await page.screenshot({ path: join(OUT, "debug.png") });
    console.error(errs, await page.evaluate(() => location.hash));
    throw e;
  });
  await page.waitForSelector("iframe.rd-wdg-f", { timeout: 30_000 });
  await page.waitForTimeout(1500);
  const event = (type: string, payload: Record<string, unknown> = {}) => gw!.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: "rt-" + NATIVE, payload } }));
  return { ctx, page, posted, submits, errs, event };
}

async function shot(page: Page, name: string) {
  const f = join(OUT, name + ".png");
  await page.screenshot({ path: f });
  (report.shots as string[]).push(f);
}
const wdgHeight = (page: Page) => page.$eval(".rd-wdg", (el) => Math.round(el.getBoundingClientRect().height));

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 820]) {
    const { ctx, page, errs } = await open(theme, width);
    // never raw: no directive syntax anywhere in the chat
    const txt = await page.$eval(".rd-scr", (el) => (el as HTMLElement).innerText);
    assert.doesNotMatch(txt, /::(artifact|preview|status|browser)\{/);
    assert.doesNotMatch(txt, /demo-token/);
    // the card's title is cut with an ellipsis, not wrapped or overflowing
    const cut = await page.$eval(".rd-art-n", (el) => ({ cut: el.scrollWidth > el.clientWidth, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) }));
    assert.ok(cut.cut && cut.lines === 1, `title on one line, cut: ${JSON.stringify(cut)}`);
    const over = await page.$eval(".rd-scr", (el) => el.scrollWidth - el.clientWidth);
    assert.ok(over <= 1, `no sideways overflow (${over}px)`);
    await page.locator(".rd-art").scrollIntoViewIfNeeded();
    await shot(page, `genui-${theme}-${width}`);
    // every edge of a framed row (1px ring as box-shadow) must be visible: no ancestor with overflow cuts it
    const cuts = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>(".rd-scr .rd-art, .rd-scr .rd-mfile, .rd-scr .rd-rc")) {
        const r = el.getBoundingClientRect();
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
          const b = a.getBoundingClientRect();
          const box = { l: b.left + a.clientLeft, t: b.top + a.clientTop, r: b.left + a.clientLeft + a.clientWidth, b: b.top + a.clientTop + a.clientHeight };
          const m = el.classList.contains("rd-art") ? 2 : 1; // the card's focus ring: 2px on its edge
          const side = [r.left - m < box.l && "links", r.right + m > box.r && "rechts", r.top - 1 < box.t && r.top > box.t - 4 && "oben", r.bottom + 1 > box.b && r.bottom < box.b + 4 && "unten"].filter(Boolean);
          if (side.length) out.push(`${el.className.split(" ").pop()} ← ${a.tagName.toLowerCase()}.${[...a.classList].join(".")} (${cs.overflowX}/${cs.overflowY}): ${side.join(", ")} [el ${Math.round(r.left)}–${Math.round(r.right)}, box ${Math.round(box.l)}–${Math.round(box.r)}]`);
        }
      }
      return out;
    });
    (report.cuts as Record<string, string[]>)[`${theme}-${width}`] = cuts;
    assert.deepEqual(cuts, [], "every edge of framed rows visible");
    for (const sel of [".rd-art", ".rd-mfile:not(.rd-art)", ".rd-rows .rd-rc"]) {
      const el = page.locator(".rd-scr " + sel).first();
      assert.ok(await el.count(), `${sel} shown`);
      await el.scrollIntoViewIfNeeded();
      const b = (await el.boundingBox())!;
      const f = join(OUT, `edge-${{ ".rd-art": "artefakt", ".rd-mfile:not(.rd-art)": "datei", ".rd-rows .rd-rc": "linkzeile" }[sel]}-${theme}-${width}.png`);
      await page.screenshot({ path: f, clip: { x: b.x - 8, y: b.y - 8, width: Math.min(b.width + 16, 700), height: b.height + 16 } });
      (report.shots as string[]).push(f);
    }
    assert.deepEqual(errs, []);
    await ctx.close();
  }
}

// ---------- behaviour in the running app (light, wide) ----------
{
  const { ctx, page, submits, posted, event } = await open("light", 1440);
  const frame = page.frameLocator("iframe.rd-wdg-f");
  await page.waitForTimeout(800);
  assert.deepEqual(submits, [], "nothing sent before a click");
  // the widget grows with its content
  const h0 = await wdgHeight(page);
  await frame.locator("#more").click();
  await page.waitForFunction((h) => document.querySelector(".rd-wdg")!.getBoundingClientRect().height > h + 80, h0, { timeout: 5000 });
  await page.waitForTimeout(500);
  const h1 = await wdgHeight(page);
  report.height = { before: h0, after: h1 };
  await page.locator(".rd-wdg").scrollIntoViewIfNeeded();
  await shot(page, "genui-light-1440-grown");
  assert.deepEqual(submits, [], "the resize button sends nothing");
  // a real click on the send button: exactly its text, once, into this session
  await frame.locator("#send").click();
  await page.waitForTimeout(800);
  assert.deepEqual(submits, ["Zeig mir Q4 im Detail"]);
  report.sent = submits.slice();
  // the next turn rewrites the file: after it ends, the widget shows the new state
  version = 2;
  event("message.start");
  event("message.delta", { text: "Q3 ist neu gerechnet." });
  event("message.complete", { text: "Q3 ist neu gerechnet." });
  await page.waitForFunction(() => {
    const f = document.querySelector("iframe.rd-wdg-f") as HTMLIFrameElement | null;
    return !!f?.getAttribute("srcdoc")?.includes("neu gerechnet");
  }, null, { timeout: 15_000 });
  report.rewritten = true;
  // a click on the card goes the session's browser way (pane, or the hint while the browser is not in front)
  await page.locator(".rd-art-open").click();
  await page.waitForTimeout(600);
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  const hint = await page.locator("text=/Browser/").count();
  report.cardOpens = { opened, hint };
  assert.ok(opened.some((u) => u.startsWith(ART)) || hint > 0, "the card opens through the session's browser path");
  // keyboard focus on the card: a ring, no layout jump
  const box0 = (await page.locator(".rd-art").boundingBox())!;
  await page.locator(".rd-art-open").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await page.$eval(".rd-art", (el) => getComputedStyle(el).outlineStyle);
  const box1 = (await page.locator(".rd-art").boundingBox())!;
  report.focus = { ring, jump: Math.abs(box1.y - box0.y) + Math.abs(box1.height - box0.height) };
  await shot(page, "genui-light-1440-focus");
  report.posted = posted.map((p) => p.url);
  await ctx.close();
}

writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
for (const b of browsers.values()) await b.close();
await vite.close();
