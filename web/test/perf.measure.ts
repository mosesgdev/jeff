// Performance numbers of the web app against Alex's real data (docs/perf.md). Headless Chrome, never a window
// on screen. Read-only toward the server: the Hermes stream is simulated inside the page (injected gateway
// events on a proxied /api/gw socket), and the "turn started/ended" POST it would cause is answered locally.
//
//   node web/test/perf.measure.ts [--runs 5] [--only cold,open,stream,scroll,idle] [--json out.json]
//
// JEFF_WEB: the app (default http://127.0.0.1:4410/, mini1 through the tunnel). PERF_LONG / PERF_SHORT /
// PERF_T3: session ids to open (default: picked from /api/sessions).
import { chromium, type Browser, type Page } from "playwright-core";
import { writeFileSync } from "node:fs";

const WEB = process.env.JEFF_WEB ?? "http://127.0.0.1:4410/";
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const RUNS = Number(arg("--runs") ?? 5);
const ONLY = new Set((arg("--only") ?? "cold,open,stream,scroll,idle").split(","));
const OUT = arg("--json");

const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN;
};
const r1 = (x: number) => Math.round(x * 10) / 10;

// Before the app: long tasks, event timing (input → next paint), and a React commit counter on the devtools hook.
// With window.__countFibers = true every commit also counts the components that rendered in it (fibers this
// commit visited, told apart from the previous commit's tree, with the PerformedWork flag).
const INIT = () => {
  const w = window as any;
  w.__lt = [] as { s: number; d: number }[];
  w.__ev = [] as { n: string; d: number; s: number }[];
  w.__commits = 0;
  w.__rendered = 0;
  w.__countFibers = false;
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__lt.push({ s: e.startTime, d: e.duration }))).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e: any) => w.__ev.push({ n: e.name, d: e.duration, s: e.startTime }))).observe({ type: "event", durationThreshold: 16, buffered: true } as any);
  } catch {}
  const seen = new WeakMap<object, number>();
  let seenIdx = 0;
  const COMP = new Set([0, 1, 11, 14, 15]);
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject() {
      return 1;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: any) {
      w.__commits++;
      if (!w.__countFibers) return;
      // A fiber this commit did not visit is the same object as in the previous commit's tree; a visited one
      // was swapped for its alternate.
      const idx = ++seenIdx;
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        const visited = seen.get(f) !== idx - 1;
        seen.set(f, idx);
        if (idx > 1 && visited && COMP.has(f.tag) && f.flags & 1) w.__rendered++;
        for (let c = f.child; c; c = c.sibling) stack.push(c);
      }
    },
  };
};

async function open(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  return { ctx, page };
}

/** Ready: the rail and the Jeff home with its session list are on screen and the main thread had 500 ms
 *  without a long task (the app answers input). */
