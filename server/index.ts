// Jeff's server: one HTTP server on loopback, the guard in front of everything, the modules'
// routes, the one live stream, the Hermes bridge and the terminal for WebSockets, and the built web app.
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extname, join, normalize } from "node:path";
import { config, ROOT } from "./core/config.ts";
import { refuse } from "./core/guard.ts";
import { openDoors, registerDeviceRoutes, viaTailnet } from "./core/devices.ts";
import { dispatch, json, route, takesGzip } from "./core/http.ts";
import { attachLive, currentBuild, liveClientList, watchBuild } from "./core/live.ts";
import { attachHermesBridge } from "./hermes/bridge.ts";
import { hermesHealth } from "./hermes/rest.ts";
import { askRoutes } from "./asks/index.ts";
import { commandRoutes } from "./hermes/commands.ts";
import { mediaRoutes } from "./hermes/media.ts";
import { voiceRoutes, watchCallSetup } from "./voice/index.ts";
import { attachWatchVoice } from "./voice/watch.ts";
import { loadSecrets } from "./core/secrets.ts";
import { buzzRoutes } from "./buzz/routes.ts";
import { buzzStatus, restartBuzz, startBuzz } from "./buzz/index.ts";
import { mailRoutes } from "./mail/routes.ts";
import { mailStatus, startMailSync } from "./mail/sync.ts";
import { browserRoutes } from "./browser/agent.ts";
import { sessionRoutes, startSessions } from "./sessions/index.ts";
import { agentRoutes } from "./sessions/agent.ts";
import { eingangRoutes } from "./eingang/state.ts";
import { draftRoutes, startDrafts } from "./eingang/replies.ts";
import { startWhatsApp, whatsappRoutes, whatsappStatus } from "./whatsapp/index.ts";
import { outboxRoutes } from "./whatsapp/outbox.ts";
import { reminderRoutes } from "./reminders/index.ts";
import { planRoutes } from "./plan/index.ts";
import { zusagenRoutes } from "./zusagen/index.ts";
import { calendarRoutes } from "./calendar/index.ts";
import { contextRoutes } from "./context/index.ts";
import { areaRoutes, areasForApp } from "./areas/index.ts";
import { opsRoutes } from "./ops/index.ts";
import { projectRoutes } from "./projects/index.ts";
import { coordinatorRoutes, startCoordinators } from "./projects/coordinator.ts";
import { artifactRoutes } from "./projects/artifacts.ts";
import { meetingRoutes } from "./meetings/index.ts";
import { activityRoutes } from "./activity/index.ts";
import { attachTerminal, termRoutes } from "./term/index.ts";
import { notifyRoutes, startNotify } from "./notify/index.ts";
import { usageRoutes } from "./usage/index.ts";

const c = config();
const { host, port } = c.server;

route("GET", "/api/live", (req, res) => void attachLive(res, req));
// The build alone (no stream): open pages check it on focus and every few minutes, so a deploy arrives even when
// their live stream died silently. Clients: which window runs which bundle (deploy check, read only).
route("GET", "/api/build", () => ({ build: currentBuild() }));
route("GET", "/api/live/clients", () => liveClientList());
route("GET", "/api/config", () => ({ user: c.user, agent: c.agent, areas: areasForApp() }));
areaRoutes();
projectRoutes();
coordinatorRoutes();
artifactRoutes();
meetingRoutes();
route("GET", "/api/health", async () => ({ hermes: await hermesHealth(), buzz: buzzStatus(), mail: mailStatus(), whatsapp: whatsappStatus() }));
buzzRoutes();
mailRoutes();
browserRoutes();
sessionRoutes();
agentRoutes();
askRoutes();
commandRoutes();
mediaRoutes();
voiceRoutes();
eingangRoutes();
draftRoutes();
watchBuild();
whatsappRoutes();
outboxRoutes();
reminderRoutes();
planRoutes();
zusagenRoutes();
calendarRoutes();
contextRoutes();
opsRoutes();
activityRoutes();
termRoutes();
registerDeviceRoutes();
notifyRoutes();
usageRoutes();

const DIST = join(ROOT, "web", "dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };

// Hashed bundles never change: each is gzipped once and kept (the app's script is 1 MB, a third of that gzipped).
const packed = new Map<string, Buffer>();
const PACK = new Set([".js", ".css", ".svg", ".json"]);

function serveStatic(path: string, res: import("node:http").ServerResponse) {
  const rel = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, rel);
  const missing = !file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory();
  // A missing bundle is a 404, never index.html: served as a script, the page would stay blank for good.
  if (missing && rel.startsWith("/assets/")) return json(res, 404, { error: "not found" });
  if (missing) file = join(DIST, "index.html");
  // Mid-build (dist emptied) the page gets a small page that tries again, not JSON it would show forever.
  if (!existsSync(file)) {
    res.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "2" });
    return res.end('<!doctype html><meta charset="utf-8"><title>Jeff</title><body style="background:#111113"><script>setTimeout(function(){location.reload()},2000)</script>');
  }
  const asset = file.includes("/assets/");
  const head = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": asset ? "public, max-age=31536000, immutable" : "no-cache" };
  if (asset && PACK.has(extname(file)) && takesGzip(res.req)) {
    let gz = packed.get(file);
    if (!gz) packed.set(file, (gz = gzipSync(readFileSync(file), { level: 9 })));
    res.writeHead(200, { ...head, "Content-Encoding": "gzip", "Content-Length": gz.length, Vary: "Accept-Encoding" });
    return res.end(gz);
  }
  res.writeHead(200, head);
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  // The agent's browser route carries its own token check instead of the browser rules.
  const tokenRoute = path === "/api/browser/agent" && !viaTailnet(req);
  const why = tokenRoute ? null : refuse(req, port);
  if (why) return json(res, 403, { error: `refused (${why})` });
  if (await dispatch(req, res)) return;
  if (path.startsWith("/api/")) return json(res, 404, { error: "not found" });
  serveStatic(path, res);
});

// Big uploads (/api/uploads) can take longer than Node's 5-minute default.
server.requestTimeout = 0;
attachHermesBridge(server, port);
attachTerminal(server, port);
attachWatchVoice(server, port, watchCallSetup);
openDoors(server);
server.listen(port, host, () => {
  console.log(`[jeff] http://${host}:${port}`);
  // Buzz waits for its keys; everything else starts now.
  // A key 1Password could not give yet (right after a reboot) is retried; Buzz restarts once its keys arrive.
  void loadSecrets({ onLoaded: (names) => names.some((n) => n.startsWith("JEFF_BUZZ")) && restartBuzz() }).then(startBuzz);
  startMailSync();
  startSessions();
  startCoordinators();
  startNotify();
  startWhatsApp();
  startDrafts();
});

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => server.close(() => process.exit(0)));
