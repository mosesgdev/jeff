// The Apple Watch's voice call on the wire (watch ⇄ iPhone ⇄ server). One binary frame per WatchConnectivity
// message and per WebSocket message; the iPhone relays frames unchanged and only answers `delegate` itself.
// The Swift side is ios/Shared/Watch/CallWire.swift; both must stay byte for byte the same.
//
//   [0] 0x4A ("J")   [1] kind   [2..5] call id (uint32 LE)   [6..] payload
//
// Audio is 16 kHz mono, 100 ms per frame, IMA ADPCM (4:1, 800 bytes for 1600 samples): WatchConnectivity over
// Bluetooth carries 8 KB/s each way far more easily than 32 KB/s of raw PCM. The encoder runs on across frames
// (no restart from the smallest step every 100 ms, which would crackle); every frame carries the predictor and step
// index it starts from, so a lost frame costs 100 ms of sound, never the following ones.
//   audio payload: [0..1] seq (uint16 LE)  [2..3] predictor (int16 LE)  [4] step index  [5] 0  [6..] nibbles, low first
// A payload without nibbles is 100 ms of silence: the watch sends that while Alex says nothing (12 bytes instead of
// 806), GPT Live still gets the pause it listens for.
export const MAGIC = 0x4a;
export const RATE = 16_000;
export const FRAME_SAMPLES = 1600;

export const Kind = {
  // watch → server (the iPhone passes them on)
  start: 1,
  audio: 2,
  mute: 3,
  hangup: 4,
  ping: 5,
  // Alex tapped Jeff to stop him: the rest of Jeff's turn is dropped here (the watch plays half duplex, it cannot
  // talk over him), answered with `cutAt`.
  cut: 7,
  // iPhone → server: Jeff's answer to a delegation, JSON {id, text}
  answer: 6,
  // iPhone → server: the session the call's questions go to, JSON {id}, as soon as it is known. How its Unter-Sessions
  // stand the voice then hears from this server's own list (web/src/lib/callStand.ts).
  session: 8,
  // server → watch (via the iPhone)
  state: 20,
  voice: 21,
  line: 23,
  ended: 24,
  failed: 25,
  // the voice frame seq (uint16 LE) from which Jeff's voice is new again after a `cut`: the watch drops older ones
  cutAt: 27,
  // server → iPhone only: the voice model hands a question to Jeff, JSON {id, text, more} (more: his last sentence goes on)
  delegate: 26,
} as const;
export type KindName = keyof typeof Kind;

/** What the watch shows besides its own playback ("Jeff spricht" it knows from the sound it plays). */
export const State = { connecting: 0, listening: 1, thinking: 2 } as const;

export type Frame = { kind: number; call: number; payload: Buffer };

export function frame(kind: number, call: number, payload: Buffer | string = Buffer.alloc(0)): Buffer {
  const p = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  const b = Buffer.alloc(6 + p.length);
  b[0] = MAGIC;
  b[1] = kind;
  b.writeUInt32LE(call >>> 0, 2);
  p.copy(b, 6);
  return b;
}

export function parse(b: Buffer): Frame | null {
  if (b.length < 6 || b[0] !== MAGIC) return null;
  return { kind: b[1], call: b.readUInt32LE(2), payload: b.subarray(6) };
}

export const json = (kind: number, call: number, o: unknown) => frame(kind, call, JSON.stringify(o));

export function readJson<T>(f: Frame): T | null {
  try {
    return JSON.parse(f.payload.toString("utf8")) as T;
  } catch {
    return null;
  }
}

// IMA ADPCM (the standard tables).
const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173,
  190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
  2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function step(pred: number, index: number, nib: number) {
  const s = STEPS[index];
  let diff = s >> 3;
  if (nib & 4) diff += s;
  if (nib & 2) diff += s >> 1;
  if (nib & 1) diff += s >> 2;
  pred = clamp(nib & 8 ? pred - diff : pred + diff, -32768, 32767);
  return { pred, index: clamp(index + INDEX[nib], 0, 88) };
}

