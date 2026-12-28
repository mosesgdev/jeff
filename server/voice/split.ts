// Long dictation in pieces. Whisper reads 30 s at a time. Given a longer recording whole it cut words at every
// 30 s mark, kept the language of the first seconds for all of it (later English sentences were left out) and could
// loop on one phrase and drop the rest (28 Dec: 3:40 min came back as a third of its words). So the recording is cut in
// the quietest moment between 12 and 28 s after the last cut, and every piece gets its own language detection. A piece
// with two languages can still lose one of them: too few words for the time spoken (`thin`), then it is cut finer once.

export const RATE = 16_000;
const STEP = RATE / 50; // 20 ms
const PAUSE = 15; // steps: a cut wants 300 ms of quiet around it

/** The energy of every 20 ms. */
function energy(pcm: Int16Array): Float64Array {
  const out = new Float64Array(Math.ceil(pcm.length / STEP));
  for (let i = 0; i < pcm.length; i++) out[Math.floor(i / STEP)] += pcm[i] * pcm[i];
  return out;
}

/** Seconds with a voice in them: louder than a tenth of the loud moments, and than a silent room (about -55 dB). */
export function voiced(pcm: Int16Array): number {
  const rms = energy(pcm).map((e) => Math.sqrt(e / STEP));
  const loud = rms.slice().sort()[Math.floor(rms.length * 0.95)] ?? 0;
  const floor = Math.max(60, loud / 10);
  return rms.filter((r) => r > floor).length / 50;
}

/** Fewer than 8 letters per spoken second (speech has 13 to 18): something was left out. */
export const thin = (text: string, seconds: number) => seconds > 6 && text.length < seconds * 8;

/** Where each piece ends (sample index, the last one is the end). 16 kHz mono. */
export function cuts(pcm: Int16Array, min = 12, max = 28): number[] {
  // Energy up to each step, so any stretch is one subtraction.
  const e = energy(pcm);
  const sum = new Float64Array(e.length + 1);
  for (let i = 0; i < e.length; i++) sum[i + 1] = sum[i] + e[i];
  const out: number[] = [];
  let at = 0;
  while (pcm.length - at * STEP > max * RATE) {
    let best = at + max * 50 - PAUSE;
    let quiet = Infinity;
    for (let i = at + min * 50; i + PAUSE <= at + max * 50; i++) {
      const q = sum[i + PAUSE] - sum[i];
      // Of equally quiet moments the later one: fewer pieces.
      if (q <= quiet) (quiet = q), (best = i);
    }
    at = best + Math.floor(PAUSE / 2);
    out.push(at * STEP);
  }
  out.push(pcm.length);
  return out;
}

/** The recording in pieces, nothing lost and nothing twice. */
export function split(pcm: Int16Array, min?: number, max?: number): Int16Array[] {
  const ends = cuts(pcm, min, max);
  return ends.map((e, i) => pcm.subarray(i ? ends[i - 1] : 0, e));
}

/** 16-bit mono PCM as a WAV file. */
export function wav(pcm: Int16Array): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.byteLength, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([h, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}
