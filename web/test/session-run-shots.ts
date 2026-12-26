// A RUNNING session in the real app, headless (never a window on screen): Jeff's head, two finished tools (one
// group row), one running tool with a long argument, the status pill and the composer with its stop button.
// Light and dark; 1600 and 1100 wide, the session beside the narrow list and beside the browser pane. Measures with getBoundingClientRect: the left edges (avatar, icon tiles, status pill,
// composer), the right edges (turn, tool chevrons, composer), the inset left = right to the session column, the
// composer's controls, the vertical rhythm. Writes PNGs and report.json to OUT.
//
// Real: this checkout's web app (vite), its /api passed to the Jeff server behind JEFF_URL (the mini1 tunnel) and a
// real Hermes session's history. Seeded: one running turn, played into that session in this page only (Hermes events
// injected into the page's own gateway socket). Read-only: every non-GET request is answered locally.
//
// Run: JEFF_URL=http://127.0.0.1:4410 OUT=dir node web/test/session-run-shots.ts   (SESSION=<id>, THEMES, WIDTHS)
import { chromium, type Page, type WebSocketRoute } from "playwright-core";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const JEFF = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const OUT = process.env.OUT ?? "session-run-shots";
const PORT = Number(process.env.PORT ?? 5198);
const WIDTHS = (process.env.WIDTHS ?? "1600,1100").split(",").map(Number);
const THEMES = (process.env.THEMES ?? "light,dark").split(",") as ("light" | "dark")[];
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

type S = { id: string; harness: string; state: string; archived?: boolean; side?: boolean; area: string | null; title: string; activeAt?: number; updatedAt: number };
const { sessions } = (await (await fetch(JEFF + "/api/sessions")).json()) as { sessions: S[] };
const areas = ((await (await fetch(JEFF + "/api/config")).json()) as { areas: { id: string }[] }).areas.map((a) => a.id);
const sid =
  process.env.SESSION ??
  sessions
    .filter((s) => s.harness === "hermes" && !s.archived && !s.side && s.area && s.state !== "running")
    .sort((a, b) => (b.activeAt ?? b.updatedAt) - (a.activeAt ?? a.updatedAt))[0]!.id;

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
const report: Record<string, unknown> = { session: sid, cases: {} as Record<string, unknown> };

async function open(theme: "light" | "dark", width: number) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, deviceScaleFactor: 2 });
  await ctx.addInitScript(SHELL_STUB);
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("jeff.rail", "c");
      localStorage.setItem("jeff.nav", "top");
    } catch {}
  });
  const page = await ctx.newPage();
  await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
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
  for (let i = 0; i < 6; i++) {
    await page.reload();
    if (await page.waitForSelector(".rd-rail, .tb", { timeout: 20_000 }).then(() => true, () => false)) break;
  }
  const event = (type: string, payload: Record<string, unknown> = {}) => {
    const r = rt.get(sid.replace(/^hermes~[^-]+-/, "")) ?? [...rt.values()].at(-1);
    page2gw!.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: r, payload } }));
  };
  return { ctx, page, event, errs };
}

