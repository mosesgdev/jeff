// After Alex writes, the answer he read stays out of the Eingang (Alex, 22 Dec). The whole way, headless (never a
// window on screen), on test data only: the real session server code (routes, live stream, reconcile) on a temp
// data dir with the example config, a fake Hermes harness whose stored history still lacks Alex's message, and the
// page's Hermes line (/api/gw) answered here. Nothing reaches mini1 or a real session.
//
// Open the session, send a message, come back to the front (the page re-reads the chat: the old cause of a false
// "turn ended"), go to the Eingang, focus again (reconcile): the card stays gone. Then the real answer arrives:
// its card comes. Writes PNGs and report.json to OUT.
//
// Run: pnpm build && OUT=dir node web/test/read-write-e2e.ts
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

const ROOT = join(import.meta.dirname, "../..");
process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-e2e-"));
process.env.JEFF_CONFIG = join(ROOT, "config/jeff.example.json");
// Part 2 plays a quick reply: Alex writes before the server re-read the count with the new answer.
process.env.JEFF_USERS_CONFIRM_MS = "600000";
const OUT = process.env.OUT ?? "read-write-e2e";
mkdirSync(OUT, { recursive: true });

const { dispatch, route } = await import("../../server/core/http.ts");
const { attachLive } = await import("../../server/core/live.ts");
const { config } = await import("../../server/core/config.ts");
const { sessionRoutes, _testSeed, _testReport, sessionList } = await import("../../server/sessions/index.ts");
const { eingangRoutes } = await import("../../server/eingang/state.ts");

const OLD = "Die alte Antwort, die Alex schon gelesen hat.";
const NEW = "Hier ist die neue Antwort auf deine Frage.";
const SID = "hermes~local-e2e1";
let history: { role: "user" | "assistant"; text: string; users: number } = { role: "assistant", text: OLD, users: 1 };
const fake = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, lastTurn: async () => history };
const area = config().areas[0].id;
_testSeed(fake as any, { id: SID, harness: "hermes", native: "local-e2e1", area, title: "Testsession Lesen", state: "replied", preview: OLD, answer: OLD, users: 1, stateAt: Date.now() - 60_000, createdAt: Date.now() - 120_000, updatedAt: Date.now() - 60_000 });

route("GET", "/api/live", (req, res) => void attachLive(res, req));
route("GET", "/api/config", () => ({ user: config().user, agent: config().agent, areas: config().areas.map((a) => ({ id: a.id, label: a.label })) }));
sessionRoutes();
eingangRoutes();

const DIST = join(ROOT, "web/dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const server = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (await dispatch(req, res)) return;
  if (path.startsWith("/api/")) return (res.writeHead(404, { "content-type": "application/json" }), res.end('{"error":"not found"}'));
  let file = join(DIST, normalize(decodeURIComponent(path)));
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 760 }, deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem("jeff.rail", "c");
    localStorage.setItem("jeff.nav", "left");
  } catch {}
});
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
const sent: string[] = [];
const turns: unknown[] = [];
page.on("request", (r) => r.url().endsWith("/api/sessions/turn") && turns.push(r.postDataJSON()));
// The page's Hermes line: the stored history as Hermes has it (without Alex's new message until `stored`).
let stored = false;
let extra: { role: string; content: string }[] = [];
await page.routeWebSocket(/\/api\/gw/, (ws) => {
  ws.onMessage((m) => {
    const f = JSON.parse(String(m));
    const reply = (result: unknown) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result }));
    if (f.method === "session.resume") {
      const messages = [{ role: "user", content: "Erste Frage" }, { role: "assistant", content: OLD }, ...(stored ? [{ role: "user", content: sent[0] }, { role: "assistant", content: NEW }] : []), ...extra];
      return reply({ session_id: f.params.session_id, messages, running: false });
    }
    if (f.method === "prompt.submit") return (sent.push(String(f.params.text)), reply({ status: "ok" }));
    reply({});
  });
});
const errs: string[] = [];
page.on("pageerror", (e) => errs.push(e.message));

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: unknown) => ((report[name] = { ok, detail }), console.log(ok ? "✔" : "✖", name, detail ?? ""));
const card = () => page.locator(`.rd-card[data-card^="ses:${SID}:"]`).count();
const rec = () => sessionList().find((s) => s.id === SID)!;
const inEingang = () => {
  const s = rec();
  return s.state === "replied" && s.readStateAt !== s.stateAt;
};
const front = () => page.evaluate(() => (window.dispatchEvent(new Event("focus")), document.dispatchEvent(new Event("visibilitychange"))));

