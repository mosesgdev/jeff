// Gelesen (Alex, 22 Dec): the Eingang shows only unread answers and open decisions of sessions, like WhatsApp.
import { test } from "node:test";
import assert from "node:assert/strict";
import { READ_MS, endInView, inboxView, isReadAnswer, readStep, readHold, type ReadClock } from "./readState.ts";
import type { Session } from "./sessions.ts";

const NOW = 1_800_000_000_000;
let n = 0;
const ses = (p: Partial<Session>): Session => ({ id: `r${++n}`, harness: "hermes", native: `n${n}`, area: "jeff", title: `S${n}`, state: "replied", createdAt: NOW - 10_000, updatedAt: NOW - 5_000, stateAt: NOW - 5_000, ...p });

test("a read plain answer leaves the Eingang; opening alone (seenAt) does not", () => {
  assert.equal(isReadAnswer(ses({ readStateAt: NOW - 5_000 })), true);
  assert.equal(isReadAnswer(ses({ seenAt: NOW })), false, "only opened");
  assert.equal(isReadAnswer(ses({ seenAt: NOW, readStateAt: undefined })), false, "an old seenAt is not read");
});

test("a new answer (new stateAt) is unread again", () => {
  assert.equal(isReadAnswer(ses({ readStateAt: NOW - 9_000, stateAt: NOW - 5_000 })), false);
});

test("waiting, answers with choices and failures stay even when read", () => {
  assert.equal(isReadAnswer(ses({ state: "waiting", readStateAt: NOW - 5_000 })), false);
  assert.equal(isReadAnswer(ses({ readStateAt: NOW - 5_000, ask: { question: "Welche?", options: [{ label: "A" }, { label: "B" }] } })), false);
  assert.equal(isReadAnswer(ses({ state: "failed", readStateAt: NOW - 5_000 })), false);
});

test("a free-text question (asks, no options) leaves once read", () => {
  assert.equal(isReadAnswer(ses({ readStateAt: NOW - 5_000, ask: { question: "Wie soll es heißen?", options: [] } })), true);
});

const run = (steps: [number, boolean, string?][]) => {
  let c: ReadClock = { key: null, since: null, done: null };
  const fired: number[] = [];
  for (const [t, ok, key = "a"] of steps) {
    const r = readStep(c, { key, ok, now: t });
    c = r.c;
    if (r.fire) fired.push(t);
  }
  return fired;
};

test("read after 2 s uninterrupted, once", () => {
  assert.equal(READ_MS, 2000);
  assert.deepEqual(run([[0, true], [1000, true], [1999, true]]), [], "under 2 s");
  assert.deepEqual(run([[0, true], [1000, true], [2000, true], [3000, true]]), [2000]);
});

test("losing focus or the answer's end leaving the view starts the 2 s again", () => {
  assert.deepEqual(run([[0, true], [1500, false], [1600, true], [3000, true], [3600, true]]), [3600]);
  assert.deepEqual(run([[0, false], [5000, false]]), [], "never in view, never read");
});

test("a new answer while reading starts the clock again for it", () => {
  assert.deepEqual(run([[0, true, "a"], [1500, true, "b"], [2500, true, "b"], [3500, true, "b"]]), [3500]);
});

test("the card goes only when Alex leaves: an open session keeps its read state from opening", () => {
  const s = ses({ readStateAt: undefined });
  readHold.open(s.id);
  readHold.know(s.id, undefined);
  const read = { ...s, readStateAt: s.stateAt };
  assert.equal(isReadAnswer(inboxView(read)), false, "still in the Eingang while open");
  readHold.close(s.id);
  assert.equal(isReadAnswer(inboxView(read)), true, "gone after leaving");
});

test("Als ungelesen markieren while open: back at once, and not read again until left and opened again", () => {
  const s = ses({ readStateAt: NOW - 5_000 });
  readHold.open(s.id);
  readHold.know(s.id, s.readStateAt);
  assert.equal(isReadAnswer(inboxView(s)), true, "read before");
  readHold.unread(s.id);
  assert.equal(isReadAnswer(inboxView(s)), false, "back while the server still says read");
  assert.equal(readHold.blocked(s.id), true, "this visit does not read it");
  readHold.close(s.id);
  assert.equal(readHold.blocked(s.id), false);
  readHold.open(s.id);
  assert.equal(readHold.blocked(s.id), false, "the next visit reads again");
  readHold.close(s.id);
});

test("marking unread while not open blocks nothing later", () => {
  const s = ses({});
  readHold.unread(s.id);
  readHold.open(s.id);
  assert.equal(readHold.blocked(s.id), false);
  readHold.close(s.id);
});

test("a long answer counts only once its end is in view; a short one at once", () => {
  const view = { top: 100, bottom: 700 };
  assert.equal(endInView({ bottom: 1900 }, view), false, "its end is below the fold");
  assert.equal(endInView({ bottom: 690 }, view), true, "scrolled to its end");
  assert.equal(endInView({ bottom: 400 }, view), true, "short, all in view");
  assert.equal(endInView({ bottom: 90 }, view), false, "scrolled past, above the view");
});