async function openSession(page: Page) {
  await page.evaluate((v) => (location.hash = "#" + encodeURIComponent(v)), "session:" + sid);
  await page.waitForSelector(".rd-scr", { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelectorAll(".rd-scr [data-message-id]").length > 0, null, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

// The running turn: two finished tools (one "2 Tools" row), then a running vision tool with a long question.
async function seed(event: (type: string, p?: Record<string, unknown>) => void, page: Page) {
  // Alex's message through the real composer (the gateway call is answered locally), so Jeff's turn gets its head
  await page.locator(".rd-scomp textarea").fill("Spacing sieht nicht proportional sauber aus, rechts ist ungenutzter Platz?");
  await page.locator(".rd-scomp textarea").press("Enter");
  await page.waitForTimeout(400);
  event("message.start");
  const done = [
    { id: "r1", name: "terminal", args: { command: "ls ~/Desktop/Screenshots | tail -3" }, result: { output: "Bildschirmfoto 2026-12-20 um 10.12.04.png", exit_code: 0 }, d: 4.2 },
    { id: "r2", name: "read_file", args: { path: "web/src/ui/views/Session.tsx" }, result: { content: "…", lines: 1001 }, d: 5.6 },
  ];
  for (const t of done) {
    event("tool.start", { tool_id: t.id, name: t.name, args: t.args });
    await page.waitForTimeout(150);
    event("tool.complete", { tool_id: t.id, name: t.name, args: t.args, result: t.result, duration_s: t.d });
  }
  event("tool.start", {
    tool_id: "r3",
    name: "vision_analyze",
    args: { question: "In the bottom right corner of the screenshot, what is the label on the highlighted button and which colour does its focus ring have?", image_url: "/Users/alex/Desktop/Screenshots/Bildschirmfoto 2026-12-20 um 10.12.04.png" },
  });
  await page.waitForTimeout(2500);
}

const measure = (page: Page) =>
  page.evaluate(() => {
    const R = (e: Element | null | undefined) => {
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { l: +r.left.toFixed(1), r: +r.right.toFixed(1), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
    };
    const col = document.querySelector(".rd-ses-c");
    const turn = [...document.querySelectorAll(".rd-scr [data-message-id]")].at(-1)!;
    const rows = [...turn.querySelectorAll(":scope .rd-tr8")];
    const pill = document.querySelector(".rd-scomp .rd-pill");
    const ctxs = rows.map((r) => {
      const c = r.querySelector(".rd-tr8-c") as HTMLElement | null;
      return c ? { text: c.textContent, cut: c.scrollWidth > c.clientWidth + 0.5, w: Math.round(c.clientWidth), full: c.scrollWidth } : null;
    });
    const cs = (e: Element | null) => (e ? getComputedStyle(e) : null);
    return {
      sheet: R(document.querySelector(".rd-split-r") ?? document.querySelector(".rd-ses-row")),
      column: R(col),
      scroller: R(document.querySelector(".rd-scr")),
      chat: R(document.querySelector(".rd-chat")),
      turn: R(turn),
      avatar: R(turn.querySelector(".rd-jwho > :first-child")),
      head: R(turn.querySelector(".rd-jwho")),
      tiles: rows.map((r) => R(r.querySelector(".rd-tr8-i"))),
      rowsH: rows.map((r) => R(r.querySelector(".rd-tr8-h"))),
      status: rows.map((r) => R(r.querySelector(".rd-tr8-ok, .rd-tr8-s, .rd-tr8-bad"))),
      slots: rows.map((r) => R(r.querySelector(".rd-tr8-st"))),
      durs: rows.map((r) => R(r.querySelector(".rd-tr8-d"))),
      chevs: rows.map((r) => R(r.querySelector(".rd-tr8-chev"))),
      ctxs,
      working: R(document.querySelector(".rd-spill-b")),
      workingFirst: R(document.querySelector(".rd-spill-b > :first-child")),
      workingFonts: [...document.querySelectorAll(".rd-spill-b > *")].map((e) => cs(e)!.fontFamily.split(",")[0] + " " + cs(e)!.fontSize),
      durFont: rows.map((r) => { const d = r.querySelector(".rd-tr8-d"); return d ? cs(d)!.fontFamily.split(",")[0] + " " + cs(d)!.fontVariantNumeric : null; }),
      composer: R(document.querySelector(".rd-scomp")),
      // beside the browser: the divider line (the grip's ::after) and where the page starts
      divider: (() => {
        const g = document.querySelector(".rd-pane-grip");
        if (!g) return null;
        const a = getComputedStyle(g, "::after");
        const l = g.getBoundingClientRect().left + parseFloat(a.left);
        return { l: +l.toFixed(1), w: parseFloat(a.width), color: a.backgroundColor };
      })(),
      page: R(document.querySelector(".rd-pane-web")),
      pill: R(pill),
      pillRadius: cs(pill)?.borderRadius,
      pillPad: cs(pill)?.padding,
      field: R(pill?.querySelector("textarea")),
      ctrls: [...(pill?.querySelectorAll(".rd-cbar :is(button, .rd-plusw > button)") ?? [])].map((b) => ({ label: b.getAttribute("aria-label"), ...R(b)! })),
    };
  });

for (const theme of THEMES)
  for (const width of WIDTHS) {
    const { ctx, page, event, errs } = await open(theme, width);
    await openSession(page);
    await seed(event, page);
    for (const mode of ["list", "pane"] as const) {
      if (mode === "pane") {
        // the browser beside the session (the list folds away): the narrow chat column of Alex's screenshot
        await page.locator('button[aria-label="Browser neben der Session"]').click({ timeout: 5000 });
        await page.waitForTimeout(900);
      }
      await page.evaluate(() => {
        const s = document.querySelector(".rd-scr");
        if (s) s.scrollTop = s.scrollHeight;
      });
      await page.waitForTimeout(400);
      const name = `${theme}-${width}-${mode}`;
      await page.screenshot({ path: join(OUT, name + ".png") });
      await page.locator(".rd-ses-c").screenshot({ path: join(OUT, name + "-panel.png") });
      // the stop button with keyboard focus (Tab from the mic): the ring stays inside the composer's padding
      await page.locator(".rd-scomp .rd-mic").focus();
      await page.keyboard.press("Tab");
      await page.waitForTimeout(200);
      await page.locator(".rd-scomp").screenshot({ path: join(OUT, name + "-stop-focus.png") });
      const ring = await page.evaluate(() => {
        const b = document.activeElement as HTMLElement;
        const p = b.closest(".rd-pill")!.getBoundingClientRect();
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return { label: b.getAttribute("aria-label"), outline: cs.outlineStyle, shadow: cs.boxShadow, ringToRight: +(p.right - r.right - 3).toFixed(1), ringToBottom: +(p.bottom - r.bottom - 3).toFixed(1), ringSize: r.width + 6 };
      });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      (report.cases as Record<string, unknown>)[name] = { ring, ...(await measure(page)), list: await page.evaluate(() => !!document.querySelector(".rd-split.open .rd-split-l")?.getClientRects().length) };
    }
    if (errs.length) report[`errors-${theme}-${width}`] = errs;
    await ctx.close();
  }

writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
await browser.close();
await vite.close();
console.log("ok", OUT);
