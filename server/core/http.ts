// A small router: modules register routes with a method, a path pattern (":name" segments) and a
// handler that returns JSON (or writes the response itself and returns undefined).
import type { IncomingMessage, ServerResponse } from "node:http";

export type Req = IncomingMessage & { params: Record<string, string>; query: URLSearchParams; body: () => Promise<any> };
export type Handler = (req: Req, res: ServerResponse) => unknown | Promise<unknown>;
type Route = { method: string; parts: string[]; handler: Handler; raw?: boolean };

const routes: Route[] = [];

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function route(method: string, path: string, handler: Handler) {
  routes.push({ method, parts: path.split("/").filter(Boolean), handler });
}

function match(r: Route, method: string, parts: string[]) {
  if (r.method !== method || r.parts.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const p = r.parts[i];
    if (p.startsWith(":")) params[p.slice(1)] = decodeURIComponent(parts[i]);
    else if (p !== parts[i]) return null;
  }
  return params;
}

const MAX_BODY = 32 * 1024 * 1024;
function reader(req: IncomingMessage) {
  let parsed: Promise<any> | null = null;
  return () =>
    (parsed ??= new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) return reject(new HttpError(413, "body too large")), req.destroy();
        chunks.push(c);
      });
      req.on("end", () => {
        const s = Buffer.concat(chunks).toString("utf8");
        try {
          resolve(s ? JSON.parse(s) : {});
        } catch {
          reject(new HttpError(400, "invalid JSON"));
        }
      });
      req.on("error", reject);
    }));
}

/** true = a route answered. */
export async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://x");
  const parts = url.pathname.split("/").filter(Boolean);
  for (const r of routes) {
    const params = match(r, req.method ?? "GET", parts);
    if (!params) continue;
    const q = Object.assign(req, { params, query: url.searchParams, body: reader(req) }) as Req;
    try {
      const out = await r.handler(q, res);
      if (out !== undefined && !res.headersSent) json(res, 200, out);
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(`[http] ${req.method} ${url.pathname}:`, e);
      if (!res.headersSent) json(res, status, { error: String(e?.message ?? e).slice(0, 500) });
      else res.end();
    }
    return true;
  }
  return false;
}

export function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export const need = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v) throw new HttpError(400, `missing ${name}`);
  return v;
};