/** The running state of one direction's encoder. */
export type Coder = { pred: number; index: number };
export const coder = (): Coder => ({ pred: 0, index: 0 });

/** PCM16 samples (an even count) → one audio payload, going on from `c` (and updating it). */
export function encodeAudio(seq: number, pcm: Int16Array, c: Coder = coder()): Buffer {
  const n = pcm.length & ~1;
  const out = Buffer.alloc(6 + n / 2);
  let { pred, index } = c;
  out.writeUInt16LE(seq & 0xffff, 0);
  out.writeInt16LE(pred, 2);
  out[4] = index;
  for (let i = 0; i < n; i++) {
    const s = STEPS[index];
    let diff = pcm[i] - pred;
    let nib = 0;
    if (diff < 0) {
      nib = 8;
      diff = -diff;
    }
    if (diff >= s) (nib |= 4), (diff -= s);
    if (diff >= s >> 1) (nib |= 2), (diff -= s >> 1);
    if (diff >= s >> 2) nib |= 1;
    ({ pred, index } = step(pred, index, nib));
    if (i & 1) out[6 + (i >> 1)] |= nib << 4;
    else out[6 + (i >> 1)] = nib;
  }
  c.pred = pred;
  c.index = index;
  return out;
}

/** 100 ms of silence: the header alone (the coder's state stays as it is). */
export function silenceAudio(seq: number, c: Coder): Buffer {
  const out = Buffer.alloc(6);
  out.writeUInt16LE(seq & 0xffff, 0);
  out.writeInt16LE(c.pred, 2);
  out[4] = c.index;
  return out;
}

/** One audio payload → its sequence number and PCM16 samples (a silence frame: 100 ms of zeros). */
export function decodeAudio(p: Buffer): { seq: number; pcm: Int16Array } | null {
  if (p.length < 6) return null;
  if (p.length === 6) return { seq: p.readUInt16LE(0), pcm: new Int16Array(FRAME_SAMPLES) };
  let pred = p.readInt16LE(2);
  let index = clamp(p[4], 0, 88);
  const pcm = new Int16Array((p.length - 6) * 2);
  for (let i = 0; i < pcm.length; i++) {
    const nib = (p[6 + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15;
    ({ pred, index } = step(pred, index, nib));
    pcm[i] = pred;
  }
  return { seq: p.readUInt16LE(0), pcm };
}

/** Loudest sample: the voice model streams silence as well, which the watch need not get. */
export function peak(pcm: Int16Array) {
  let m = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i] < 0 ? -pcm[i] : pcm[i];
    if (v > m) m = v;
  }
  return m;
}

/** Puts audio frames back in order: WatchConnectivity does not keep the order of messages. A frame that runs ahead
 *  waits until the missing one arrives, or until `window` frames wait (then the gap is skipped: 100 ms lost beats
 *  falling behind). A frame from before what already went out is dropped. `flush` hands out what waits (a pause). */
export class Reorder<T> {
  private next: number | null = null;
  private held = new Map<number, T>();
  private window: number;
  constructor(window = 3) {
    this.window = window;
  }
  get waiting() {
    return this.held.size;
  }
  push(seq: number, v: T): T[] {
    if (this.next === null) this.next = seq;
    const d = ((seq - this.next + 0x8000) & 0xffff) - 0x8000;
    if (d < 0) return [];
    this.held.set(seq, v);
    const out = this.drain();
    if (this.held.size >= this.window) return out.concat(this.flush());
    return out;
  }
  flush(): T[] {
    const out: T[] = [];
    while (this.held.size) {
      // the nearest waiting frame after the gap
      let best = -1;
      let bd = 0x10000;
      for (const s of this.held.keys()) {
        const d = (s - this.next! + 0x10000) & 0xffff;
        if (d < bd) (bd = d), (best = s);
      }
      this.next = best;
      out.push(...this.drain());
    }
    return out;
  }
  private drain(): T[] {
    const out: T[] = [];
    while (this.held.has(this.next!)) {
      out.push(this.held.get(this.next!)!);
      this.held.delete(this.next!);
      this.next = (this.next! + 1) & 0xffff;
    }
    return out;
  }
}
