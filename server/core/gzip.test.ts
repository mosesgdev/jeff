// Large JSON answers and the browser's live stream go out gzipped (docs/perf.md); small answers, clients that
// don't ask for gzip, and native apps reading the live stream get plain text.
import { createServer, request, type IncomingMessage } from "node:http";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import { json } from "./http.ts";
import { attachLive, publish } from "./live.ts";

const big = { rows: Array.from({ length: 400 }, (_, i) => ({ id: i, text: "Eine Zeile, die sich oft wiederholt." })) };
const server = createServer((req, res) => {
  if (req.url === "/big") return json(res, 200, big);
  if (req.url === "/small") return json(res, 200, { ok: true });
  attachLive(res, req);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;

function get(path: string, headers: Record<string, string>, until?: (body: Buffer) => boolean) {
  return new Promise<{ res: IncomingMessage; body: Buffer }>((ok, bad) => {
    const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => {
        chunks.push(c);
        if (until?.(Buffer.concat(chunks))) (req.destroy(), ok({ res, body: Buffer.concat(chunks) }));
      });
      res.on("end", () => ok({ res, body: Buffer.concat(chunks) }));
    });
    req.on("error", (e) => (until ? null : bad(e)));
    req.end();
  });
}

test("a large JSON answer is gzipped when asked, plain otherwise", async () => {
  const z = await get("/big", { "accept-encoding": "gzip, deflate" });
  assert.equal(z.res.headers["content-encoding"], "gzip");
  assert.deepEqual(JSON.parse(gunzipSync(z.body).toString()), big);
  assert.ok(z.body.length < JSON.stringify(big).length / 5);
  const p = await get("/big", {});
  assert.equal(p.res.headers["content-encoding"], undefined);
  assert.deepEqual(JSON.parse(p.body.toString()), big);
  const s = await get("/small", { "accept-encoding": "gzip" });
  assert.equal(s.res.headers["content-encoding"], undefined);
});

test("the live stream is gzipped for a browser and every event arrives at once", async () => {
  const unpack = (b: Buffer) => {
    try {
      return gunzipSync(b, { finishFlush: 2 /* Z_SYNC_FLUSH */ }).toString();
    } catch {
      return "";
    }
  };
  setTimeout(() => publish({ t: "test.event", n: 1 }), 50);
  const r = await get("/live", { "accept-encoding": "gzip", "sec-fetch-mode": "cors" }, (b) => unpack(b).includes("test.event"));
  assert.equal(r.res.headers["content-encoding"], "gzip");
  assert.match(unpack(r.body), /"t":"hello"/);
});

test("a native app (no Sec-Fetch headers) reads the live stream as plain text", async () => {
  const r = await get("/live", { "accept-encoding": "gzip" }, (b) => b.toString().includes('"t":"hello"'));
  assert.equal(r.res.headers["content-encoding"], undefined);
  server.close();
  server.closeAllConnections();
});
