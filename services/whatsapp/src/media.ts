// Decrypted media cache. Media bytes are end-to-end encrypted on WhatsApp's servers: the message carries the URL and the
// key, the backend downloads and decrypts on the first view, and the result is kept here (media/files/<chat>/<id>),
// at most 64 MB per file, the oldest-used files pruned above 2 GB.
//
// Only types a browser shows safely are served inline (images except SVG, audio, video, PDF); everything else is an
// attachment download, so a document from a contact can never run as a page.
import { createReadStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { HttpError } from "./types.ts";

export const MAX_FILE = 64 * 1024 * 1024;
export const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const SAFE = /^[0-9A-Za-z.@_-]{1,120}$/;
const INLINE = /^(image\/(jpeg|png|gif|webp|heic|heif|avif)|video\/[\w.+-]+|audio\/[\w.+-]+|application\/pdf)$/;

const safe = (s: string): string => (SAFE.test(s) ? s : s.replace(/[^0-9A-Za-z.@_-]/g, "_").slice(0, 120));

/** The content type to serve a file as: the message's own when it is safe to show inline. */
export function servedType(mimetype: string | null | undefined): { type: string; inline: boolean } {
  const full = (mimetype ?? "").trim();
  const t = full.split(";")[0].trim().toLowerCase();
  if (!INLINE.test(t)) return { type: "application/octet-stream", inline: false };
  return { type: t.startsWith("audio/") || t.startsWith("video/") ? full : t, inline: true };
}

/** Content-Disposition with a UTF-8 file name. */
export function disposition(inline: boolean, fileName?: string | null): string {
  const kind = inline ? "inline" : "attachment";
  if (!fileName) return kind;
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export class MediaCache {
  dir: string;
  maxTotal: number;
  inflight: Map<string, Promise<string>> = new Map();

  constructor(dir: string, maxTotal = MAX_TOTAL) {
    this.dir = dir;
    this.maxTotal = maxTotal;
  }

  path(chat: string, id: string): string {
    return join(this.dir, "files", safe(chat), safe(id));
  }

  /** Path of the cached file, fetching it once. Throws HttpError (413 too large, 502 download failed). */
  async get(chat: string, id: string, size: number | null, fetcher: () => Promise<Uint8Array>): Promise<string> {
    const path = this.path(chat, id);
    if (await stat(path).then((s) => s.isFile(), () => false)) return path;
    if ((size ?? 0) > MAX_FILE) throw new HttpError(413, `larger than ${MAX_FILE / 1024 / 1024} MB, open it in WhatsApp`);
    const key = `${chat}/${id}`;
    let p = this.inflight.get(key);
    if (!p) {
      p = (async () => {
        let bytes: Uint8Array;
        try {
          bytes = await fetcher();
        } catch (e) {
          throw new HttpError(502, `download failed: ${(e as Error).message ?? e}`);
        }
        if (bytes.length > MAX_FILE) throw new HttpError(413, `larger than ${MAX_FILE / 1024 / 1024} MB, open it in WhatsApp`);
        await mkdir(join(this.dir, "files", safe(chat)), { recursive: true, mode: 0o700 });
        const tmp = `${path}.part`;
        await writeFile(tmp, bytes, { mode: 0o600 });
        await rename(tmp, path);
        await this.prune().catch(() => {});
        return path;
      })().finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** Deletes the least recently used files until the cache is within its limit. */
  async prune(): Promise<void> {
    const root = join(this.dir, "files");
    const files: { path: string; size: number; at: number }[] = [];
    for (const c of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!c.isDirectory()) continue;
      for (const f of await readdir(join(root, c.name)).catch(() => [])) {
        const path = join(root, c.name, f);
        const st = await stat(path).catch(() => undefined);
        if (st?.isFile()) files.push({ path, size: st.size, at: st.atimeMs || st.mtimeMs });
      }
    }
    let total = files.reduce((s, f) => s + f.size, 0);
    for (const f of files.sort((a, b) => a.at - b.at)) {
      if (total <= this.maxTotal) break;
      await rm(f.path, { force: true });
      total -= f.size;
    }
  }
}

/** A file as an HTTP response, honouring a single Range ("bytes=a-b", "bytes=a-", "bytes=-n"): video seeking needs 206. */
export async function serveFile(path: string, req: IncomingMessage, res: ServerResponse, headers: Record<string, string>): Promise<void> {
  const size = (await stat(path)).size;
  const r = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? "").trim());
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (r && (r[1] || r[2])) {
    if (r[1]) {
      start = Number(r[1]);
      end = r[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
    } else start = Math.max(0, size - Number(r[2]));
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    status = 206;
  }
  const h: Record<string, string> = { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(Math.max(0, end - start + 1)) };
  if (status === 206) h["Content-Range"] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, h);
  if (req.method === "HEAD" || size === 0) {
    res.end();
    return;
  }
  createReadStream(path, { start, end }).on("error", () => res.destroy()).pipe(res);
}
