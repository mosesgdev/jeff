// GET /api/media?path=/abs/file: files Hermes stored or made (attached pictures, MEDIA: deliverables),
// so the chat can show them. Only regular files of preview-safe types inside a Hermes cache folder
// (~/.hermes/cache, ~/.hermes/profiles/<name>/cache) or a folder named in JEFF_MEDIA_ROOTS; never
// dotfiles or key material. A file elsewhere under $HOME only when a Hermes session's answer names it
// (&session=, see mentionedCopy; MEDIA, Markdown images and ::preview widgets). HTML is served as a download,
// never as a page on Jeff's origin: a widget's HTML goes into a sandboxed frame (web chat/Widget.tsx).
// A widget also gets a lasting copy per session and path (keepWidget): Hermes often writes it into
// ~/.hermes/cache/scratch, which drops what is unused for a day, and the chat should still show it later.
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, realpath, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { homedir } from "node:os";
import { extname, join, sep } from "node:path";
import { DATA } from "../core/config.ts";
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
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".markdown": "text/markdown; charset=utf-8", ".csv": "text/csv; charset=utf-8",
  // Text the document viewer reads (web/src/lib/doc.ts); served as plain text with nosniff, never run.
  ...Object.fromEntries(["json", "jsonl", "yaml", "yml", "toml", "log", "xml", "tsv", "sql", "sh", "py", "ts", "tsx", "js", "jsx", "swift", "css"].map((e) => [`.${e}`, "text/plain; charset=utf-8"])),
  ".zip": "application/zip", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
// Never inline: they could run script on Jeff's origin, or are not viewable anyway.
const DOWNLOAD_ONLY = /^(text\/html|image\/svg|application\/(zip|vnd\.openxmlformats))/;
const BLOCKED = /(^|\/)\.(env|ssh|git|aws|gnupg)(\/|$)|\.env(\.|$)|id_rsa|\.pem$|\.key$|auth\.json$/i;

type Media = { path: string; type: string; size: number };

export async function resolveMedia(raw: string, session?: string | null): Promise<Media | null> {
  if (!raw.startsWith("/")) return null;
  const real = await realpath(raw).catch(() => null);
  if (BLOCKED.test(raw) || (real && BLOCKED.test(real))) return null;
  // A widget of this session: its lasting copy, refreshed from the original while that is there.
  if (session && (!real || WIDGET_EXT.test(raw)) && (await namesWidget(session, raw, real))) return widgetCopy(session, raw);
  if (!real) return null;
  const type = TYPES[extname(real).toLowerCase()];
  if (!type) return null;
  const inside = HERMES_CACHE.test(real) || EXTRA.some((r) => real.startsWith(r.endsWith(sep) ? r : r + sep));
  if (!inside) return session ? mentionedCopy(raw, real, type, session) : null;
  const st = await stat(real);
  return st.isFile() ? { path: real, type, size: st.size } : null;
}

/* ---------- files Jeff names in an answer, outside the cache ----------
 * Jeff (Hermes) sometimes delivers a file where it lies (MEDIA:/Users/…/repo/x.png, ![x](/Users/…/x.png)),
 * not in its cache. Opening ~/projects (or $HOME) to /api/media would make Jeff's origin a file proxy for
 * anything a page asks for, so (Alex, Variante 1) the server serves such a file only when the request names
 * a Hermes session and that session's own assistant turns name exactly this path. Then the file is copied
 * once into ~/.hermes/cache/jeff-media/<hash>-<name> and served from there: the copy sits in a root
 * /api/media serves anyway, a later edit of the source makes a new copy (hash over path, size and mtime),
 * and the source is read once instead of on every range request. Checked lazily on the first request (not
 * when a turn is stored), because the page reads turns live from the gateway and never through the server.
 * The rules of the cache still hold: under $HOME, no dotfolders or key material (BLOCKED), a known type,
 * a regular file, at most MAX_COPY. */
export const COPIES = join(HOME, ".hermes/cache/jeff-media");
const MAX_COPY = 200 * 1024 ** 2;

/** A session's assistant turns (text), set by the session registry; [] for an unknown or non-Hermes one. */
let answersOf: (session: string) => Promise<string[]> = async () => [];
export function setAnswerSource(fn: (session: string) => Promise<string[]>) {
  answersOf = fn;
}

