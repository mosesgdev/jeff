// Buzz's Blossom store takes H.264 video and AAC audio only (415 "unsupported media codec" otherwise).
// iPhone videos are often HEVC, voice notes Opus/WebM. Before a video or audio file goes up, ffprobe
// looks at its codecs; what does not fit is converted with ffmpeg: video to H.264/AAC in .mp4, pure
// audio to AAC in .m4a. Files that already fit stay byte-identical. ffmpeg runs as a child process
// with an argument array (never a shell string), in its own temp dir that is always removed.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/** Large videos take a while; the same budget as the upload to Buzz. */
const TIMEOUT = 10 * 60_000;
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
export type Probe = { video: string[]; audio: string[]; format: string };

export async function probe(file: string, ffprobe = findTool("ffprobe")): Promise<Probe> {
  if (!ffprobe) throw new MediaError("ffprobe fehlt");
  const j = JSON.parse(await run(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name:stream_disposition=attached_pic:format=format_name", "-of", "json", file], 60_000)) as {
    streams?: Stream[];
    format?: { format_name?: string };
  };
  const s = j.streams ?? [];
  return {
    // Cover art in an audio file is a "video" stream too; it does not make the file a video.
    video: s.filter((x) => x.codec_type === "video" && !x.disposition?.attached_pic).map((x) => x.codec_name ?? "?"),
    audio: s.filter((x) => x.codec_type === "audio").map((x) => x.codec_name ?? "?"),
    format: j.format?.format_name ?? "",
  };
}

const rename = (name: string, ext: string) => (name.replace(/\.[a-z0-9]{1,8}$/i, "") || "datei") + ext;

/**
 * The file as Buzz takes it. Not video/audio, or already H.264/AAC: returned as it is (same Buffer).
 * `remux` (after Buzz refused a fitting file, e.g. for its .mov container): copy the streams into .mp4.
 * Throws MediaError with a German message when ffmpeg is missing or the conversion fails.
 */
export async function forBuzz(m: Media, opts: { remux?: boolean; timeout?: number } = {}): Promise<Media> {
  if (!isAV(m.type)) return m;
  const ffprobe = findTool("ffprobe");
  const ffmpeg = findTool("ffmpeg");
  // Without the tools Jeff cannot tell; the file goes up as it is and a 415 is explained (see index.ts upload).
  if (!ffprobe || !ffmpeg) return m;
  const dir = await mkdtemp(join(tmpdir(), "jeff-media-"));
  try {
    const src = join(dir, "in");
    await writeFile(src, m.data);
    let p: Probe;
    try {
      p = await probe(src, ffprobe);
    } catch {
      throw new MediaError(`${m.name} lässt sich nicht als Video oder Audio lesen; Buzz nimmt nur H.264-Video und AAC-Audio an.`);
    }
    const video = p.video.length > 0;
    if (!video && !p.audio.length) throw new MediaError(`${m.name} enthält weder Video noch Ton.`);
    const vOk = p.video.every((c) => c === "h264");
    const aOk = p.audio.every((c) => c === "aac");
    if (vOk && aOk && !opts.remux) return m;

    const ext = video ? ".mp4" : ".m4a";
    const out = join(dir, "out" + ext);
    const args = ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", src];
    if (video) {
      args.push("-map", "0:v:0", "-map", "0:a:0?");
      // libx264 with yuv420p needs even width and height.
      args.push(...(vOk ? ["-c:v", "copy"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "23", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]));
      args.push("-tag:v", "avc1");
    } else {
      args.push("-map", "0:a:0", "-vn");
    }
    args.push(...(aOk ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]), "-sn", "-dn", "-movflags", "+faststart", out);
    try {
      await run(ffmpeg, args, opts.timeout ?? TIMEOUT);
    } catch (e: any) {
      throw new MediaError(
        e?.message === "timeout"
          ? `${m.name} ließ sich nicht rechtzeitig in H.264/AAC umwandeln (über ${Math.round((opts.timeout ?? TIMEOUT) / 60_000)} Minuten).`
          : `${m.name} ließ sich nicht in H.264/AAC umwandeln, das braucht Buzz (${String(e?.message ?? e).slice(0, 200)}).`,
      );
    }
    return { data: await readFile(out), type: video ? "video/mp4" : "audio/mp4", name: rename(m.name, ext) };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
