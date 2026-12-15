// Buzz's Blossom store takes H.264 video and AAC audio only (415 "unsupported media codec" otherwise).
// iPhone videos are often HEVC, voice notes Opus/WebM. Before a video or audio file goes up, ffprobe
// looks at its codecs; what does not fit is converted with ffmpeg: video to H.264/AAC in .mp4, pure
// audio to AAC in .m4a. Files that already fit stay byte-identical. ffmpeg runs as a child process
// with an argument array (never a shell string), in its own temp dir that is always removed.
//
// Buzz also has a size limit: Cloudflare in front of the relay refuses request bodies over 100 MiB (413;
// the relay's own BUZZ_MAX_VIDEO_BYTES default is 500 MB). A bigger video is made smaller in the same
// ffmpeg run: at most 1080p, H.264 at a bitrate from its length, AAC 128k. Too long for any sensible
// bitrate: a German message instead.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/** Codec conversion of a file that fits; the same budget as the upload to Buzz. */
const TIMEOUT = 10 * 60_000;
/** Making a long video smaller (all attempts together). */
const SHRINK_TIMEOUT = 30 * 60_000;
/** What Buzz takes: Cloudflare's 100 MiB body limit in front of the relay (measured 15 Dec 2026). */
export const BUZZ_MAX_BYTES = 100 * 1024 * 1024;
/** Target for a made-smaller video: 95 % of the limit, room for the container and bitrate wobble. */
export const BUZZ_TARGET_BYTES = Math.floor(BUZZ_MAX_BYTES * 0.95);
const AUDIO_KBPS = 128;
/** Below this the picture is mush; the video is too long for Buzz then. */
const MIN_VIDEO_KBPS = 300;
/** Under this a 1080p picture looks worse than a 720p one at the same bitrate. */
const HD_MIN_KBPS = 2000;
/** Homebrew's place on mini1; launchd's PATH often lacks it. */
const FALLBACK_DIRS = ["/opt/homebrew/bin", "/usr/local/bin"];

export type Media = { data: Buffer; type: string; name: string };

/** A message for Alex (German), not a raw tool error. */
export class MediaError extends Error {}

export const isAV = (type: string) => /^(video|audio)\//i.test(type);

/** ffmpeg/ffprobe from PATH, then the Homebrew dirs. Null when not installed. */
export function findTool(tool: "ffmpeg" | "ffprobe"): string | null {
  const dirs = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...FALLBACK_DIRS];
  for (const d of dirs) {
    const p = join(d, tool);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

function run(bin: string, args: string[], timeout = TIMEOUT): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (b) => (out += b));
    p.stderr.on("data", (b) => (err = (err + b).slice(-2000)));
    const timer = setTimeout(() => p.kill("SIGKILL"), timeout);
    p.on("error", (e) => (clearTimeout(timer), reject(e)));
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(signal === "SIGKILL" ? "timeout" : err.trim().split("\n").slice(-3).join(" ") || `exit ${code}`));
    });
  });
}

type Stream = { codec_type?: string; codec_name?: string; disposition?: { attached_pic?: number } };
export type Probe = { video: string[]; audio: string[]; format: string; duration: number };

