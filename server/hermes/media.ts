// GET /api/media?path=/abs/file: files Hermes stored or made (attached pictures, MEDIA: deliverables),
// so the chat can show them. Only regular files of preview-safe types inside a Hermes cache folder
// (~/.hermes/cache, ~/.hermes/profiles/<name>/cache) or a folder named in JEFF_MEDIA_ROOTS; never
// dotfiles or key material. HTML is served as a download, never as a page on Jeff's origin.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, realpath, rm, stat, statfs } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { homedir } from "node:os";
import { extname, join, sep } from "node:path";
import { HttpError, route } from "../core/http.ts";

const HOME = homedir();
const HERMES_CACHE = new RegExp(`^${HOME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\.hermes/(profiles/[^/]+/)?cache/`);
const EXTRA = (process.env.JEFF_MEDIA_ROOTS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8",
  ".zip": "application/zip", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
// Never inline: they could run script on Jeff's origin, or are not viewable anyway.
const DOWNLOAD_ONLY = /^(text\/html|image\/svg|application\/(zip|vnd\.openxmlformats))/;
const BLOCKED = /(^|\/)\.(env|ssh|git|aws|gnupg)(\/|$)|\.env(\.|$)|id_rsa|\.pem$|\.key$|auth\.json$/i;

export async function resolveMedia(raw: string): Promise<{ path: string; type: string; size: number } | null> {
  if (!raw.startsWith("/")) return null;
  const real = await realpath(raw).catch(() => null);
  if (!real || BLOCKED.test(real)) return null;
  const inside = HERMES_CACHE.test(real) || EXTRA.some((r) => real.startsWith(r.endsWith(sep) ? r : r + sep));
  if (!inside) return null;
  const type = TYPES[extname(real).toLowerCase()];
  if (!type) return null;
  const st = await stat(real);
  return st.isFile() ? { path: real, type, size: st.size } : null;
}

/** Where a file Alex attaches in Jeff lands, any size, streamed to disk: inside Hermes' cache, so Jeff
 *  (Hermes, same machine) reads it by path and the chat can show it through /api/media. */
export const UPLOADS = join(HOME, ".hermes/cache/jeff-uploads");

/** Space Mini 1 keeps free for itself (Hermes, logs, builds); an upload never eats into it. */
const RESERVE = 2 * 1024 ** 3;
const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1).replace(".", ",")} GB`;

async function freeBytes(dir: string) {
  const s = await statfs(dir).catch(() => null);
  return s ? s.bavail * s.bsize : Infinity;
}

export function mediaRoutes() {
  /** POST /api/uploads?name=: the request body is the file, streamed (no size limit). */
  route("POST", "/api/uploads", async (req, res) => {
    const name = (req.query.get("name") ?? "datei").replace(/[^\w.\- äöüÄÖÜß()]+/g, "_").replace(/^\.+/, "").slice(0, 120) || "datei";
    await mkdir(UPLOADS, { recursive: true });
    // Check early, before a byte is written: the declared size plus the reserve must fit.
    const want = Number(req.headers["content-length"] ?? 0) || 0;
    const free = await freeBytes(UPLOADS);
    if (free - want < RESERVE) {
      req.resume();
      throw new HttpError(507, `Kein Platz auf Mini 1: ${gb(Math.max(free, 0))} frei${want ? `, die Datei braucht ${gb(want)}` : ""}. Bitte Speicher freigeben und erneut versuchen.`);
    }
    const path = join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}-${name}`);
    try {
      await pipeline(req, createWriteStream(path));
    } catch (e) {
      await rm(path, { force: true }); // never leave a partial file behind
      const err = e as NodeJS.ErrnoException;
      if (err.code === "ENOSPC") throw new HttpError(507, "Kein Platz auf Mini 1: die Platte ist voll gelaufen. Der Teil-Upload wurde gelöscht. Bitte Speicher freigeben und erneut versuchen.");
      throw new HttpError(400, `Upload abgebrochen: ${err.message}`);
    }
    const size = (await stat(path)).size;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ path, name, size }));
  });

  route("GET", "/api/media", async (req, res) => {
    const f = await resolveMedia(req.query.get("path") ?? "");
    if (!f) throw new HttpError(404, "not available");
    const headers: Record<string, string | number> = { "Content-Type": f.type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" };
    if (req.query.has("download") || DOWNLOAD_ONLY.test(f.type)) headers["Content-Disposition"] = `attachment; filename="${(f.path.split("/").pop() ?? "datei").replace(/"/g, "")}"`;
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range && f.size) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = Math.min(range[2] ? Number(range[2]) : f.size - 1, f.size - 1);
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${f.size}`, "Content-Length": end - start + 1 });
      createReadStream(f.path, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "Content-Length": f.size });
    createReadStream(f.path).pipe(res);
  });
}
