// Buzz media for the pages: GET /api/buzz/media?u=<relay media URL>. The relay's /media/<sha256>.<ext>
// answers 401 to anonymous reads, and an <img> or <video> cannot sign. Jeff fetches the file as
// itself (NIP-98 GET, falling back to a Blossom kind-24242 "get" token, the same order the predecessor uses)
// and keeps the bytes content-addressed in data/buzz-media, so each file crosses the network once.
// Only URLs on a configured community's own host are fetched. Byte ranges are served: WebKit
// plays <video> only from a server that answers Range requests.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rename, stat, unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ServerResponse } from "node:http";
import { HttpError, route, type Req } from "../core/http.ts";
import { dataPath } from "../core/config.ts";
import { now } from "./relay.ts";
import { allCommunities } from "./index.ts";

/** `<sha256>.<ext>` on the relay's /media/ path. */
export const MEDIA_URL = /^https:\/\/([\w.-]+(?::\d+)?)\/media\/([0-9a-f]{64})\.([a-z0-9]{1,8})$/i;
const MAX = 500 * 1024 * 1024;
const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", heic: "image/heic", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", opus: "audio/ogg",
  pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8", json: "text/plain; charset=utf-8",
};
/** Shown in the page as they are; everything else (html, zip, docx …) is offered as a download, never rendered. */
const INLINE = /^(image\/(?!svg)|video\/|audio\/|application\/pdf|text\/plain)/;
const inflight = new Map<string, Promise<void>>();

const relayHost = (relay: string) => new URL(relay.replace(/^ws/, "http")).host;

async function download(c: ReturnType<typeof allCommunities>[number], url: string, hash: string, path: string) {
  const t = now();
  const nip98 = c.relay.sign({ kind: 27235, created_at: t, content: "", tags: [["u", url], ["method", "GET"]] });
  const blossom = c.relay.sign({ kind: 24242, created_at: t, content: "Get media", tags: [["t", "get"], ["x", hash], ["expiration", String(t + 300)]] });
  let last = "";
  for (const auth of [nip98, blossom]) {
    const r = await fetch(url, { headers: { Authorization: "Nostr " + Buffer.from(JSON.stringify(auth)).toString("base64") }, signal: AbortSignal.timeout(10 * 60_000) });
    if (!r.ok || !r.body) {
      last = `relay ${r.status}`;
      await r.body?.cancel();
      continue;
    }
    const tmp = `${path}.${randomUUID()}.tmp`;
    const h = createHash("sha256");
    let size = 0;
    try {
      const src = Readable.fromWeb(r.body as any);
      src.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX) src.destroy(new Error("too large"));
        else h.update(chunk);
      });
      await pipeline(src, createWriteStream(tmp, { mode: 0o600 }));
      // Content-addressed: only bytes that hash to the name are kept, so a wrong answer never sticks.
      if (h.digest("hex") !== hash) throw new Error("hash mismatch");
      await rename(tmp, path);
      return;
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }
  throw new Error(last || "relay refused");
}

async function serve(req: Req, res: ServerResponse, path: string, ext: string, name: string) {
  const { size } = await stat(path);
  const type = TYPES[ext] ?? "application/octet-stream";
  const inline = INLINE.test(type) && req.query.get("download") !== "1";
  const safe = name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || `file.${ext}`;
  const headers: Record<string, string> = {
    "Content-Type": inline ? type : "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safe}"`,
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (!m || (!m[1] && !m[2])) {
    res.writeHead(200, { ...headers, "Content-Length": String(size) });
    return void createReadStream(path).pipe(res);
  }
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
    return void res.end();
  }
  start = Math.max(0, start);
  res.writeHead(206, { ...headers, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${size}` });
  createReadStream(path, { start, end }).pipe(res);
}

export function buzzMediaRoutes() {
  route("GET", "/api/buzz/media", async (req, res) => {
    const url = req.query.get("u") ?? "";
    const f = MEDIA_URL.exec(url);
    if (!f) throw new HttpError(400, "not a Buzz media URL");
    const [, host, hash, rawExt] = f;
    const ext = rawExt.toLowerCase();
    const c = allCommunities().find((x) => relayHost(x.info.relay) === host.toLowerCase());
    if (!c) throw new HttpError(403, "not a Buzz relay Jeff knows");
    const file = `${hash.toLowerCase()}.${ext}`;
    const path = dataPath("buzz-media", file);
    if (!(await stat(path).then(() => true, () => false))) {
      let p = inflight.get(file);
      if (!p) {
        p = download(c, url, hash.toLowerCase(), path).finally(() => inflight.delete(file));
        inflight.set(file, p);
      }
      try {
        await p;
      } catch (e: any) {
        throw new HttpError(502, String(e?.message ?? e));
      }
    }
    await serve(req, res, path, ext, req.query.get("name") ?? file);
  });
}