await page.goto(BASE + "#eingang");
await page.waitForSelector(".rd-rail", { timeout: 30_000 });
await page.waitForTimeout(1500);
check("before: the unread answer has its card", (await card()) === 1);
await page.screenshot({ path: join(OUT, "1-eingang-vorher.png") });

await page.evaluate((id) => (location.hash = "#" + encodeURIComponent("session:" + id)), SID);
await page.waitForSelector(".rd-scomp textarea", { timeout: 30_000 });
await page.waitForTimeout(800);
await page.locator(".rd-scomp textarea").fill("Kannst du das noch einmal prüfen?");
await page.locator(".rd-scomp textarea").press("Enter");
await page.waitForTimeout(300);
check("the message went out", sent.length === 1, sent);
// Back in front at once: the page reads the chat again while Hermes has not stored the message yet.
await front();
await page.waitForTimeout(800);
const lastUser = () => page.evaluate(() => [...document.querySelectorAll(".rd-up")].at(-1)?.textContent?.trim() ?? "");
check("after the re-read the sent message is still in the chat", (await lastUser()).includes("Kannst du das noch einmal prüfen?"), await lastUser());
check("the page never reported the turn as ended", !turns.some((t) => (t as { running?: boolean; stopped?: boolean }).running === false && !(t as { stopped?: boolean }).stopped), turns);
check("server: running after the message", rec().state === "running", rec().state);
await page.evaluate(() => (location.hash = "#eingang"));
await page.waitForTimeout(1000);
await front();
await page.waitForTimeout(2500);
await front();
await page.waitForTimeout(2500);
check("Eingang after writing and two focus changes: no card", (await card()) === 0);
check("server: still running, not in the Eingang", rec().state === "running" && !inEingang(), { state: rec().state, readStateAt: rec().readStateAt, stateAt: rec().stateAt });
await page.screenshot({ path: join(OUT, "2-eingang-nach-dem-schreiben.png") });

// The real answer arrives (the history now holds his message and the answer): it is new.
stored = true;
history = { role: "assistant", text: NEW, users: 2 };
await front();
await page.waitForTimeout(2500);
check("the new answer comes in as a card", (await card()) === 1 && inEingang(), { state: rec().state, preview: rec().preview });
await page.screenshot({ path: join(OUT, "3-eingang-neue-antwort.png") });

// Part 2, a quick reply: a report comes in as a user message and Jeff answers it (live, no history read since), Alex
// reads it, writes at once, back to the Eingang, focus. The server's count is behind by the report's message.
const R1 = "Rückmeldung der Unter-Session: fertig.";
const NEW2 = "Die Unter-Session ist fertig, alles geprüft.";
extra = [{ role: "user", content: R1 }, { role: "assistant", content: NEW2 }];
history = { role: "assistant", text: NEW2, users: 3 };
_testReport("hermes", "local-e2e1", { state: "running" });
await page.waitForTimeout(50);
_testReport("hermes", "local-e2e1", { state: "replied", preview: NEW2, lastAnswer: NEW2 } as never);
await page.waitForTimeout(1200);
check("the quick answer has its card", (await card()) === 1, rec().preview);
await page.evaluate((id) => (location.hash = "#" + encodeURIComponent("session:" + id)), SID);
await page.waitForSelector(".rd-scomp textarea", { timeout: 30_000 });
await page.waitForTimeout(600);
await page.locator(".rd-scomp textarea").fill("Danke, dann bitte weiter.");
await page.locator(".rd-scomp textarea").press("Enter");
await page.waitForTimeout(200);
await front();
await page.evaluate(() => (location.hash = "#eingang"));
await page.waitForTimeout(800);
await front();
await page.waitForTimeout(2500);
await front();
await page.waitForTimeout(2000);
check("quick reply: no card after writing and focus changes", (await card()) === 0);
check("quick reply: server running, not in the Eingang", rec().state === "running" && !inEingang(), { state: rec().state, users: rec().users, wrote: rec().wrote });
await page.screenshot({ path: join(OUT, "4-eingang-nach-schneller-antwort.png") });

report.errors = errs;
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
await browser.close();
server.close();
const failed = Object.values(report).filter((x) => (x as { ok?: boolean })?.ok === false).length;
console.log(failed ? `${failed} failed` : "all ok", errs.length ? `page errors: ${errs.length}` : "");
process.exit(failed ? 1 : 0);
