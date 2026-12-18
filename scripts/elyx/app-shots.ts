// Headless screenshots of the real Jeff app, to compare with the Elyx screens (design/README.md).
// Never opens a window on screen. Needs the Jeff server on JEFF_WEB (default http://127.0.0.1:4410/, the tunnel to mini1).
//
// The repo is public: every API answer goes through anon.ts (names, titles and texts become placeholders, pictures
// grey, custom logos the swatch). Nothing the page writes reaches the server. The first run records what the
// page read into a snapshot (and the clock); later runs replay it, so the app shots and the Elyx screens show
// the same rows, times and states. Keep the snapshot out of the repo (it still holds ids and links).
//
// Run: node scripts/elyx/app-shots.ts <out dir> <snapshot.json>   (writes app-<screen>-<light|dark>[-railfolded].png)
//      SHOT_SESSION=<id> SHOT_MEETING=<id> pick the open session and meeting on the first run.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { anon, anonConfig } from "./anon.ts";

const WEB = process.env.JEFF_WEB ?? "http://127.0.0.1:4410/";
const out = process.argv[2] ?? "docs/screenshots/elyx";
const snapFile = process.argv[3] ?? `${out}/../snapshot.json`;
const W = 1512;
const H = 900;

type Snap = { time: number; session: string; meeting: string; api: Record<string, unknown>; rpc: Record<string, unknown> };
const replay = existsSync(snapFile);
const snap: Snap = replay ? JSON.parse(readFileSync(snapFile, "utf8")) : { time: Date.now(), session: process.env.SHOT_SESSION ?? "", meeting: process.env.SHOT_MEETING ?? "", api: {}, rpc: {} };

// 1x1 mid-grey PNG for every picture that is not the app's own (avatars, attachments, logos).
const GREY = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGO4AwAAfAB7Vb/8fwAAAABJRU5ErkJggg==", "base64");

async function neutral(ctx: BrowserContext) {
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const key = u.pathname + u.search;
    if (u.pathname.startsWith("/api/") && req.method() !== "GET") return route.fulfill({ json: {} });
    if (req.resourceType() === "image" && !u.pathname.startsWith("/assets/") && u.pathname !== "/brand/jeff.png") return route.fulfill({ body: GREY, contentType: "image/png" });
    if (!u.pathname.startsWith("/api/") || req.resourceType() === "eventsource") return route.continue();
    if (replay) return key in snap.api ? route.fulfill({ json: snap.api[key] }) : route.fulfill({ status: 404, json: {} });
    const res = await route.fetch().catch(() => null);
    if (!res) return;
    if (!(res.headers()["content-type"] ?? "").includes("json")) return route.fulfill({ status: 404, json: {} });
    const j = await res.json();
    const a = u.pathname === "/api/config" ? anonConfig(j) : anon(j);
    snap.api[key] = a;
    return route.fulfill({ response: res, json: a });
  });
  // The live stream stays closed (it carries real titles), but the page sees it open: "Jeff verbunden".
  await ctx.addInitScript(() => {
    const Real = window.EventSource;
    class Quiet extends EventTarget {
      onopen: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      readyState = 1;
      url: string;
      constructor(url: string) {
        super();
        this.url = url;
        setTimeout(() => this.onopen?.(new Event("open")), 0);
      }
      close() {}
    }
    window.EventSource = function (url: string, init?: EventSourceInit) {
      return String(url).includes("/api/live") ? new Quiet(String(url)) : new Real(url, init);
    } as unknown as typeof EventSource;
  });
  // Hermes' gateway (JSON-RPC): answers recorded per method (+ session), replayed with the page's own ids.
  await ctx.routeWebSocket(/\/api\/gw/, (ws) => {
    const asked = new Map<unknown, string>();
    const rk = (f: { method?: string; params?: { session_id?: string; id?: string } }) => `${f.method}|${f.params?.session_id ?? f.params?.id ?? ""}`;
    if (replay) {
      ws.onMessage((m) => {
        const f = JSON.parse(String(m));
        if (f.id == null) return;
        const r = snap.rpc[rk(f)];
        ws.send(JSON.stringify(r ? { jsonrpc: "2.0", id: f.id, result: r } : { jsonrpc: "2.0", id: f.id, error: { code: -1, message: "not recorded" } }));
      });
      return;
    }
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      try {
        const f = JSON.parse(String(m));
        if (f.id != null) asked.set(f.id, rk(f));
      } catch {}
      server.send(m);
    });
    server.onMessage((m) => {
      try {
        const f = anon(JSON.parse(String(m))) as { id?: unknown; result?: unknown };
        if (f.id != null && asked.has(f.id) && f.result !== undefined) snap.rpc[asked.get(f.id)!] = f.result;
        ws.send(JSON.stringify(f));
      } catch {}
    });
  });
}

async function setDark(page: Page, dark: boolean) {
  await page.evaluate(async (dark) => {
    const base = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
    const looks: Record<string, unknown> = {};
    for (const k of ["global", "immo", "archisell", "impact", "jeff", "personal"]) looks[k] = base;
    await new Promise<void>((res, rej) => {
      const r = indexedDB.open("jeff-app", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const tx = r.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(JSON.stringify(looks), "settings");
        tx.oncomplete = () => res();
      };
    });
  }, dark);
}

async function pickIds(page: Page) {
  if (snap.session && snap.meeting) return;
  const ids = await page.evaluate(async () => {
    const s = await (await fetch("/api/sessions")).json();
    const list = (s.sessions ?? s) as { id: string; area?: string; parent?: string; harness?: string }[];
    const sess = list.find((x) => x.area === "immo" && !x.parent && x.harness === "hermes") ?? list[0];
    const m = await (await fetch("/api/meetings?area=immo")).json();
    const ml = (m.meetings ?? m) as { id: string; upcoming?: boolean }[];
    return { session: sess?.id ?? "", meeting: (ml.find((x) => !x.upcoming) ?? ml[0])?.id ?? "" };
  });
  snap.session ||= ids.session;
  snap.meeting ||= ids.meeting;
}

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
try {
  for (const [mode, rail] of [["light", "open"], ["dark", "open"], ["light", "folded"], ["dark", "folded"]] as const) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: mode, reducedMotion: "reduce" });
    await ctx.clock.setFixedTime(snap.time);
    await neutral(ctx);
    // the rail as the app keeps it on this device (Rail.tsx RAIL_KEY): open, or folded to 64px
    await ctx.addInitScript((c) => localStorage.setItem("jeff.rail", c), rail === "folded" ? "c" : "o");
    const page = await ctx.newPage();
    await page.goto(WEB + "#jeff");
    await setDark(page, mode === "dark");
    await pickIds(page);
    const screens: [string, string][] = [
      ["home", "jeff"],
      ["bereich", "bereich:immo"],
      ["session", `bereich:immo|${snap.session}`],
      ["meeting", `bereich:immo|meeting:${snap.meeting}`],
    ];
    for (const [name, hash] of screens) {
      await page.goto(WEB + "#" + hash);
      await page.reload();
      await page.waitForTimeout(2500);
      await page.mouse.move(W - 2, H - 2);
      const file = `${out}/app-${name}-${mode}${rail === "folded" ? "-railfolded" : ""}.png`;
      await page.screenshot({ path: file });
      console.log(file);
    }
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  if (!replay) writeFileSync(snapFile, JSON.stringify(snap));
}
