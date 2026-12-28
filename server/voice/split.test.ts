import assert from "node:assert/strict";
import { test } from "node:test";
import { cuts, RATE, split, thin, voiced, wav } from "./split.ts";

/** A voice (noise) with silent pauses at the given seconds, each 0.5 s long. */
function talk(seconds: number, pauses: number[] = []): Int16Array {
  const pcm = new Int16Array(seconds * RATE);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / RATE;
    pcm[i] = pauses.some((p) => t >= p && t < p + 0.5) ? 0 : i % 2 ? 4000 : -4000;
  }
  return pcm;
}

test("up to 28 s stays one piece", () => {
  assert.deepEqual(cuts(talk(28)), [28 * RATE]);
  assert.deepEqual(cuts(new Int16Array(0)), [0]);
});

test("a long recording is cut inside its pauses, nothing lost", () => {
  const pcm = talk(70, [5, 20, 41, 60]);
  const ends = cuts(pcm);
  assert.equal(ends.length, 4);
  for (const [i, p] of [20, 41, 60].entries()) assert.ok(ends[i] > p * RATE && ends[i] < (p + 0.5) * RATE, `cut ${i} at ${ends[i] / RATE}`);
  assert.equal(split(pcm).reduce((n, p) => n + p.length, 0), pcm.length);
});

test("without any pause no piece is longer than whisper's 30 s", () => {
  let at = 0;
  for (const e of cuts(talk(100))) {
    assert.ok(e - at <= 28 * RATE && e > at);
    at = e;
  }
  assert.equal(at, 100 * RATE);
});

test("spoken time, silence and too few words", () => {
  assert.equal(voiced(new Int16Array(RATE * 5)), 0);
  assert.ok(Math.abs(voiced(talk(10, [2, 6])) - 9) < 0.1);
  assert.equal(thin("Der Garten braucht auch noch Aufmerksamkeit. Die Tomaten sind reif.", 14), true);
  assert.equal(thin("Zweitens brauche ich eine Liste aller offenen Rechnungen, sortiert nach Datum. Bitte markiere alles, was älter ist.", 9), false);
  assert.equal(thin("Ja.", 1), false);
});

test("wav header", () => {
  const w = wav(new Int16Array([1, -1]));
  assert.equal(w.length, 48);
  assert.equal(w.readUInt32LE(24), RATE);
  assert.equal(w.readUInt32LE(40), 4);
});
