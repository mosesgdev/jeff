// HTTP + SSE on WA_HOST:WA_PORT (default 127.0.0.1:4320), the contract server/wab.ts and web/src/wab.ts speak.
// Every route needs `Authorization: Bearer <token>` (the token file the app reads).
import { createHash, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { disposition, serveFile } from "./media.ts";
import { sniffImage } from "./avatars.ts";
import type { Service } from "./service.ts";
import { HttpError } from "./types.ts";

const JSON_LIMIT = 64 * 1024 * 1024; // inline attachments travel as base64 (up to ~48 MB of file)
const UPLOAD_LIMIT = 2 * 1024 * 1024 * 1024; // like WhatsApp: 2 GB

const digest = (s: string) => createHash("sha256").update(s).digest();

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > JSON_LIMIT) throw new HttpError(413, "body too large");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "body must be a JSON object");
}

/** Streams the request body to a file; refuses (and deletes) anything over the limit. Resolves with the byte count. */
function streamToFile(req: IncomingMessage, path: string, limit: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(path, { mode: 0o600 });
    let size = 0;
    let failed = false;
    const fail = (e: Error) => {
      if (failed) return;
      failed = true;
      out.destroy();
      void rm(path, { force: true }).finally(() => reject(e));
    };
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        req.unpipe(out);
        fail(new HttpError(413, "file is over 2 GB"));
      }
    });
    req.on("error", fail);
    req.on("aborted", () => fail(new Error("upload aborted")));
    out.on("error", fail);
    out.on("finish", () => !failed && resolve(size));
    req.pipe(out);
  });
}

export interface ServerOpts {
  token: string;
  service: Service;
}

export function createHttpServer(opts: ServerOpts): Server {
  const { service } = opts;
  const want = digest(opts.token);

  const authed = (req: IncomingMessage): boolean => {
    const h = String(req.headers.authorization ?? "");
    const m = /^Bearer (.+)$/.exec(h);
    return !!m && timingSafeEqual(digest(m[1].trim()), want);
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const q = url.searchParams;
    const get = req.method === "GET" || req.method === "HEAD";
    const post = req.method === "POST";

    if (get && path === "/health") return json(res, 200, service.health());

    if (get && path === "/chats") {
      return json(res, 200, await service.chats(q.has("fresh") && q.get("fresh") !== "0"));
    }
    if (get && path === "/messages") {
      return json(res, 200, service.messages(q.get("id") ?? "", Number(q.get("limit") ?? 60) || 60));
    }
    if (get && path === "/search") return json(res, 200, service.search(q.get("q") ?? ""));
    if (get && path === "/members") return json(res, 200, await service.members(q.get("id") ?? ""));

    if (get && path === "/file-info") return json(res, 200, await service.fileInfo(q.get("path") ?? ""));

    if (get && path === "/avatar") {
      const a = await service.avatar(q.get("id") ?? "");
      if (!a) {
        res.writeHead(404, { "Cache-Control": "max-age=3600" });
        return void res.end();
      }
      res.writeHead(200, { "Content-Type": sniffImage(a.bytes), "Content-Length": a.bytes.length, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
      return void res.end(req.method === "HEAD" ? undefined : a.bytes);
    }

    if (get && path === "/media") {
      const f = await service.media(q.get("id") ?? "");
      return serveFile(f.path, req, res, {
        "Content-Type": f.type,
        "Content-Disposition": disposition(f.inline, f.filename),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=604800",
        // a PDF needs the browser's viewer; everything else never runs as a page
        ...(f.type === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
      });
    }

    if (get && path === "/events") {
      service.hub.add(res, { type: "state", state: service.state() });
      return;
    }

    if (post && path === "/upload") {
      const up = service.newUpload();
      const size = await streamToFile(req, up.path, UPLOAD_LIMIT);
      const name = q.get("name")?.slice(0, 255) || null;
      const mime = String(req.headers["x-mimetype"] ?? "") || null;
      service.finishUpload(up.id, name, mime, size);
      return json(res, 200, { file: up.id, size });
    }

    if (post) {
      const body = await readJson(req);
      switch (path) {
        case "/send":
          return json(res, 200, await service.send(body));
        case "/react":
          return json(res, 200, await service.react(String(body.id ?? ""), String(body.emoji ?? "")));
        case "/edit":
          return json(res, 200, await service.edit(String(body.id ?? ""), String(body.text ?? "")));
        case "/delete":
          return json(res, 200, await service.delete(String(body.id ?? "")));
        case "/unread":
          return json(res, 200, await service.unread(String(body.id ?? "")));
        case "/seen":
          return json(res, 200, await service.seen(String(body.id ?? "")));
        case "/__fake/incoming":
        case "/__fake/state": {
          // fake mode only: simulate a message arriving / a state change (see src/fake.ts), so tests can watch /events
          if (service.backend.mode !== "fake") break;
          const fake = service.backend as unknown as { incoming: (b: Record<string, unknown>) => { id: string }; setState: (s: string) => void };
          if (path === "/__fake/state") return fake.setState(String(body.state ?? "")), json(res, 200, { ok: true });
          return json(res, 200, { ok: true, ...fake.incoming(body) });
        }
      }
    }

    throw new HttpError(404, "not found");
  }

  const server = createServer(async (req, res) => {
    try {
      if (!authed(req)) {
        res.setHeader("WWW-Authenticate", "Bearer");
        return json(res, 401, { error: "unauthorized" });
      }
      await route(req, res);
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      if (e instanceof HttpError) return json(res, e.status, { error: e.message, ...e.extra });
      console.error("[wa] request failed:", (e as Error)?.stack ?? e);
      json(res, 500, { error: (e as Error)?.message ?? "internal error" });
    }
  });
  // uploads of up to 2 GB and the SSE stream outlive the default timeouts
  server.requestTimeout = 0;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 30_000;
  return server;
}
