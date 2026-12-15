// Buzz takes H.264 video and AAC audio only. The test files are made with ffmpeg here; without ffmpeg the
// conversion tests are skipped (the pass-through ones still run).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { findTool, forBuzz, MediaError, probe } from "./transcode.ts";
import { saveBody } from "./routes.ts";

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

// Making smaller: the target is set small (1.5 MB) so the fixtures stay quick to make and to convert.

/** Noisy test picture (hard to compress) and tone, `secs` long, as H.264/AAC. */
function noisy(file: string, size: string, secs: number): Buffer {
  const out = join(dir, file);
  const r = spawnSync(ffmpeg!, ["-hide_banner", "-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=24:duration=${secs},noise=alls=60:allf=t`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${secs}`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out]);
  assert.equal(r.status, 0, String(r.stderr));
  return readFileSync(out);
}

/** A fresh TMPDIR for one test, so leftover temp files show. */
function freshTmp() {
  const t = join(dir, "tmp-" + Math.random().toString(36).slice(2));
  mkdirSync(t);
  const before = process.env.TMPDIR;
  process.env.TMPDIR = t;
  return { dir: t, restore: () => (before === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = before)) };
}

test("too big video: made smaller than the target, at most 1080p, H.264/AAC, no temp files left", { skip }, async () => {
  const target = 1_500_000;
  const data = noisy("big.mp4", "2560x1440", 4);
  assert.ok(data.length > target, `fixture only ${data.length} bytes`);
  const tmp = freshTmp();
  try {
    const r = await forBuzz({ data, type: "video/mp4", name: "Groß.mov" }, { target });
    assert.ok(r.data.length <= target, `${r.data.length} > ${target}`);
    assert.equal(r.type, "video/mp4");
    assert.equal(r.name, "Groß.mp4");
    const f = join(dir, "small-check.mp4");
    writeFileSync(f, r.data);
    const p = await probe(f);
    assert.deepEqual([p.video, p.audio], [["h264"], ["aac"]]);
    const [w, h] = spawnSync(findTool("ffprobe")!, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim().split(",").map(Number);
    assert.ok(h <= 1080 && w <= 1920, `${w}x${h}`);
    assert.ok(Math.abs(w / h - 16 / 9) < 0.02, `aspect ${w}x${h}`);
    assert.ok(p.duration > 3.5, `duration ${p.duration}`);
    assert.deepEqual(readdirSync(tmp.dir), []);
  } finally {
    tmp.restore();
  }
});

test("too long video: German message with name, length and size; no temp files left", { skip }, async () => {
  const data = noisy("long.mp4", "320x180", 30);
  const tmp = freshTmp();
  try {
    await assert.rejects(forBuzz({ data, type: "video/mp4", name: "Rundgang.mp4" }, { target: 200_000 }), (e: Error) => {
      assert.ok(e instanceof MediaError);
      assert.match(e.message, /^Rundgang\.mp4: Video zu lang für Buzz \(1 min, \d+ MB; auch verkleinert über 0 MB\)\. Bitte kürzen oder als Link teilen\.$/);
      return true;
    });
    assert.deepEqual(readdirSync(tmp.dir), []);
  } finally {
    tmp.restore();
  }
});

test("small fitting video stays byte-identical under a small target", { skip }, async () => {
  const data = make("fits.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
  assert.ok(data.length < 1_000_000);
  const m = { data, type: "video/mp4", name: "fits.mp4" };
  const r = await forBuzz(m, { target: 1_000_000 });
  assert.equal(r, m);
  assert.ok(r.data.equals(readFileSync(join(dir, "fits.mp4"))));
});

test("too big audio: German message, not a silent pass", { skip }, async () => {
  const data = make("big.m4a", ["-c:a", "aac"], false);
  await assert.rejects(forBuzz({ data, type: "audio/mp4", name: "Ton.m4a" }, { target: 100 }), (e: Error) => e instanceof MediaError && /Ton\.m4a ist zu groß für Buzz/.test(e.message));
});

test("saveBody streams to a file and stops at the limit with 413", async () => {
  async function* chunks(n: number, size: number) {
    for (let i = 0; i < n; i++) yield Buffer.alloc(size, i);
  }
  const f = join(dir, "body");
  assert.equal(await saveBody(chunks(4, 1000), f, 5000, "zu groß"), 4000);
  assert.equal(readFileSync(f).length, 4000);
  await assert.rejects(saveBody(chunks(6, 1000), join(dir, "body2"), 5000, "zu groß"), (e: any) => e.status === 413 && e.message === "zu groß");
});
