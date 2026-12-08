// Artifact files are served only from the allowed roots: outside, traversal, links out and key material
// are 403; a missing file inside is 404; HTML renders only in a CSP sandbox, never as Jeff's origin.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = realpathSync(mkdtempSync(join(tmpdir(), "jeff-art-")));
const data = join(base, "data");
const extra = join(base, "extra");
const outside = join(base, "outside");
for (const d of [join(data, "artifacts", "immo"), extra, outside]) mkdirSync(d, { recursive: true });
process.env.JEFF_DATA = data;
process.env.JEFF_MEDIA_ROOTS = extra;

writeFileSync(join(data, "artifacts", "immo", "angebot.pdf"), "%PDF-1.4 test");
writeFileSync(join(data, "artifacts", "immo", "seite.html"), "<h1>Hallo</h1><script>alert(1)</script>");
writeFileSync(join(data, "artifacts", "immo", ".env"), "SECRET=1");
writeFileSync(join(extra, "bild.png"), "png");
writeFileSync(join(outside, "geheim.pdf"), "%PDF secret");
symlinkSync(join(outside, "geheim.pdf"), join(data, "artifacts", "immo", "link.pdf"));
writeFileSync(join(data, "artifacts", "immo", "Angebot – Müller €.html"), "<p>x</p>");
symlinkSync(join(data, "artifacts"), join(base, "alias")); // like /tmp → /private/tmp

let server: Server;
let url = "";
before(async () => {
  const { dispatch } = await import("../core/http.ts");
  const { artifactRoutes } = await import("./artifacts.ts");
  const { mediaRoutes } = await import("./media.ts");
  artifactRoutes();
  mediaRoutes();
  server = createServer(async (req, res) => void ((await dispatch(req, res)) || (res.writeHead(404), res.end())));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const a = server.address();
  url = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});
after(() => {
  server?.close();
  rmSync(base, { recursive: true, force: true });
});

const get = (route: string, path: string, extra = "") => fetch(`${url}/api/artifacts/${route}?path=${encodeURIComponent(path)}${extra}`);

test("a file in the artifact folder is served, with its info", async () => {
  const r = await get("file", join(data, "artifacts", "immo", "angebot.pdf"));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  assert.equal(r.headers.get("content-disposition"), null);
  assert.equal(await r.text(), "%PDF-1.4 test");
  const i = await (await get("info", join(data, "artifacts", "immo", "angebot.pdf"))).json();
  assert.equal(i.size, 13);
  assert.equal(i.name, "angebot.pdf");
  assert.ok(i.mtime > 0);
});

test("a JEFF_MEDIA_ROOTS folder is a root too", async () => {
  assert.equal((await get("file", join(extra, "bild.png"))).status, 200);
});

test("outside every root is 403", async () => {
  assert.equal((await get("file", join(outside, "geheim.pdf"))).status, 403);
  assert.equal((await get("info", "/etc/hosts")).status, 403);
  assert.equal((await get("file", "relativ/angebot.pdf")).status, 403);
});

test("path traversal out of a root is 403, even when the target exists", async () => {
  assert.equal((await get("file", join(data, "artifacts", "immo", "..", "..", "..", "outside", "geheim.pdf"))).status, 403);
  assert.equal((await get("file", `${data}/artifacts/../../outside/geheim.pdf`)).status, 403);
  assert.equal((await get("file", `${data}/artifacts-evil/x.pdf`)).status, 403);
});

test("a link inside a root that points outside is 403", async () => {
  assert.equal((await get("file", join(data, "artifacts", "immo", "link.pdf"))).status, 403);
});

test("key material inside a root is 403", async () => {
  assert.equal((await get("file", join(data, "artifacts", "immo", ".env"))).status, 403);
});

test("a missing file inside a root is 404", async () => {
  assert.equal((await get("file", join(data, "artifacts", "immo", "fehlt.pdf"))).status, 404);
});

test("HTML renders inline for the browser pane, but only in a CSP sandbox (opaque origin)", async () => {
  const r = await get("file", join(data, "artifacts", "immo", "seite.html"));
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /^text\/html/);
  assert.equal(r.headers.get("content-disposition"), null);
  assert.equal(r.headers.get("content-security-policy"), "sandbox allow-scripts");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const d = await get("file", join(data, "artifacts", "immo", "seite.html"), "&download=1");
  assert.match(d.headers.get("content-disposition") ?? "", /^attachment/);
});

test("a PDF has no sandbox (the browser's viewer needs it unsandboxed)", async () => {
  const r = await get("file", join(data, "artifacts", "immo", "angebot.pdf"));
  assert.equal(r.headers.get("content-security-policy"), null);
});

test("/api/media uses the same roots", async () => {
  assert.equal((await fetch(`${url}/api/media?path=${encodeURIComponent(join(data, "artifacts", "immo", "angebot.pdf"))}`)).status, 200);
  assert.equal((await fetch(`${url}/api/media?path=${encodeURIComponent(join(outside, "geheim.pdf"))}`)).status, 404);
});

test("a file name outside Latin-1 downloads (ASCII fallback plus the real name)", async () => {
  const r = await get("file", join(data, "artifacts", "immo", "Angebot – Müller €.html"), "&download=1");
  assert.equal(r.status, 200);
  const d = r.headers.get("content-disposition") ?? "";
  assert.match(d, /filename="Angebot _ M_ller _\.html"/);
  assert.match(d, /filename\*=UTF-8''Angebot%20%E2%80%93%20M%C3%BCller%20%E2%82%AC\.html/);
});

test("a path through an alias whose real place is inside a root is served", async () => {
  assert.equal((await get("file", join(base, "alias", "immo", "angebot.pdf"))).status, 200);
  assert.equal((await get("file", join(base, "alias", "immo", "fehlt.pdf"))).status, 403);
});