async function cold(browser: Browser) {
  const { ctx, page } = await open(browser);
  const t0 = Date.now();
  await page.goto(WEB, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".rd-rail", { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll("[class*=rd-] button, [class*=rd-] a").length > 20, null, { timeout: 30_000 });
  const shown = await page.evaluate(() => performance.now());
  await page.waitForFunction(
    () => {
      const w = window as any;
      const last = w.__lt.length ? w.__lt[w.__lt.length - 1] : { s: 0, d: 0 };
      return performance.now() - (last.s + last.d) > 500;
    },
    null,
    { timeout: 30_000, polling: 50 },
  );
  const m = await page.evaluate(() => {
    const w = window as any;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? NaN;
    const last = w.__lt.length ? w.__lt[w.__lt.length - 1] : { s: 0, d: 0 };
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return {
      fcp,
      dcl: nav.domContentLoadedEventEnd,
      ready: last.s + last.d,
      longTasks: w.__lt.length,
      longTaskMs: w.__lt.reduce((a: number, x: any) => a + x.d, 0),
      bytes: res.reduce((a, r) => a + (r.transferSize || 0), 0) + (nav.transferSize || 0),
      commits: w.__commits,
    };
  });
  await ctx.close();
  return { ...m, shown, wall: Date.now() - t0 };
}

async function boot(browser: Browser) {
  const r = await open(browser);
  await r.page.goto(WEB, { waitUntil: "domcontentloaded" });
  await r.page.waitForSelector(".rd-rail", { timeout: 30_000 });
  await r.page.waitForTimeout(3000);
  return r;
}

/** Opens a session by its hash and waits until its messages stand still (two frames without a DOM change). */
async function openSession(page: Page, id: string) {
  await page.evaluate(() => (location.hash = "jeff"));
  await page.waitForTimeout(800);
  return page.evaluate(async ({ id, min }) => {
    const w = window as any;
    const c0 = w.__commits;
    const lt0 = w.__lt.length;
    const t0 = performance.now();
    location.hash = "session:" + id;
    const count = () => document.querySelectorAll(".rd-scr .rd-col, .rd-scr .rd-note, .rd-scr .rd-cmdnote").length;
    let firstAt = 0;
    let n = 0;
    let stable = 0;
    let lastChange = t0;
    await new Promise<void>((done) => {
      const tick = () => {
        const k = count();
        if (k >= min && !firstAt) firstAt = performance.now();
        if (k !== n) ((n = k), (stable = 0), (lastChange = performance.now()));
        else if (k) stable++;
        if ((stable > 30 && k >= min) || performance.now() - t0 > 20_000) return done();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const lts = w.__lt.slice(lt0);
    return { first: firstAt - t0, settled: lastChange - t0, rows: n, dom: document.getElementsByTagName("*").length, commits: w.__commits - c0, longTaskMs: lts.reduce((a: number, x: any) => a + x.d, 0), maxTask: Math.max(0, ...lts.map((x: any) => x.d)) };
  }, { id, min: Number(process.env.PERF_MINROWS ?? 3) });
}

/** A simulated answer in a Hermes session: `deltas` text pieces at `rate` per second, while Alex types in the composer. */
async function stream(browser: Browser, id: string, native: string, deltas = 300, rate = 60) {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  let rt: string | null = null;
  let toPage: ((s: string) => void) | null = null;
  await page.routeWebSocket(/\/api\/gw/, (ws) => {
    const server = ws.connectToServer();
    toPage = (s) => ws.send(s);
    const asked = new Map<number, string>();
    ws.onMessage((m) => {
      try {
        const f = JSON.parse(String(m));
        if (f.method === "session.resume") asked.set(f.id, f.params?.session_id);
      } catch {}
      server.send(m);
    });
    server.onMessage((m) => {
      try {
        const f = JSON.parse(String(m));
        if (f.id != null && asked.get(f.id) === native) rt = f.result?.session_id ?? native;
      } catch {}
      ws.send(m);
    });
  });
  await page.route(/\/api\/sessions\/turn$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto(WEB, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".rd-rail", { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await page.evaluate((id) => (location.hash = "session:" + id), id);
  await page.waitForSelector(".rd-scr .rd-col", { timeout: 30_000 });
  await page.waitForTimeout(1500);
  if (!rt || !toPage) throw new Error("session.resume not seen");
  const send = (type: string, payload: any) => toPage!(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: rt, payload } }));
  const box = page.locator("textarea").last();
  await box.click();
  await page.evaluate(() => {
    const w = window as any;
    w.__countFibers = true;
    w.__commits = 0;
    w.__rendered = 0;
    w.__ev.length = 0;
    w.__lt.length = 0;
    w.__frames = [] as number[];
    let last = performance.now();
    const f = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  const task = async () => ((await cdp.send("Performance.getMetrics")) as any).metrics.find((x: any) => x.name === "TaskDuration").value as number;
  const task0 = await task();
  if (process.env.PERF_PROFILE) await cdp.send("Profiler.enable"), await cdp.send("Profiler.start");
  send("message.start", {});
  const words = "Ich habe die Messung wiederholt und die Zahlen stehen jetzt in der Tabelle, einschließlich **fetter** Stellen, `Code` und einer Liste:\n\n- erster Punkt\n- zweiter Punkt\n\n".split(/(?<=\s)/);
  const typing = (async () => {
    for (let i = 0; i < 40; i++) await page.keyboard.type("abcdefghij"[i % 10], { delay: 0 }), await page.waitForTimeout(110);
  })();
  for (let i = 0; i < deltas; i++) {
    send("message.delta", { text: words[i % words.length] });
    await new Promise((r) => setTimeout(r, 1000 / rate));
  }
  await typing;
  send("message.complete", { text: "" });
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const w = window as any;
    w.__stop = true;
    const keys = w.__ev.filter((e: any) => e.n === "keydown" || e.n === "keypress" || e.n === "input");
    return { commits: w.__commits, rendered: w.__rendered, frames: w.__frames.slice(5) as number[], keys: keys.map((e: any) => e.d), longTaskMs: w.__lt.reduce((a: number, x: any) => a + x.d, 0) };
  });
  const busyMs = (await task()) - task0;
  if (process.env.PERF_PROFILE) {
    const { profile } = (await cdp.send("Profiler.stop")) as any;
    // Self time per function (top 15), from the sampled profile.
    const self = new Map<string, number>();
    const dt = (profile.endTime - profile.startTime) / 1000 / Math.max(1, profile.samples.length);
    const byId = new Map(profile.nodes.map((n: any) => [n.id, n]));
    for (const id of profile.samples) {
      const n: any = byId.get(id);
      const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
      self.set(k, (self.get(k) ?? 0) + dt);
    }
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${v.toFixed(0).padStart(6)} ms ${k}`).join("\n"));
  }
  // Typed keys in the event timing list only above 16 ms: the rest were faster than a frame.
  await box.fill("");
  await ctx.close();
  const slowFrames = m.frames.filter((d) => d > 25).length;
  return { deltas, commits: m.commits, rendered: m.rendered, commitsPerDelta: m.commits / Math.max(1, deltas), renderedPerDelta: m.rendered / Math.max(1, deltas), framesP95: pct(m.frames, 0.95), slowFrames, frames: m.frames.length, keysOver16: m.keys.length, keyP95: m.keys.length ? pct(m.keys, 0.95) : 0, keyMax: Math.max(0, ...m.keys), longTaskMs: m.longTaskMs, mainThreadMs: Math.round(busyMs * 1000) };
}

/** Scrolls a long session from the newest message to the top with the wheel; frame intervals while it moves. */
async function scroll(page: Page, id: string) {
  await openSession(page, id);
  await page.waitForTimeout(1000);
  const sc = page.locator(".rd-scr").first();
  const bb = await sc.boundingBox();
  if (!bb) throw new Error("no scroller");
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.evaluate(() => {
    const w = window as any;
    w.__stop = false;
    w.__frames = [];
    w.__lt.length = 0;
    let last = performance.now();
    const f = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  for (let i = 0; i < 120; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(16);
  }
  const m = await page.evaluate(() => {
    const w = window as any;
    w.__stop = true;
    return { frames: (w.__frames as number[]).slice(2), longTaskMs: w.__lt.reduce((a: number, x: any) => a + x.d, 0), height: document.querySelector(".rd-scr")?.scrollHeight ?? 0 };
  });
  return { framesP95: pct(m.frames, 0.95), slow: m.frames.filter((d) => d > 25).length, frames: m.frames.length, longTaskMs: m.longTaskMs, height: m.height };
}

/** 20 s doing nothing on a view: main-thread work, frames painted, React commits, heap. */
async function idle(browser: Browser, hash: string) {
  const { ctx, page } = await boot(browser);
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(6000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  const get = async () => Object.fromEntries(((await cdp.send("Performance.getMetrics")) as any).metrics.map((m: any) => [m.name, m.value]));
  const c0 = await page.evaluate(() => (window as any).__commits);
  await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline.frame"] });
  const a = await get();
  await page.waitForTimeout(20_000);
  const b = await get();
  const trace = JSON.parse(String(await browser.stopTracing()));
  const c1 = await page.evaluate(() => (window as any).__commits);
  const ev = (trace.traceEvents ?? []) as any[];
  const n = (name: string) => ev.filter((e) => e.name === name).length;
  await ctx.close();
  return {
    view: hash,
    cpuPct: r1(((b.TaskDuration - a.TaskDuration) / 20) * 100),
    scriptMs: r1((b.ScriptDuration - a.ScriptDuration) * 1000),
    layouts: b.LayoutCount - a.LayoutCount,
    styles: b.RecalcStyleCount - a.RecalcStyleCount,
    paints: n("Paint"),
    frames: n("DrawFrame") || n("BeginMainThreadFrame"),
    commits: c1 - c0,
    heapMB: r1(b.JSHeapUsedSize / 1e6),
    nodes: b.Nodes,
  };
}

async function pick() {
  const r = await fetch(new URL("/api/sessions", WEB), { headers: { origin: new URL(WEB).origin } });
  const { sessions } = (await r.json()) as { sessions: any[] };
  const byNative = (n: string) => sessions.find((s) => s.native === n || s.native.endsWith(n));
  const long = process.env.PERF_LONG ? sessions.find((s) => s.id === process.env.PERF_LONG) : byNative("local-2f4fdfcf5c897c8a7d479e1ba713934350580f97d5d4a019d5785a187d5871a6");
  const short = process.env.PERF_SHORT ? sessions.find((s) => s.id === process.env.PERF_SHORT) : byNative("local-92238ab21c562f10a02a9fb3dbe43d49afc0948518ad725187787124d563c178");
  const t3 = process.env.PERF_T3 ? sessions.find((s) => s.id === process.env.PERF_T3) : sessions.find((s) => s.harness !== "hermes");
  return { long, short, t3 };
}

const out: Record<string, unknown> = { web: WEB, at: new Date().toISOString() };
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const S = await pick();
  console.log("sessions:", S.long?.id, S.short?.id, S.t3?.id);
  if (ONLY.has("cold")) {
    const rs: any[] = [];
    for (let i = 0; i < RUNS; i++) rs.push(await cold(browser));
    out.cold = Object.fromEntries(Object.keys(rs[0]).map((k) => [k, r1(med(rs.map((x: any) => x[k])))]));
    console.log("cold", out.cold);
  }
  if (ONLY.has("open")) {
    const res: Record<string, any> = {};
    for (const [k, s] of Object.entries(S)) {
      if (!s) continue;
      const rs: any[] = [];
      for (let i = 0; i < RUNS; i++) {
        const { ctx, page } = await boot(browser);
        rs.push(await openSession(page, s.id));
        await ctx.close();
      }
      res[k] = Object.fromEntries(Object.keys(rs[0]).map((x) => [x, r1(med(rs.map((y: any) => y[x])))]));
    }
    out.open = res;
    console.log("open", res);
  }
  if (ONLY.has("stream") && S.short) {
    const rs: any[] = [];
    for (let i = 0; i < Math.min(RUNS, 3); i++) rs.push(await stream(browser, S.short.id, S.short.native, Number(process.env.PERF_DELTAS ?? 300)));
    out.stream = Object.fromEntries(Object.keys(rs[0]).map((k) => [k, r1(med(rs.map((x: any) => x[k])))]));
    console.log("stream", out.stream);
  }
  if (ONLY.has("scroll")) {
    const { ctx, page } = await boot(browser);
    const res: Record<string, any> = {};
    for (const k of ["long", "t3"] as const) if (S[k]) res[k] = await scroll(page, S[k].id);
    await ctx.close();
    out.scroll = res;
    console.log("scroll", res);
  }
  if (ONLY.has("idle")) {
    out.idle = [await idle(browser, "jeff"), ...(S.long ? [await idle(browser, "session:" + S.long.id)] : [])];
    console.log("idle", out.idle);
  }
} finally {
  await browser.close();
}
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 2));