/** Paths an answer names as a file: `MEDIA:/abs/path` lines, Markdown images with an absolute path, and widgets
 *  (`::preview{file="/abs/x.html"}` alone on a line outside a code fence, web/src/lib/answer.ts). */
export function namedPaths(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/^\s*MEDIA:\s*(\/\S.*?)\s*$/gm)) out.add(m[1]);
  for (const m of text.matchAll(/!\[[^\]]*\]\(\s*(?:<(\/[^>]+)>|(\/[^\s)]+))(?:\s+"[^"]*")?\s*\)/g)) out.add(m[1] ?? m[2]);
  for (const p of previewPaths(text)) out.add(p);
  return out;
}

/** The `::preview{file="/abs"}` paths of an answer (alone on a line, outside code fences, web/src/lib/answer.ts). */
export function previewPaths(text: string): Set<string> {
  const out = new Set<string>();
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const d = !fence && line.match(/^\s*::preview\{(.*)\}\s*$/);
    const file = d ? /(?:^|\s)file\s*=\s*"([^"]*)"/.exec(d[1])?.[1]?.trim() : null;
    if (file?.startsWith("/")) out.add(file);
  }
  return out;
}

/* ---------- widgets: a lasting copy per session and path ----------
 * Hermes mostly writes a widget into ~/.hermes/cache/scratch, which drops files unused for 24 hours. So when an
 * answer names a widget (`::preview`), the server keeps a copy in Jeff's own data folder (WIDGETS, never
 * cleaned by Hermes): at the end of the turn (keepWidgets, from the session registry) and again on every request.
 * The copy belongs to this session and this exact path. While the original is there and differs (a later turn
 * wrote it again), the original wins and the copy is refreshed; when it is gone, the last copy is served. The
 * rules of the rest stay: only a path this session's answers name, realpath, BLOCKED, under $HOME (or a media
 * root), a known type, a regular file, at most WIDGET_MAX (as the chat, web/src/lib/widget.ts). */
export const WIDGETS = join(DATA, "widgets");
const WIDGET_MAX = 2 * 1024 ** 2;
const WIDGET_EXT = /\.html?$/i;
const keptPath = (session: string, raw: string) =>
  join(WIDGETS, createHash("sha256").update(`${session}\0${raw}`).digest("hex").slice(0, 24) + (extname(raw).toLowerCase() || ".html"));

/** Copies the widget at `raw` for `session` when the original is there, allowed and new; the kept path or null. */
async function keepWidget(session: string, raw: string): Promise<string | null> {
  if (!raw.startsWith("/") || BLOCKED.test(raw) || !TYPES[extname(raw).toLowerCase()]) return null;
  const dest = keptPath(session, raw);
  const real = await realpath(raw).catch(() => null);
  const ok = real && !BLOCKED.test(real) && TYPES[extname(real).toLowerCase()] && (real.startsWith(HOME + sep) || EXTRA.some((r) => real.startsWith(r.endsWith(sep) ? r : r + sep)));
  const st = ok ? await stat(real).catch(() => null) : null;
  if (!real || !st?.isFile() || st.size > WIDGET_MAX) return null;
  const have = await stat(dest).catch(() => null);
  if (have && have.size === st.size && Math.abs(have.mtimeMs - st.mtimeMs) < 1) return dest;
  await mkdir(WIDGETS, { recursive: true });
  const tmp = `${dest}.${randomUUID().slice(0, 8)}.part`;
  try {
    await copyFile(real, tmp);
    await utimes(tmp, st.atime, st.mtime); // the copy carries the original's time: a rewrite shows as a change
    await rename(tmp, dest);
    return dest;
  } catch {
    await rm(tmp, { force: true });
    return null;
  }
}

/** End of a turn: lasting copies of the widgets this answer names (best effort, never throws). */
export async function keepWidgets(session: string, answer: string) {
  for (const p of previewPaths(answer)) await keepWidget(session, p).catch(() => null);
}

