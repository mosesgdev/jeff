// A watcher (Wächter, workers.ts classify) only waits for something: it never holds an answered session as
// running. The session stays answered with its normal neu/gelesen; starting or ending a watcher brings no new
// Eingang card and no push. A batch still holds the session; a server behaves as before.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, sessionList, markRead, pollWorkers } = await import("./index.ts");
const { sessionEvent } = await import("../notify/rules.ts");

const h = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {} };
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const tick = () => new Promise((r) => setTimeout(r, 3));
const seed = (native: string, extra: object = {}) =>
  _testSeed(h as any, { id: `hermes~${native}`, harness: "hermes", native, area: null, title: "t", state: "replied", preview: "Fertig.", stateAt: 100, createdAt: 0, updatedAt: 100, ...extra });
const watcher = { id: "pw", pid: 1, command: "zsh /x/t3-update/watch.sh", startedAt: 1, wait: true };
const batch = { id: "pb", pid: 2, command: "./run_batch.sh 010", startedAt: 1 };
const server = { id: "ps", pid: 3, command: "python3 -m http.server 4480", startedAt: 1, server: true, port: 4480 };
const poll = (native: string, ws: object[]) => pollWorkers(new Map(ws.length ? [[native, ws]] : []) as any);
const inbox = (id: string) => {
  const s = get(id);
  return s.state === "replied" && s.readStateAt !== s.stateAt;
};

test("a watcher alone: the session stays answered, the watcher shows as one", () => {
  seed("w1");
  poll("w1", [watcher]);
  const s = get("hermes~w1");
  assert.equal(s.state, "replied");
  assert.equal(s.heldByWorkers, undefined);
  assert.deepEqual(s.workers, [{ id: "pw", label: "zsh /x/t3-update/watch.sh", startedAt: 1, wait: true }]);
  poll("w1", []);
});

test("a watcher and a batch: running; the batch ends, answered again while the watcher still runs", async () => {
  seed("w2");
  poll("w2", [watcher, batch]);
  assert.equal(get("hermes~w2").state, "running");
  assert.equal(get("hermes~w2").heldByWorkers, true);
  await tick();
  poll("w2", [watcher]);
  assert.equal(get("hermes~w2").state, "replied");
  assert.equal(get("hermes~w2").heldByWorkers, false);
  poll("w2", []);
});

test("a turn that ends while only a watcher runs is answered (no hold)", () => {
  seed("w3", { state: "running" });
  poll("w3", [watcher]);
  _testReport("hermes", "w3", { state: "replied", lastAnswer: "Ich warte im Hintergrund, bis T3 frei ist." });
  assert.equal(get("hermes~w3").state, "replied");
  assert.ok(!get("hermes~w3").heldByWorkers);
  poll("w3", []);
});

test("a record a watcher held under the old rule corrects itself on the next poll; read and seen stay", async () => {
  seed("w4", { state: "running", heldByWorkers: true, stateAt: 200, readStateAt: 200, seenAt: 250, workers: [{ id: "pw", label: "zsh /x/t3-update/watch.sh", startedAt: 1 }] });
  await tick();
  poll("w4", [watcher]);
  const s = get("hermes~w4");
  assert.equal(s.state, "replied");
  assert.equal(s.heldByWorkers, false);
  assert.equal(s.readStateAt, s.stateAt, "the read answer stays read");
  assert.ok((s.seenAt ?? 0) >= s.stateAt!, "an opened answer is not 'neu' again");
  assert.equal(inbox("hermes~w4"), false, "no Eingang card");
  assert.equal(sessionEvent(s as any, () => undefined, Date.now()), null, "no push");
  poll("w4", []);
});

test("a watcher starting or ending: no new answer, no card, no push; a read answer stays read", async () => {
  seed("w5", { stateAt: Date.now() - 1000 });
  const at = get("hermes~w5").stateAt!;
  markRead("hermes~w5", at);
  const ev = sessionEvent(get("hermes~w5") as any, () => undefined, Date.now());
  await tick();
  poll("w5", [watcher]);
  assert.equal(get("hermes~w5").stateAt, at, "starting: same answer");
  assert.equal(get("hermes~w5").readStateAt, at);
  assert.deepEqual(sessionEvent(get("hermes~w5") as any, () => undefined, Date.now())?.id, ev?.id, "the same event, already told");
  await tick();
  poll("w5", []);
  assert.equal(get("hermes~w5").state, "replied");
  assert.equal(get("hermes~w5").stateAt, at, "ending: same answer");
  assert.equal(inbox("hermes~w5"), false);
});

test("batch and server keep their rules", () => {
  seed("w6");
  poll("w6", [batch]);
  assert.equal(get("hermes~w6").state, "running");
  poll("w6", []);
  assert.equal(get("hermes~w6").state, "replied");
  poll("w6", [server]);
  assert.equal(get("hermes~w6").state, "replied");
  assert.equal(get("hermes~w6").workers?.[0].server, true);
  poll("w6", []);
});
