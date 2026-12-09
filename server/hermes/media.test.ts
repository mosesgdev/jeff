// /api/media serves attachments only from Hermes' cache: no way out by "..", symlinks or key files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "jeff-media-")));
process.env.HOME = home;
const up = join(home, ".hermes/cache/jeff-uploads");
mkdirSync(up, { recursive: true });
mkdirSync(join(home, ".ssh"));
writeFileSync(join(up, "a.png"), "png");
writeFileSync(join(up, "b.pdf"), "pdf");
writeFileSync(join(home, ".ssh/id_rsa"), "key");
writeFileSync(join(home, "secret.pdf"), "x");
symlinkSync(join(home, "secret.pdf"), join(up, "link.pdf"));
const { resolveMedia, UPLOADS } = await import("./media.ts");

test("uploads are served with their type", async () => {
  assert.equal(UPLOADS, up);
  assert.equal((await resolveMedia(join(up, "a.png")))?.type, "image/png");
  assert.equal((await resolveMedia(join(up, "b.pdf")))?.type, "application/pdf");
});

test("nothing outside the cache: .., symlinks, relative paths, key files", async () => {
  assert.equal(await resolveMedia(`${up}/../../../secret.pdf`), null);
  assert.equal(await resolveMedia(`${up}/../../../.ssh/id_rsa`), null);
  assert.equal(await resolveMedia(join(up, "link.pdf")), null);
  assert.equal(await resolveMedia("secret.pdf"), null);
  assert.equal(await resolveMedia(join(up, "missing.pdf")), null);
});
