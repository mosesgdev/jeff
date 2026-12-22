// Gelesen in the real app, headless (never a window on screen): a session's plain answer leaves the Eingang once
// Alex has read it (PRODUCT.md §8). Checks, with the navbar on top:
//   - a long answer: opened at its start, not read (even after 3 s); scrolled to its end, without window focus: not
//     read; with focus, 2 s: read, with the stateAt of the answer on screen;
//   - the card stays while the session is open (Eingang count unchanged), and is gone after leaving;
//   - a short answer: read after 2 s at the end;
//   - "Als ungelesen markieren" (right-click in the Bereich) brings the card back.
// Screenshots of the Eingang before / after / after "ungelesen".
//
// Real: this checkout's web app (vite), GETs passed to the Jeff server behind JEFF_URL (the mini1 tunnel) and the
// real Hermes histories. Read-only: every non-GET request is answered here (read/unread/seen with the record as the
// server would return it), so nothing changes on the server.
//
// Run: JEFF_URL=http://127.0.0.1:4410 OUT=dir node web/test/read-shots.ts
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const JEFF = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const OUT = process.env.OUT ?? "read-shots";
const PORT = Number(process.env.PORT ?? 5199);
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

type S = { id: string; harness: string; state: string; archived?: boolean; side?: boolean; parent?: string | null; branch?: boolean; area: string | null; title: string; answer?: string; ask?: { options: unknown[] } | null; stateAt?: number; readStateAt?: number; seenAt?: number; updatedAt: number };
const listed = (await (await fetch(JEFF + "/api/sessions")).json()) as { sessions: S[] };
const real = listed.sessions;
const areas = ((await (await fetch(JEFF + "/api/config")).json()) as { areas: { id: string }[] }).areas.map((a) => a.id);
const plain = real.filter((s) => s.harness === "hermes" && s.state === "replied" && !s.archived && !s.side && !(s.parent && !s.branch) && !s.ask?.options?.length && (s.answer?.length ?? 0) > 20);
plain.sort((a, b) => (b.answer?.length ?? 0) - (a.answer?.length ?? 0));
// Every plain answer unread for this run (the server may already know some as read).
const records = new Map(real.map((s) => [s.id, { ...s }]));
for (const s of plain) delete records.get(s.id)!.readStateAt;
let long = plain[0];
let short = plain.at(-1)!;

const READ = /^(session\.resume|[\w.]*\.list|commands\.catalog|session\.info)$/;
const SHELL_STUB = () => {
  const off = () => () => {};
  const never = () => new Promise(() => {});
  (window as unknown as { jeffShell: unknown }).jeffShell = {
    kind: "electron",
    notify: async () => {},
    onNotifyOpen: off,
    setBadge: async () => {},
    setTheme: async () => {},
    onKey: off,
    onOpen: off,
    browser: { list: async () => ({ active: null, tabs: [] }), open: async () => 1, activate: async () => {}, close: async () => {}, navigate: async () => {}, back: async () => {}, forward: async () => {}, reload: async () => {}, setBounds: async () => {}, agent: never, onState: off, onNotice: off },
  };
};

