// Artifacts: files an agent made for Alex, shown in the chat as cards (::artifact{…}, web/src/lib/answer.ts)
// and opened in the browser pane beside the session, like T3 shows its artifacts in a browser. Same roots and
// checks as /api/media (media.ts), with 403 for a path outside them and 404 for a missing file.
//   GET /api/artifacts/info?path=   size, time and type for the card
//   GET /api/artifacts/file?path=   the file, inline so the browser pane renders it; &download=1 as a download.
//     HTML and SVG get "Content-Security-Policy: sandbox allow-scripts": the page runs in an opaque origin,
//     never as Jeff: fetch and WebSocket carry Origin: null and subresources Sec-Fetch-Site: cross-site, both
//     refused by Jeff's guard; it cannot read Jeff's storage (it can only navigate its own tab away, like any
//     site). /api/media keeps serving HTML only as a download. The Electron app page never navigates to /api/
//     and gives the shell API only to its real origin (app/main.cjs, app/preload.cjs).
import { createReadStream } from "node:fs";
import { basename } from "node:path";
import type { ServerResponse } from "node:http";
import { HttpError, route, type Req } from "../core/http.ts";
import { checkMedia, disposition } from "./media.ts";

const ACTIVE = /^(text\/html|image\/svg)/;
/** The sandbox for agent-made pages: scripts run, but in an opaque origin (no allow-same-origin). */
export const SANDBOX_CSP = "sandbox allow-scripts";

async function allowed(req: Req) {
  const f = await checkMedia(req.query.get("path") ?? "");
  if (!f.ok) throw new HttpError(f.status, f.status === 403 ? "Pfad nicht erlaubt" : "Datei nicht gefunden");
  return f;
}

function send(req: Req, res: ServerResponse, f: { path: string; type: string; size: number }) {
  const headers: Record<string, string | number> = { "Content-Type": f.type, "Accept-Ranges": "bytes", "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  if (req.query.has("download")) headers["Content-Disposition"] = disposition(basename(f.path));
  if (ACTIVE.test(f.type)) headers["Content-Security-Policy"] = SANDBOX_CSP;
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range && f.size) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = Math.min(range[2] ? Number(range[2]) : f.size - 1, f.size - 1);
    if (start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${f.size}` });
      return void res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${f.size}`, "Content-Length": end - start + 1 });
    return void createReadStream(f.path, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": f.size });
  createReadStream(f.path).pipe(res);
}

export function artifactRoutes() {
  route("GET", "/api/artifacts/info", async (req) => {
    const f = await allowed(req);
    return { path: f.path, name: basename(f.path), type: f.type, size: f.size, mtime: Math.round(f.mtime) };
  });

  route("GET", "/api/artifacts/file", async (req, res) => {
    send(req, res, await allowed(req));
  });
}
