// Gelesen (Alex, 22 Dec): a plain answer Alex has read leaves the Eingang; a new answer comes back. The server keeps
// which answer he read (`readStateAt` = that answer's stateAt) and takes a read only while it is still the current
// answer. Workers holding a session as running and letting it go again bring no new answer.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, sessionList, markRead, markUnread, alexWrote, pollWorkers } = await import("./index.ts");

const h = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {} };
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const tick = () => new Promise((r) => setTimeout(r, 3));
const seed = (native: string, extra: object = {}) =>
  _testSeed(h as any, { id: `hermes~${native}`, harness: "hermes", native, area: null, title: "t", state: "replied", preview: "Fertig.", stateAt: 100, createdAt: 0, updatedAt: 100, ...extra });

test("reading the current answer records it; an older stateAt is refused", () => {
  seed("r1");
  markRead("hermes~r1", 99);
  assert.equal(get("hermes~r1").readStateAt, undefined, "not the answer on screen any more");
  markRead("hermes~r1", 100);
  assert.equal(get("hermes~r1").readStateAt, 100);
});

test("a new answer arriving while Alex reads stays unread", async () => {
  seed("r2", { state: "running", stateAt: 100 });
  _testReport("hermes", "r2", { state: "replied", lastAnswer: "Erste Antwort" });
  const first = get("hermes~r2").stateAt!;
  await tick();
  _testReport("hermes", "r2", { state: "replied", lastAnswer: "Zweite Antwort, ganz anders" });
  const second = get("hermes~r2").stateAt!;
  assert.ok(second > first);
  // The page still showed the first answer when its 2 s were over.
  markRead("hermes~r2", first);
  assert.equal(get("hermes~r2").readStateAt, undefined);
});

test("workers holding the session and letting go bring no new answer: a read answer stays read", async () => {
  seed("r3", { workers: [] });
  markRead("hermes~r3", 100);
  await tick();
  pollWorkers(new Map([["r3", [{ id: "p1", pid: 1, command: "./run_batch.sh", startedAt: 1 }]]]) as any);
  assert.equal(get("hermes~r3").state, "running");
  assert.equal(get("hermes~r3").heldByWorkers, true);
  await tick();
  pollWorkers(new Map() as any);
  const s = get("hermes~r3");
  assert.equal(s.state, "replied");
  assert.ok(s.stateAt! > 100, "the state changed");
  assert.equal(s.readStateAt, s.stateAt, "still the answer Alex read");
});

test("an unread answer held by workers is still unread when they end", async () => {
  seed("r4", { workers: [] });
  await tick();
  pollWorkers(new Map([["r4", [{ id: "p1", pid: 1, command: "./run_batch.sh", startedAt: 1 }]]]) as any);
  await tick();
  pollWorkers(new Map() as any);
  const s = get("hermes~r4");
  assert.equal(s.state, "replied");
  assert.notEqual(s.readStateAt, s.stateAt);
});

test("Alex writes: the answer counts as read at once; the next answer, even with the same text, is new", async () => {
  seed("r5", { state: "running", stateAt: 100 });
  _testReport("hermes", "r5", { state: "replied", lastAnswer: "Erledigt." });
  const first = get("hermes~r5").stateAt!;
  alexWrote("hermes~r5", true);
  assert.equal(get("hermes~r5").readStateAt, first);
  assert.equal(get("hermes~r5").state, "running");
  await tick();
  _testReport("hermes", "r5", { state: "replied", lastAnswer: "Erledigt." });
  const s = get("hermes~r5");
  assert.ok(s.stateAt! > first);
  assert.notEqual(s.readStateAt, s.stateAt);
});

test("Alex writes while workers hold it: a same-text answer afterwards is still new", async () => {
  seed("r6", { workers: [] });
  markRead("hermes~r6", 100);
  await tick();
  pollWorkers(new Map([["r6", [{ id: "p1", pid: 1, command: "./run_batch.sh", startedAt: 1 }]]]) as any);
  alexWrote("hermes~r6", true);
  await tick();
  _testReport("hermes", "r6", { state: "replied", lastAnswer: "Fertig." });
  await tick();
  pollWorkers(new Map() as any);
  const s = get("hermes~r6");
  assert.equal(s.state, "replied");
  assert.notEqual(s.readStateAt, s.stateAt, "his message made the next answer new");
});

test("Als ungelesen markieren: read and seen go, the answer is new again", () => {
  seed("r7", { seenAt: 200 });
  markRead("hermes~r7", 100);
  markUnread("hermes~r7");
  const s = get("hermes~r7");
  assert.equal(s.readStateAt, undefined);
  assert.equal(s.seenAt, undefined);
});

test("an old seenAt does not count as read", () => {
  seed("r8", { seenAt: 500 });
  assert.equal(get("hermes~r8").readStateAt, undefined);
});
