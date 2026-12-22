// The session chat in the real app, headless (never a window on screen): screenshots of Markdown (code block,
// table), the trace (tools folded and open, reasoning) and a streaming answer with an open code block, light and
// dark, 1440 wide, navbar on top; then the scroll test (end on open, holds while Alex scrolls up during
// streaming, follows again at the end, and the position comes back when the session is opened again).
//
// Real: the Jeff server behind JEFF_URL (the mini1 tunnel), its sessions and a long real Hermes session's
// history. Seeded: one extra turn of Jeff's, played into that session in this page only (Hermes events
// injected into the page's own gateway socket); nothing reaches Hermes or the server. Read-only: every non-GET
// request is answered locally and only reading gateway calls (session.resume, *.list) pass through.
//
// Run: JEFF_URL=http://127.0.0.1:4410 OUT=dir node web/test/chat-shots.ts   (SESSION=<id> to pick the session)
import { chromium, type Page, type WebSocketRoute } from "playwright-core";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const JEFF = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const OUT = process.env.OUT ?? "chat-shots";
const PORT = Number(process.env.PORT ?? 5199);
mkdirSync(OUT, { recursive: true });

// This checkout's web app, its /api passed to the Jeff server as if from the dev origin the server's guard knows.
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

type S = { id: string; harness: string; state: string; archived?: boolean; side?: boolean; area: string | null; title: string; activeAt?: number; updatedAt: number };
const { sessions } = (await (await fetch(JEFF + "/api/sessions")).json()) as { sessions: S[] };
const areas = ((await (await fetch(JEFF + "/api/config")).json()) as { areas: { id: string }[] }).areas.map((a) => a.id);
const candidates = sessions
  .filter((s) => s.harness === "hermes" && !s.archived && !s.side && s.area && s.state !== "running")
  .sort((a, b) => (b.activeAt ?? b.updatedAt) - (a.activeAt ?? a.updatedAt));
const wanted = process.env.SESSION ? sessions.filter((s) => s.id === process.env.SESSION) : candidates;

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

const READ = /^(session\.resume|[\w.]*\.list|commands\.catalog|session\.info)$/;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const report: Record<string, unknown> = { session: null, shots: [] as string[], scroll: {} };

async function open(theme: "light" | "dark") {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: theme, deviceScaleFactor: 2 });
  await ctx.addInitScript(SHELL_STUB);
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("jeff.rail", "c");
      localStorage.setItem("jeff.nav", "top");
    } catch {}
  });
  const page = await ctx.newPage();
  await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
  // The gateway socket: reading calls pass, everything else is answered here; runtime ids are noted for the seed.
  const rt = new Map<string, string>();
  let page2gw: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/gw/, (ws) => {
    page2gw = ws;
    const server = ws.connectToServer();
    const asked = new Map<number, string>();
    ws.onMessage((m) => {
      const f = JSON.parse(String(m));
      if (f.method && READ.test(f.method)) {
        if (f.method === "session.resume") asked.set(f.id, String(f.params?.session_id));
        server.send(m);
      } else ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: {} }));
    });
    server.onMessage((m) => {
      try {
        const f = JSON.parse(String(m));
        if (f.id != null && asked.has(f.id) && f.result?.session_id) rt.set(asked.get(f.id)!, String(f.result.session_id));
        // the real session stays quiet while the seed plays (no live events from elsewhere)
        if (f.method === "event") return;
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
  // the tunnel can drop a request: reload until the app is connected (the navigation is up)
  for (let i = 0; i < 6; i++) {
    await page.reload();
    if (await page.waitForSelector(".rd-rail, .tb", { timeout: 20_000 }).then(() => true, () => false)) break;
  }
  const event = (sid: string, type: string, payload: Record<string, unknown> = {}) => {
    const r = rt.get(sid.replace(/^hermes~[^-]+-/, "")) ?? [...rt.values()].at(-1);
    page2gw!.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: r, payload } }));
  };
  return { ctx, page, event, errs, rt };
}

