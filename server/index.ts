// Jeff's server: one HTTP server on loopback, the guard in front of everything, the modules'
// routes, the one live stream, the Hermes bridge for WebSockets, and the built web app.
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { config, ROOT } from "./core/config.ts";
import { refuse } from "./core/guard.ts";
import { dispatch, json, route } from "./core/http.ts";
import { attachLive, watchBuild } from "./core/live.ts";
import { attachHermesBridge } from "./hermes/bridge.ts";
import { hermesHealth } from "./hermes/rest.ts";
import { askRoutes } from "./hermes/ask.ts";
import { mediaRoutes } from "./hermes/media.ts";
import { buzzRoutes } from "./buzz/routes.ts";
import { buzzStatus, startBuzz } from "./buzz/index.ts";
import { mailRoutes } from "./mail/routes.ts";
import { mailStatus, startMailSync } from "./mail/sync.ts";
import { browserRoutes } from "./browser/agent.ts";
import { sessionRoutes, startSessions } from "./sessions/index.ts";
import { eingangRoutes } from "./eingang/state.ts";
import { startWhatsApp, whatsappRoutes, whatsappStatus } from "./whatsapp/index.ts";
import { reminderRoutes } from "./reminders/index.ts";
import { contextRoutes } from "./context/index.ts";

const c = config();
const { host, port } = c.server;

route("GET", "/api/live", (_req, res) => void attachLive(res));
route("GET", "/api/config", () => ({ user: c.user, agent: c.agent, areas: c.areas.map(({ id, label, logo, buzz, t3 }) => ({ id, label, logo, buzz: buzz ?? null, repo: t3 ? t3.folder.replace(/\/$/, "").split("/").pop()! : null })) }));
route("GET", "/api/health", async () => ({ hermes: await hermesHealth(), buzz: buzzStatus(), mail: mailStatus(), whatsapp: whatsappStatus() }));
buzzRoutes();
mailRoutes();
browserRoutes();
sessionRoutes();
askRoutes();
mediaRoutes();
eingangRoutes();
watchBuild();
whatsappRoutes();
reminderRoutes();
contextRoutes();

const DIST = join(ROOT, "web", "dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };

function serveStatic(path: string, res: import("node:http").ServerResponse) {
  const rel = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, rel);
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
  if (!existsSync(file)) return json(res, 503, { error: "web app not built: pnpm build" });
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  // The agent's browser route carries its own token check instead of the browser rules.
  const tokenRoute = path === "/api/browser/agent";
  const why = tokenRoute ? null : refuse(req, port);
  if (why) return json(res, 403, { error: `refused (${why})` });
  if (await dispatch(req, res)) return;
  if (path.startsWith("/api/")) return json(res, 404, { error: "not found" });
  serveStatic(path, res);
});

attachHermesBridge(server, port);
server.listen(port, host, () => {
  console.log(`[jeff] http://${host}:${port}`);
  startBuzz();
  startMailSync();
  startSessions();
  startWhatsApp();
});

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => server.close(() => process.exit(0)));
