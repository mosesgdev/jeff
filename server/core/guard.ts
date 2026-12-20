// One gate for every request (HTTP, SSE, WebSocket). Jeff has no login, so the server only answers
// the app itself:
//  - Host must be loopback: defeats DNS rebinding.
//  - A browser Origin, if present, must be the app (same port) or the Vite dev server.
//  - Fetch metadata cross-site/same-site without our Origin is refused (blind <img>/<a> GETs).
//  - Requests with a body must be JSON (no preflight-free form or text/plain POSTs).
// Token routes (agent tools calling in) are checked by their own handler and skip the browser rules.
// The one exception to "Host must be loopback" is the tailnet door (Tailscale Serve, see devices.ts): it
// needs the owner's tailnet login and a paired device token, then the same browser rules apply.
import type { IncomingMessage } from "node:http";
import { refuseTailnet, viaTailnet } from "./devices.ts";

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export const appOrigins = (port: number) =>
  new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`, "http://localhost:5173", "http://127.0.0.1:5173"]);

/** The terminal socket (/api/term): a browser must come from the app page. Browsers always send an Origin on a
 *  WebSocket handshake, so a missing one is a native client (the iPhone app), which `refuse` still holds to
 *  loopback or the tailnet door with the owner's login and a paired device token. */
export const termOriginOk = (origin: string | undefined, port: number) => origin === undefined || appOrigins(port).has(origin);

/** null = allowed, otherwise the reason. */
export function refuse(req: IncomingMessage, port: number): string | null {
  if (viaTailnet(req)) {
    const why = refuseTailnet(req);
    if (why) return why;
  } else if (!LOOPBACK.test(req.headers.host ?? "")) return "host";
  const origin = req.headers.origin;
  const ours = !!origin && appOrigins(port).has(origin);
  if (origin && !ours) return "origin";
  const site = String(req.headers["sec-fetch-site"] ?? "");
  const startPage = req.method === "GET" && req.headers["sec-fetch-dest"] === "document" && req.headers["sec-fetch-mode"] === "navigate";
  if ((site === "cross-site" || site === "same-site") && !ours && !startPage) return "site";
  const m = req.method ?? "GET";
  if (m !== "GET" && m !== "HEAD") {
    const hasBody = Number(req.headers["content-length"] ?? 0) > 0 || !!req.headers["transfer-encoding"];
    const type = String(req.headers["content-type"] ?? "").toLowerCase();
    // Uploads stream raw bytes; octet-stream is not a simple type, so a foreign page would need a preflight.
    const raw = /^\/api\/(uploads|voice\/transcribe|buzz\/[\w-]+\/upload)\?/.test(req.url ?? "");
    const upload = raw && type === "application/octet-stream" && (ours || !origin);
    if (hasBody && !type.startsWith("application/json") && !upload) return "content-type";
  }
  return null;
}
