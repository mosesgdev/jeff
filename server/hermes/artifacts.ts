// Artifacts: files an agent made for Alex, shown in the chat as cards (::artifact{…}, web/src/lib/answer.ts)
// and opened in the pane beside the session. Same roots and checks as /api/media (media.ts), with 403 for
// a path outside them and 404 for a missing file, so a wrong path is told apart from a refused one.
//   GET /api/artifacts/info?path=      size, time, type, whether an office file can be previewed
//   GET /api/artifacts/file?path=      the file; &download=1 as a download. HTML and SVG are always a
//                                      download with a sandbox CSP: the pane reads HTML as text into a
//                                      sandboxed iframe (srcdoc, no same-origin), never as a page on Jeff.
//   GET /api/artifacts/preview?path=   docx/pptx/xlsx as PDF, converted by LibreOffice (soffice) when it is
//                                      installed; 501 otherwise, and the pane shows a file card.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { ServerResponse } from "node:http";
import { HttpError, route, type Req } from "../core/http.ts";
import { ARTIFACTS, checkMedia, disposition } from "./media.ts";

const OFFICE = /\.(docx|pptx|xlsx|doc|ppt|xls|odt|odp|ods)$/i;
const INLINE_NEVER = /^(text\/html|image\/svg)/;

let soffice: string | null | undefined;
/** LibreOffice's command line, if installed (env JEFF_SOFFICE, PATH, the app bundle). */
export function sofficePath(): string | null {
  if (soffice !== undefined) return soffice;
  const cands = [process.env.JEFF_SOFFICE, "/opt/homebrew/bin/soffice", "/usr/local/bin/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice", "/usr/bin/soffice", "/usr/bin/libreoffice"];
  soffice = cands.find((c) => !!c && existsSync(c)) ?? null;
  return soffice;
}

async function allowed(req: Req) {
  const f = await checkMedia(req.query.get("path") ?? "");
  if (!f.ok) throw new HttpError(f.status, f.status === 403 ? "Pfad nicht erlaubt" : "Datei nicht gefunden");
  return f;
}

function send(req: Req, res: ServerResponse, f: { path: string; type: string; size: number }, name = basename(f.path)) {
  const headers: Record<string, string | number> = { "Content-Type": f.type, "Accept-Ranges": "bytes", "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
  const attach = req.query.has("download") || INLINE_NEVER.test(f.type);
  if (attach) headers["Content-Disposition"] = disposition(name);
  if (INLINE_NEVER.test(f.type)) headers["Content-Security-Policy"] = "sandbox; default-src 'none'";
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

// One conversion at a time (LibreOffice is heavy and locks its profile); the same file waits for the running one.
const running = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();
const PREVIEWS = join(ARTIFACTS, ".previews");

function convert(path: string, key: string): Promise<string> {
  const out = join(PREVIEWS, `${key}.pdf`);
  // Converted before: no waiting behind another file's conversion.
  if (existsSync(out)) return Promise.resolve(out);
  const job = (queue = queue.catch(() => {}).then(async () => {
    if (existsSync(out)) return out;
    const bin = sofficePath();
    if (!bin) throw new HttpError(501, "Keine Vorschau: LibreOffice ist nicht installiert");
    const dir = await mkdtemp(join(tmpdir(), "jeff-soffice-"));
    try {
      await new Promise<void>((ok, fail) =>
        execFile(bin, [`-env:UserInstallation=file://${join(dir, "profile")}`, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, path], { timeout: 90_000 }, (e) => (e ? fail(e) : ok())),
      );
      const pdf = (await readdir(dir)).find((n) => n.endsWith(".pdf"));
      if (!pdf) throw new HttpError(502, "Die Umwandlung hat kein PDF ergeben");
      await mkdir(PREVIEWS, { recursive: true });
      await rename(join(dir, pdf), out);
      return out;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })) as Promise<string>;
  return job;
}

export function artifactRoutes() {
  route("GET", "/api/artifacts/info", async (req) => {
    const f = await allowed(req);
    return { path: f.path, name: basename(f.path), type: f.type, size: f.size, mtime: Math.round(f.mtime), preview: OFFICE.test(f.path) ? !!sofficePath() : undefined };
  });

  route("GET", "/api/artifacts/file", async (req, res) => {
    send(req, res, await allowed(req));
  });

  route("GET", "/api/artifacts/preview", async (req, res) => {
    const f = await allowed(req);
    if (!OFFICE.test(f.path)) throw new HttpError(400, "Nur Office-Dateien werden umgewandelt");
    // The cache key changes with the file, so a new version is converted again.
    const key = createHash("sha256").update(`${f.path}\n${f.size}\n${f.mtime}`).digest("hex").slice(0, 24);
    let p = running.get(key);
    if (!p) {
      p = convert(f.path, key).finally(() => running.delete(key));
      running.set(key, p);
    }
    const pdf = await p;
    const st = await stat(pdf);
    send(req, res, { path: pdf, type: "application/pdf", size: st.size }, basename(f.path).replace(/\.[^.]+$/, ".pdf"));
  });
}