const posts: { what: string; id: string; body: unknown; at: number }[] = [];
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 560 }, colorScheme: "light", deviceScaleFactor: 2 });
await ctx.addInitScript(SHELL_STUB);
await ctx.addInitScript(() => {
  try {
    localStorage.setItem("jeff.rail", "c");
    localStorage.setItem("jeff.nav", "top");
  } catch {}
});
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
// Headless Chrome always reports focus: the window losing it is played by document.hasFocus (what the page asks).
await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
const focus = (on: boolean) => page.evaluate((v) => ((document as unknown as { hasFocus: () => boolean }).hasFocus = () => v), on);
await page.route("**/api/**", async (r) => {
  const req = r.request();
  const u = new URL(req.url());
  if (req.method() === "GET" && u.pathname === "/api/sessions") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...listed, sessions: [...records.values()] }) });
  // The live stream would bring the server's own records back over ours: none for this run.
  if (req.method() === "GET" && u.pathname === "/api/live") return r.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
  if (req.method() === "GET") return r.continue();
  const m = /^\/api\/sessions\/([^/]+)\/(read|unread|seen)$/.exec(u.pathname);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const body = req.postDataJSON?.() ?? null;
    posts.push({ what: m[2], id, body, at: Date.now() });
    const rec = records.get(id)!;
    if (m[2] === "read" && body?.stateAt === rec.stateAt) rec.readStateAt = body.stateAt;
    if (m[2] === "unread") delete rec.readStateAt, delete rec.seenAt;
    if (m[2] === "seen") rec.seenAt = Date.now();
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rec) });
  }
  return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
});
await page.routeWebSocket(/\/api\/gw/, (ws) => {
  const server = ws.connectToServer();
  ws.onMessage((m) => {
    const f = JSON.parse(String(m));
    if (f.method && READ.test(f.method)) server.send(m);
    else ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: {} }));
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
  (keys) =>
    new Promise<void>((res) => {
      const r = indexedDB.open("jeff-app", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => {
        const base = { dark: false, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
        const tx = r.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(JSON.stringify(Object.fromEntries(keys.map((k) => [k, base]))), "settings");
        tx.oncomplete = () => res();
      };
    }),
  ["global", ...areas],
);
await page.reload();
await page.waitForSelector(".rd-rail, .tb", { timeout: 30_000 });
await page.waitForTimeout(2500);

// The two answers whose cards really show (others Alex put away on some device): the longest and the shortest.
const shown = new Set(await page.evaluate(() => [...document.querySelectorAll(".rd-card")].map((e) => (e as HTMLElement).dataset.card ?? "")));
const present = plain.filter((s) => [...shown].some((c) => c.startsWith(`ses:${s.id}:`)));
if (present.length < 2) throw new Error("need two answered Hermes session cards in the Eingang");
long = present[0];
short = present.at(-1)!;
const card = (id: string) => page.locator(`.rd-card[data-card^="ses:${id}:"]`).count();
const railN = () => page.evaluate(() => Number(document.querySelector('[aria-label^="Eingang, "]')?.getAttribute("aria-label")?.match(/\d+/)?.[0] ?? -1));
const reads = (id: string) => posts.filter((p) => p.what === "read" && p.id === id);
const report: Record<string, unknown> = { long: { title: long.title, chars: long.answer?.length, stateAt: long.stateAt }, short: { title: short.title, chars: short.answer?.length, stateAt: short.stateAt } };
const check = (name: string, ok: boolean, detail?: unknown) => ((report[name] = { ok, detail }), console.log(ok ? "✔" : "✖", name, detail ?? ""));

async function openSession(p: Page, id: string) {
  await p.evaluate((v) => (location.hash = "#" + encodeURIComponent(v)), "session:" + id);
  await p.waitForSelector(".rd-scr", { timeout: 60_000 });
  await p.waitForFunction(() => document.querySelectorAll(".rd-scr [data-message-id]").length > 0, null, { timeout: 60_000 });
  await p.waitForTimeout(800);
}
const toEingang = async () => (await page.evaluate(() => (location.hash = "#eingang")), await page.waitForTimeout(1200));

report.cardsBefore = await page.evaluate(() => [...document.querySelectorAll(".rd-card")].map((e) => (e as HTMLElement).dataset.card));
await page.screenshot({ path: join(OUT, "1-eingang-vorher.png") });
check("both cards in the Eingang before", (await card(long.id)) === 1 && (await card(short.id)) === 1);
const n0 = await railN();

// Long answer: start of the answer in view, not its end.
await openSession(page, long.id);
const box = await page.locator(".rd-scr").boundingBox();
await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
const atAnswerStart = async () => {
  for (let i = 0; i < 40; i++) {
    const done = await page.evaluate(() => {
      const scr = document.querySelector(".rd-scr")!;
      const last = [...scr.querySelectorAll("[data-message-id]")].at(-1)!;
      const r = last.getBoundingClientRect(), v = scr.getBoundingClientRect();
      return r.top >= v.top - 4;
    });
    if (done) break;
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(60);
  }
};
await atAnswerStart();
const endBelow = await page.evaluate(() => {
  const scr = document.querySelector(".rd-scr")!;
  const last = [...scr.querySelectorAll("[data-message-id]")].at(-1)!;
  return last.getBoundingClientRect().bottom > scr.getBoundingClientRect().bottom + 2;
});
check("the long answer does not fit: its end is below the view", endBelow);
await page.waitForTimeout(3000);
check("long answer, start in view for 3 s: not read", reads(long.id).length === 0);
await page.screenshot({ path: join(OUT, "2-lang-anfang.png") });

// To its end without window focus: not read.
await focus(false);
await page.evaluate(() => window.dispatchEvent(new Event("blur")));
const hasFocus = await page.evaluate(() => document.hasFocus());
for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 400);
await page.waitForTimeout(3000);
check("end in view, window without focus, 3 s: not read", reads(long.id).length === 0, { hasFocus });
// Focus back: 2 s later read, with the stateAt of the answer shown.
await focus(true);
const t0 = Date.now();
await page.waitForTimeout(1500);
check("focus back, under 2 s: not read yet", reads(long.id).length === 0);
await page.waitForTimeout(1500);
const r1 = reads(long.id);
check("end in view with focus for 2 s: read once, with this answer's stateAt", r1.length === 1 && (r1[0].body as { stateAt: number }).stateAt === long.stateAt, { after: r1[0] && r1[0].at - t0 });
check("while open: the rail count is unchanged (the card waits until Alex leaves)", (await railN()) === n0, { n0, now: await railN() });

await toEingang();
check("after leaving: the long answer's card is gone", (await card(long.id)) === 0);
check("the rail count went down by one", (await railN()) === n0 - 1);

// Short answer: open at its end, 2 s.
await openSession(page, short.id);
await page.waitForTimeout(2600);
check("short answer: read after 2 s", reads(short.id).length === 1);
await toEingang();
check("short answer's card gone after leaving", (await card(short.id)) === 0);
await page.screenshot({ path: join(OUT, "3-eingang-nachher.png") });

// "Als ungelesen markieren" from the Bereich's session row (one of the two that has a Bereich).
const back = [long, short].find((s) => s.area) ?? long;
await page.evaluate((a) => (location.hash = "#bereich:" + a), back.area ?? "jeff");
await page.waitForTimeout(2000);
const row = page.locator(`text=${back.title}`).first();
await row.click({ button: "right" });
await page.waitForTimeout(400);
await page.screenshot({ path: join(OUT, "4-menue.png") });
await page.locator("text=Als ungelesen markieren").first().click();
await page.waitForTimeout(600);
check("unread posted", posts.some((p) => p.what === "unread" && p.id === back.id));
await toEingang();
check("after 'Als ungelesen markieren': the card is back", (await card(back.id)) === 1);
await page.screenshot({ path: join(OUT, "5-eingang-ungelesen.png") });

report.errors = errs;
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
await browser.close();
await vite.close();
const failed = Object.values(report).filter((x) => (x as { ok?: boolean })?.ok === false).length;
console.log(failed ? `${failed} failed` : "all ok", errs.length ? `page errors: ${errs.length}` : "");
process.exit(failed ? 1 : 0);