export async function probe(file: string, ffprobe = findTool("ffprobe")): Promise<Probe> {
  if (!ffprobe) throw new MediaError("ffprobe fehlt");
  const j = JSON.parse(await run(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name:stream_disposition=attached_pic:format=format_name,duration", "-of", "json", file], 60_000)) as {
    streams?: Stream[];
    format?: { format_name?: string; duration?: string };
  };
  const s = j.streams ?? [];
  return {
    // Cover art in an audio file is a "video" stream too; it does not make the file a video.
    video: s.filter((x) => x.codec_type === "video" && !x.disposition?.attached_pic).map((x) => x.codec_name ?? "?"),
    audio: s.filter((x) => x.codec_type === "audio").map((x) => x.codec_name ?? "?"),
    format: j.format?.format_name ?? "",
    duration: Number(j.format?.duration) || 0,
  };
}

const rename = (name: string, ext: string) => (name.replace(/\.[a-z0-9]{1,8}$/i, "") || "datei") + ext;
const mb = (n: number) => `${Math.round(n / 1_000_000)} MB`;
const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(".", ",")} GB` : mb(n));
const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;
const tooLong = (name: string, duration: number, bytes: number, target: number) =>
  new MediaError(`${name}: Video zu lang für Buzz (${minutes(duration)}, ${size(bytes)}; auch verkleinert über ${mb(target)}). Bitte kürzen oder als Link teilen.`);

/** A file on disk; `path` is owned by the caller. */
export type MediaFile = { path: string; type: string; name: string };
export type Opts = {
  /** After Buzz refused a fitting file (e.g. for its .mov container): copy the streams into .mp4. */
  remux?: boolean;
  /** ffmpeg budget; default 10 min, 30 min when the video has to be made smaller. */
  timeout?: number;
  /** Largest file Buzz should get (default BUZZ_TARGET_BYTES). Tests set it small. */
  target?: number;
};

/**
 * The file as Buzz takes it. Not video/audio, or already H.264/AAC and small enough: the same object back.
 * Otherwise a new file inside `workDir` (the caller removes it). Throws MediaError with a German message
 * when ffmpeg is missing for a too-big video, the video is too long, or the conversion fails.
 */
export async function prepareFile(m: MediaFile, workDir: string, opts: Opts = {}): Promise<MediaFile> {
  if (!isAV(m.type)) return m;
  const target = opts.target ?? BUZZ_TARGET_BYTES;
  const bytes = (await stat(m.path)).size;
  const ffprobe = findTool("ffprobe");
  const ffmpeg = findTool("ffmpeg");
  // Without the tools Jeff cannot tell; the file goes up as it is and a 415 is explained (see routes.ts upload).
  if (!ffprobe || !ffmpeg) {
    if (bytes > target) throw new MediaError(`${m.name} ist zu groß für Buzz (${size(bytes)}, höchstens ${mb(target)}); verkleinern geht nicht: ffmpeg fehlt auf dem Server.`);
    return m;
  }
  let p: Probe;
  try {
    p = await probe(m.path, ffprobe);
  } catch {
    throw new MediaError(`${m.name} lässt sich nicht als Video oder Audio lesen; Buzz nimmt nur H.264-Video und AAC-Audio an.`);
  }
  const video = p.video.length > 0;
  if (!video && !p.audio.length) throw new MediaError(`${m.name} enthält weder Video noch Ton.`);
  const vOk = p.video.every((c) => c === "h264");
  const aOk = p.audio.every((c) => c === "aac");
  if (bytes > target) {
    if (!video) throw new MediaError(`${m.name} ist zu groß für Buzz (${size(bytes)}, höchstens ${mb(target)}).`);
    return shrink(m, p, bytes, target, ffmpeg, workDir, opts.timeout ?? SHRINK_TIMEOUT);
  }
  if (vOk && aOk && !opts.remux) return m;

  const ext = video ? ".mp4" : ".m4a";
  const out = join(workDir, "out" + ext);
  const args = ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", m.path];
  if (video) {
    args.push("-map", "0:v:0", "-map", "0:a:0?");
    // libx264 with yuv420p needs even width and height.
    args.push(...(vOk ? ["-c:v", "copy"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "23", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]));
    args.push("-tag:v", "avc1");
  } else {
    args.push("-map", "0:a:0", "-vn");
  }
  args.push(...(aOk ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]), "-sn", "-dn", "-movflags", "+faststart", out);
  await ffmpegRun(ffmpeg, args, m.name, opts.timeout ?? TIMEOUT);
  // A converted file can come out bigger than the original (rare); then it gets made smaller as well.
  if ((await stat(out)).size > target && video) return shrink(m, p, bytes, target, ffmpeg, workDir, SHRINK_TIMEOUT);
  return { path: out, type: video ? "video/mp4" : "audio/mp4", name: rename(m.name, ext) };
}

async function ffmpegRun(ffmpeg: string, args: string[], name: string, timeout: number, budget = timeout) {
  try {
    await run(ffmpeg, args, timeout);
  } catch (e: any) {
    throw new MediaError(
      e?.message === "timeout"
        ? `${name} ließ sich nicht rechtzeitig in H.264/AAC umwandeln (über ${Math.round(budget / 60_000)} Minuten).`
        : `${name} ließ sich nicht in H.264/AAC umwandeln, das braucht Buzz (${String(e?.message ?? e).slice(0, 200)}).`,
    );
  }
}

/** Short side at most `h` (portrait videos too), never upscaled, even width and height for yuv420p. */
const scaleTo = (h: number) => `scale='if(gte(iw,ih),-2,trunc(min(iw,${h})/2)*2)':'if(gte(iw,ih),trunc(min(ih,${h})/2)*2,-2)'`;

/** Codec conversion and making smaller in one ffmpeg run: a bitrate from the length, at most 1080p.
 *  Still too big: once more at 80 % and 720p. Too long for MIN_VIDEO_KBPS: tooLong. */
async function shrink(m: MediaFile, p: Probe, bytes: number, target: number, ffmpeg: string, workDir: string, timeout: number): Promise<MediaFile> {
  const d = p.duration;
  if (!(d > 0)) throw new MediaError(`${m.name} ist zu groß für Buzz (${size(bytes)}, höchstens ${mb(target)}), und seine Länge lässt sich nicht lesen.`);
  const audio = p.audio.length ? AUDIO_KBPS : 0;
  let kbps = Math.floor((target * 8) / d / 1000 - audio);
  if (kbps < MIN_VIDEO_KBPS) throw tooLong(m.name, d, bytes, target);
  const out = join(workDir, "small.mp4");
  const until = Date.now() + timeout;
  for (let attempt = 0; attempt < 2; attempt++) {
    const height = attempt === 0 && kbps >= HD_MIN_KBPS ? 1080 : 720;
    const args = ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", m.path, "-map", "0:v:0", "-map", "0:a:0?"];
    // maxrate = bitrate keeps the average at or below it (VBV), so the size is predictable in one pass.
    args.push("-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-vf", scaleTo(height), "-b:v", `${kbps}k`, "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`, "-tag:v", "avc1");
    if (audio) args.push("-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`);
    args.push("-sn", "-dn", "-movflags", "+faststart", out);
    await ffmpegRun(ffmpeg, args, m.name, Math.max(1, until - Date.now()), timeout);
    if ((await stat(out)).size <= target) return { path: out, type: "video/mp4", name: rename(m.name, ".mp4") };
    kbps = Math.floor(kbps * 0.8);
    if (kbps < MIN_VIDEO_KBPS) break;
  }
  throw tooLong(m.name, d, bytes, target);
}

/** Buffer in, Buffer out (prepareFile in its own temp dir that is always removed). Same object when nothing changes. */
export async function forBuzz(m: Media, opts: Opts = {}): Promise<Media> {
  if (!isAV(m.type)) return m;
  const dir = await mkdtemp(join(tmpdir(), "jeff-media-"));
  try {
    const src = join(dir, "in");
    await writeFile(src, m.data);
    const r = await prepareFile({ path: src, type: m.type, name: m.name }, dir, opts);
    if (r.path === src) return m;
    return { data: await readFile(r.path), type: r.type, name: r.name };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
