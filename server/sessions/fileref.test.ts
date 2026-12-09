import { test } from "node:test";
import assert from "node:assert/strict";
import { fileRef, sizeLabel, splitFileRefs } from "../../web/src/lib/fileref.ts";
import { cleanLine } from "./preview.ts";

const UP = "/Users/alex/.hermes/cache/jeff-uploads";

test("an old message: the annotation goes, the picture stays as a link", () => {
  const raw = `wieso dauert es immer ewigkeiten bis eine nachricht versendet ist?\n\n[Angehängte Datei: image.png · 0.1 MB → ${UP}/2026-12-09-0dd54cbb-image.png]`;
  const r = splitFileRefs(raw);
  assert.equal(r.text, "wieso dauert es immer ewigkeiten bis eine nachricht versendet ist?");
  assert.equal(r.files.length, 1);
  assert.equal(r.files[0].name, "image.png");
  assert.equal(r.files[0].image, true);
  assert.equal(r.files[0].url, `/api/media?path=${encodeURIComponent(`${UP}/2026-12-09-0dd54cbb-image.png`)}`);
  assert.ok(Math.abs(r.files[0].size! - 104858) < 2);
});

test("round trip: what fileRef writes, splitFileRefs reads (PDF, audio, names with spaces)", () => {
  const files = [
    { name: "Exposé Mai 2026.pdf", path: `${UP}/2026-12-09-aa-Exposé Mai 2026.pdf`, size: 2_500_000 },
    { name: "memo.m4a", path: `${UP}/2026-12-09-bb-memo.m4a`, size: 30_000_000 },
    { name: "ohne-groesse.txt", path: `${UP}/x-ohne-groesse.txt` },
  ];
  const r = splitFileRefs(`Bitte prüfen\n\n${files.map(fileRef).join("\n")}`);
  assert.equal(r.text, "Bitte prüfen");
  assert.deepEqual(r.files.map((f) => [f.name, f.path, f.image, !!f.url]), files.map((f) => [f.name, f.path, false, true]));
  assert.equal(r.files[2].size, undefined);
});

test("files only: the filler words go too", () => {
  const ref = fileRef({ name: "a.pdf", path: `${UP}/a.pdf`, size: 1000 });
  assert.equal(splitFileRefs(`Schau dir die angehängten Dateien an.\n\n${ref}`).text, "");
  assert.equal(splitFileRefs(`(siehe Anhang)\n\n${ref}`).text, "");
});

test("no link outside the upload folder or with ..", () => {
  const out = splitFileRefs("[Angehängte Datei: id_rsa → /Users/alex/.ssh/id_rsa]");
  assert.equal(out.text, "");
  assert.equal(out.files[0].url, undefined);
  assert.equal(splitFileRefs(`[Angehängte Datei: x → ${UP}/../../../.ssh/id_rsa]`).files[0].url, undefined);
});

test("text without annotations stays as it is", () => {
  const t = "Ein [Link](x) und\n\n\n[Angehängte Notiz] bleibt";
  assert.deepEqual(splitFileRefs(t), { text: t, files: [] });
});

test("previews never show the annotation", () => {
  assert.equal(cleanLine(`Schau mal [Angehängte Datei: a.png · 0.1 MB → ${UP}/a.png]`), "Schau mal");
});

test("size label", () => {
  assert.equal(sizeLabel(84 * 1024), "84 KB");
  assert.equal(sizeLabel(1.2 * 1048576), "1,2 MB");
  assert.equal(sizeLabel(25 * 1048576), "25 MB");
});