/** Whether this session's answers name the path as a widget (also when the original is gone: by the path itself). */
async function namesWidget(session: string, raw: string, real: string | null) {
  const texts = await answersOf(session).catch(() => [] as string[]);
  for (const t of texts) {
    for (const p of previewPaths(t)) {
      if (p === raw || (real && (p === real || (await realpath(p).catch(() => null)) === real))) return true;
    }
  }
  return false;
}

async function widgetCopy(session: string, raw: string): Promise<Media | null> {
  const path = (await keepWidget(session, raw)) ?? keptPath(session, raw);
  const st = await stat(path).catch(() => null);
  const type = TYPES[extname(raw).toLowerCase()];
  return st?.isFile() && type ? { path, type, size: st.size } : null;
}

/** Whether a session's answers name the path; remembered a few minutes (a video asks many ranges). */
const seen = new Map<string, number>();
async function named(session: string, raw: string, real: string) {
  const key = `${session}\n${real}`;
  if ((seen.get(key) ?? 0) > Date.now()) return true;
  const texts = await answersOf(session).catch(() => [] as string[]);
  for (const t of texts) {
    for (const p of namedPaths(t)) {
      if (p !== raw && p !== real && (await realpath(p).catch(() => null)) !== real) continue;
      if (seen.size > 2000) seen.clear();
      seen.set(key, Date.now() + 5 * 60_000);
      return true;
    }
  }
  return false;
}

async function mentionedCopy(raw: string, real: string, type: string, session: string): Promise<Media | null> {
  if (!real.startsWith(HOME + sep)) return null;
  const st = await stat(real);
  if (!st.isFile() || st.size > MAX_COPY) return null;
  if (!(await named(session, raw, real))) return null;
  const name = (real.split("/").pop() ?? "datei").replace(/[^\w.\- äöüÄÖÜß()]+/g, "_").slice(-120);
  const hash = createHash("sha256").update(`${real}\0${st.size}\0${st.mtimeMs}`).digest("hex").slice(0, 16);
  const path = join(COPIES, `${hash}-${name}`);
  const have = await stat(path).catch(() => null);
  if (!have || have.size !== st.size) {
    await mkdir(COPIES, { recursive: true });
    const tmp = `${path}.${randomUUID().slice(0, 8)}.part`;
    try {
      await copyFile(real, tmp);
      await rename(tmp, path);
    } catch {
      await rm(tmp, { force: true });
      return null;
    }
  }
  return { path, type, size: st.size };
}

/** Where a file Alex attaches in Jeff lands, any size, streamed to disk: inside Hermes' cache, so Jeff
 *  (Hermes, same machine) reads it by path and the chat can show it through /api/media. */
export const UPLOADS = join(HOME, ".hermes/cache/jeff-uploads");
/** A sent file as a file: what joins a running turn goes by its path, only a message of its own can carry a picture. */
export async function keepUpload(f: { name: string; data: string; path?: string; size?: number }): Promise<{ name: string; path?: string; size?: number }> {
  if (f.path) return f;
  await mkdir(UPLOADS, { recursive: true });
  const name = f.name.replace(/[^\w.\- äöüÄÖÜß()]+/g, "_").replace(/^\.+/, "") || "Bild.jpg";
  const bytes = Buffer.from(f.data, "base64");
  const path = join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}-${name}`);
  await writeFile(path, bytes);
  return { name, path, size: bytes.length };
}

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
    const q = req.query.get("path") ?? "";
    const f = await resolveMedia(q, req.query.get("session"));
    if (!f) throw new HttpError(404, "not available");
    const headers: Record<string, string | number> = { "Content-Type": f.type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" };
    // Inline (the document viewer reads it in place) unless asked for the download or never safe inline.
    const name = f.path.startsWith(WIDGETS + sep) ? (q.split("/").pop() ?? "widget.html") : (f.path.split("/").pop() ?? "datei").replace(f.path.startsWith(COPIES + sep) ? /^[0-9a-f]{16}-/ : /^$/, "");
    const dl = req.query.has("download") || DOWNLOAD_ONLY.test(f.type);
    headers["Content-Disposition"] = `${dl ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
    // Sandboxed like a foreign page; not a PDF, whose viewer Chromium refuses in a sandboxed document.
    if (!dl && f.type !== "application/pdf") headers["Content-Security-Policy"] = "sandbox";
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
