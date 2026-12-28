// Dictation written down here on mini1: whisper.cpp, no key, nothing leaves the machine.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpError } from "../core/http.ts";
import { RATE, split, thin, voiced, wav } from "./split.ts";

const run = (cmd: string, args: string[], timeout = 300_000) => promisify(execFile)(cmd, args, { timeout, maxBuffer: 16 << 20 });
const BIN = "/opt/homebrew/bin";
const WHISPER_MODEL = process.env.JEFF_WHISPER_MODEL ?? join(homedir(), "tools/whisper-models/ggml-large-v3-turbo-q5_0.bin");

/** whisper.cpp wants 16 kHz mono WAV: ffmpeg converts, whisper-cli writes the text, a long recording in pieces (split.ts). */
export async function transcribeLocal(audio: Buffer, lang: string) {
  const dir = await mkdtemp(join(tmpdir(), "jeff-diktat-"));
  let round = 0;
  /** The text of each piece, all in one run (the model loads once). A silent piece is "" (whisper invents words there). */
  const write = async (pieces: Int16Array[]) => {
    const n = round++;
    const jobs = pieces.map((p, i) => ({ p, file: join(dir, `${n}-${i}.wav`) })).filter((j) => voiced(j.p) > 0.1);
    await Promise.all(jobs.map((j) => writeFile(j.file, wav(j.p))));
    if (jobs.length) await run(`${BIN}/whisper-cli`, ["-m", WHISPER_MODEL, "-l", lang, "-nt", "-np", "-otxt", ...jobs.map((j) => j.file)], 120_000 + jobs.length * 20_000);
    const texts = new Map(await Promise.all(jobs.map(async (j) => [j.p, (await readFile(`${j.file}.txt`, "utf8")).replace(/\s+/g, " ").trim()] as const)));
    return pieces.map((p) => texts.get(p) ?? "");
  };
  try {
    await writeFile(join(dir, "in"), audio);
    await run(`${BIN}/ffmpeg`, ["-hide_banner", "-loglevel", "error", "-i", join(dir, "in"), "-ar", String(RATE), "-ac", "1", "-f", "s16le", join(dir, "pcm")]);
    const raw = await readFile(join(dir, "pcm"));
    const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~1)));
    const pieces = split(pcm);
    const texts = await write(pieces);
    // Too few words for the time spoken: once more in finer pieces, kept when they say more.
    const again = pieces.flatMap((p, i) => (thin(texts[i], voiced(p)) ? [{ i, fine: split(p, 3, 9) }] : []));
    if (again.length) {
      const fine = await write(again.flatMap((a) => a.fine));
      for (const a of again) {
        const t = fine.splice(0, a.fine.length).filter(Boolean).join(" ");
        if (t.length > texts[a.i].length) texts[a.i] = t;
      }
    }
    return texts.filter(Boolean).join(" ");
  } catch (e) {
    throw new HttpError(500, `Diktat lokal fehlgeschlagen: ${(e as Error).message.split("\n")[0]}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