const items = (page: Page) => page.locator(".rd-scr [data-message-id]").count();
const gap = (page: Page) => page.$eval(".rd-scr", (el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
const top = (page: Page) => page.$eval(".rd-scr", (el) => Math.round(el.scrollTop));

async function openSession(page: Page, id: string) {
  await page.evaluate((v) => (location.hash = "#" + encodeURIComponent(v)), "session:" + id);
  await page.waitForSelector(".rd-scr", { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelectorAll(".rd-scr [data-message-id]").length > 0, null, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

// The seeded turn: reasoning, three tools, then an answer with a table and a code block, streamed.
const TABLE = "| Paket | Größe (gzip) | Lizenz |\n|---|---|---|\n| streamdown | 94 KB | Apache-2.0 |\n| @shadcn/react | 6 KB | MIT |\n| shiki (lazy) | 68 KB | MIT |\n";
const CODE = '```tsx\nimport { Streamdown } from "streamdown/core";\n\n// Markdown with our own elements, no Tailwind\nexport function Md({ text }: { text: string }) {\n  const parts = useMemo(() => split(text), [text]);\n  return <Streamdown components={PLAIN}>{parts.md}</Streamdown>;\n}\n```\n';
const ANSWER = `Hier der Vergleich der drei Pakete:\n\n${TABLE}\nUnd so sieht der Einbau aus:\n\n${CODE}\nDamit bleibt **alles in unseren Tokens**.`;

async function seed(event: (sid: string, type: string, p?: Record<string, unknown>) => void, sid: string, page: Page, at?: { thinking?: () => Promise<void>; streaming?: () => Promise<void> }) {
  const e = (t: string, p: Record<string, unknown> = {}) => event(sid, t, p);
  e("message.start");
  for (const t of ["Alex fragt nach dem Bundle. ", "Erst die Größen messen, dann ", "den Einbau zeigen."]) {
    e("reasoning.delta", { text: t });
    await page.waitForTimeout(900);
  }
  await at?.thinking?.();
  const tools = [
    { id: "t1", name: "terminal", args: { command: "pnpm -s build && du -sh web/dist/assets" }, result: { output: "✓ built in 1.19s\n12M\tweb/dist/assets", exit_code: 0 } },
    { id: "t2", name: "read_file", args: { path: "web/src/lib/sd.ts" }, result: { content: "// Markdown for every place Jeff shows it …", lines: 52 } },
    { id: "t3", name: "web_search", args: { query: "streamdown v2 bundle size" }, result: { results: [{ title: "Streamdown", url: "https://streamdown.ai" }] } },
  ];
  for (const t of tools) {
    e("tool.start", { tool_id: t.id, name: t.name, args: t.args });
    await page.waitForTimeout(500);
    e("tool.complete", { tool_id: t.id, name: t.name, args: t.args, result: t.result, duration_s: 1.4 + tools.indexOf(t) });
  }
  // stream the answer; stop once inside the code block for the streaming shot
  const cut = ANSWER.indexOf("  const parts");
  const chunks = ANSWER.slice(0, cut).match(/[\s\S]{1,14}/g)!;
  for (const c of chunks) {
    e("message.delta", { text: c });
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(600);
  await at?.streaming?.();
  for (const c of ANSWER.slice(cut).match(/[\s\S]{1,14}/g)!) {
    e("message.delta", { text: c });
    await page.waitForTimeout(25);
  }
  e("message.complete", { text: ANSWER });
  await page.waitForTimeout(1200);
}

// ---------- pick a long real session ----------
let sid = "";
{
  const { ctx, page } = await open("light");
  for (const s of wanted.slice(0, 12)) {
    await openSession(page, s.id);
    const n = await items(page);
    if (n >= 16 || process.env.SESSION) {
      sid = s.id;
      report.session = { id: s.id, title: s.title, messages: n };
      break;
    }
  }
  await ctx.close();
}
assert.ok(sid, "no long Hermes session found");

// ---------- screenshots, light and dark ----------
for (const theme of (process.env.THEMES ?? "light,dark").split(",") as ("light" | "dark")[]) {
  const { ctx, page, event, errs } = await open(theme);
  await openSession(page, sid);
  const shot = async (name: string, el?: string) => {
    const path = join(OUT, `${theme}-${name}.png`);
    if (el) await page.locator(el).last().screenshot({ path });
    else await page.screenshot({ path });
    (report.shots as string[]).push(path);
  };
  await shot("0-real-session-end");
  await seed(event, sid, page, {
    thinking: () => shot("c1-reasoning-live"),
    streaming: () => shot("d-streaming-open-code"),
  });
  await shot("a-code-and-table");
  // the finished turn: everything folded into one row
  const turn = page.locator(".rd-scr [data-message-id]").last();
  await turn.locator(".rd-tr8.sum > .rd-tr8-h").scrollIntoViewIfNeeded();
  await page.evaluate(() => document.querySelector(".rd-scr .rd-tr8.sum:last-of-type")?.scrollIntoView({ block: "center" }));
  await shot("b1-tools-folded");
  await turn.locator(".rd-tr8.sum > .rd-tr8-h").click();
  await page.waitForTimeout(200);
  await shot("c2-reasoning-folded");
  await turn.locator(".rd-tr8-b .rd-tr8:not(.think) > button.rd-tr8-h").first().click();
  await page.waitForTimeout(200);
  await page.evaluate(() => [...document.querySelectorAll(".rd-scr .rd-tr8.sum")].at(-1)?.scrollIntoView({ block: "start" }));
  await shot("b2-tools-one-open");
  report[`errors-${theme}`] = errs;
  await ctx.close();
}

// ---------- scroll test ----------
if (!process.env.NO_SCROLL) {
  const { ctx, page, event } = await open("light");
  await openSession(page, sid);
  const r: Record<string, unknown> = {};
  r.openGap = await gap(page);
  assert.ok((r.openGap as number) <= 20, `opens at the end (gap ${r.openGap})`);
  const box = await page.locator(".rd-scr").boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  // stream a long answer; scroll up in the middle of it
  const e = (t: string, p: Record<string, unknown> = {}) => event(sid, t, p);
  e("message.start");
  const line = (i: number) => `Zeile ${i}: ${"Text, der weiterläuft. ".repeat(3)}\n\n`;
  for (let i = 0; i < 12; i++) (e("message.delta", { text: line(i) }), await page.waitForTimeout(60));
  r.followGap = await gap(page);
  assert.ok((r.followGap as number) <= 20, `follows while streaming (gap ${r.followGap})`);
  await page.mouse.wheel(0, -700);
  await page.waitForTimeout(400);
  const held = await top(page);
  for (let i = 12; i < 30; i++) (e("message.delta", { text: line(i) }), await page.waitForTimeout(60));
  await page.waitForTimeout(300);
  r.heldTop = [held, await top(page)];
  r.heldGap = await gap(page);
  assert.ok(Math.abs(held - (await top(page))) <= 2, `holds while scrolled up (${held} → ${await top(page)})`);
  assert.ok((r.heldGap as number) > 300, `stays above the end (gap ${r.heldGap})`);
  // back to the end: follows again
  await page.mouse.wheel(0, 100_000);
  await page.waitForTimeout(500);
  for (let i = 30; i < 42; i++) (e("message.delta", { text: line(i) }), await page.waitForTimeout(60));
  await page.waitForTimeout(300);
  r.refollowGap = await gap(page);
  assert.ok((r.refollowGap as number) <= 20, `follows again at the end (gap ${r.refollowGap})`);
  e("message.complete", { text: "" });
  await page.waitForTimeout(400);
  // the position comes back: scroll into the middle, leave, open again
  await page.mouse.wheel(0, -1500);
  await page.waitForTimeout(600);
  const firstIn = () =>
    page.$eval(".rd-scr", (el) => {
      const t = el.getBoundingClientRect().top;
      const m = [...el.querySelectorAll<HTMLElement>("[data-message-id]")].find((x) => x.getBoundingClientRect().bottom > t);
      return m ? { id: m.dataset.messageId, off: Math.round(t - m.getBoundingClientRect().top) } : null;
    });
  const before = await firstIn();
  await page.evaluate(() => (location.hash = "#eingang"));
  await page.waitForTimeout(1200);
  await openSession(page, sid);
  const after = await firstIn();
  r.restore = { before, after };
  // the seeded turn is gone after a reload of the session, so compare the real messages only
  assert.equal(after?.id, before?.id, "opens again at the message Alex left");
  report.scroll = r;
  await ctx.close();
}

writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
await vite.close();
