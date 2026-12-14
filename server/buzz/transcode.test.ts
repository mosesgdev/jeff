// Buzz takes H.264 video and AAC audio only. The test files are made with ffmpeg here; without ffmpeg the
// conversion tests are skipped (the pass-through ones still run).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { findTool, forBuzz, MediaError, probe } from "./transcode.ts";

const ffmpeg = findTool("ffmpeg");
const skip = !ffmpeg || !findTool("ffprobe") ? "ffmpeg/ffprobe not installed" : false;
const dir = mkdtempSync(join(tmpdir(), "jeff-transcode-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const encoders = skip ? "" : spawnSync(ffmpeg!, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout;
const has = (enc: string) => new RegExp(`\\s${enc}\\s`).test(encoders);

/** One second of test picture and tone, encoded as asked. */
function make(file: string, args: string[], video = true): Buffer {
  const out = join(dir, file);
  const inputs = [...(video ? ["-f", "lavfi", "-i", "testsrc=size=322x182:rate=15:duration=1"] : []), "-f", "lavfi", "-i", "sine=frequency=440:duration=1"];
  const r = spawnSync(ffmpeg!, ["-hide_banner", "-v", "error", "-y", ...inputs, ...args, "-shortest", out]);
  assert.equal(r.status, 0, String(r.stderr));
  return readFileSync(out);
}

async function codecs(data: Buffer) {
  const f = join(dir, "check-" + Math.random().toString(36).slice(2));
  writeFileSync(f, data);
  return probe(f);
}

test("not video or audio: untouched", async () => {
  const m = { data: Buffer.from("%PDF-1.4"), type: "application/pdf", name: "a.pdf" };
  assert.equal(await forBuzz(m), m);
});

test("HEVC video in .mov becomes H.264/AAC .mp4", { skip: skip || (!has("libx265") && !has("hevc_videotoolbox") ? "no HEVC encoder" : false) }, async () => {
  const data = make("hevc.mov", ["-c:v", has("libx265") ? "libx265" : "hevc_videotoolbox", "-tag:v", "hvc1", "-c:a", "aac"]);
  assert.deepEqual((await codecs(data)).video, ["hevc"]);
  const r = await forBuzz({ data, type: "video/quicktime", name: "IMG_0001.MOV" });
  assert.equal(r.type, "video/mp4");
  assert.equal(r.name, "IMG_0001.mp4");
  const p = await codecs(r.data);
  assert.deepEqual(p.video, ["h264"]);
  assert.deepEqual(p.audio, ["aac"]);
});

test("VP9/Opus WebM becomes H.264/AAC .mp4", { skip: skip || (!has("libvpx-vp9") || !has("libopus") ? "no VP9/Opus encoder" : false) }, async () => {
  const data = make("vp9.webm", ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-c:a", "libopus"]);
  const r = await forBuzz({ data, type: "video/webm", name: "Aufnahme.webm" });
  assert.equal(r.type, "video/mp4");
  assert.equal(r.name, "Aufnahme.mp4");
  const p = await codecs(r.data);
  assert.deepEqual(p.video, ["h264"]);
  assert.deepEqual(p.audio, ["aac"]);
});

test("Opus voice note becomes AAC .m4a", { skip: skip || (!has("libopus") ? "no Opus encoder" : false) }, async () => {
  const data = make("voice.ogg", ["-c:a", "libopus"], false);
  const r = await forBuzz({ data, type: "audio/ogg", name: "Sprachnachricht.ogg" });
  assert.equal(r.type, "audio/mp4");
  assert.equal(r.name, "Sprachnachricht.m4a");
  const p = await codecs(r.data);
  assert.deepEqual(p.video, []);
  assert.deepEqual(p.audio, ["aac"]);
});

test("H.264/AAC .mp4 stays byte-identical", { skip }, async () => {
  const data = make("ok.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
  const m = { data, type: "video/mp4", name: "ok.mp4" };
  const r = await forBuzz(m);
  assert.equal(r, m);
  assert.ok(r.data.equals(readFileSync(join(dir, "ok.mp4"))));
});

test("AAC .m4a stays byte-identical", { skip }, async () => {
  const data = make("ok.m4a", ["-c:a", "aac"], false);
  const m = { data, type: "audio/mp4", name: "ok.m4a" };
  assert.equal(await forBuzz(m), m);
});

test("remux: fitting .mov goes into .mp4 without re-encoding", { skip }, async () => {
  const data = make("ok.mov", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
  const m = { data, type: "video/quicktime", name: "clip.mov" };
  assert.equal(await forBuzz(m), m);
  const r = await forBuzz(m, { remux: true });
  assert.equal(r.type, "video/mp4");
  assert.equal(r.name, "clip.mp4");
  const p = await codecs(r.data);
  assert.deepEqual([p.video, p.audio], [["h264"], ["aac"]]);
});

test("not a real video: German error, not a raw ffmpeg message", { skip }, async () => {
  await assert.rejects(forBuzz({ data: Buffer.from("kein video"), type: "video/mp4", name: "kaputt.mp4" }), (e: Error) => e instanceof MediaError && /kaputt\.mp4/.test(e.message) && /H\.264/.test(e.message));
});

test("ffmpeg timeout: German error", { skip: skip || (!has("libx265") ? "no libx265" : false) }, async () => {
  const data = make("slow.mov", ["-c:v", "libx265", "-c:a", "aac"]);
  await assert.rejects(forBuzz({ data, type: "video/quicktime", name: "lang.mov" }, { timeout: 1 }), (e: Error) => e instanceof MediaError && /rechtzeitig/.test(e.message));
});
