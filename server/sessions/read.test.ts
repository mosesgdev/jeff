// Gelesen (Alex, 22 Dec): a plain answer Alex has read leaves the Eingang; a new answer comes back. The server keeps
// which answer he read (`readStateAt` = that answer's stateAt) and takes a read only while it is still the current
// answer. Workers holding a session as running and letting it go again bring no new answer.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, sessionList, markRead, markUnread, alexWrote, pollWorkers, turnReported, reconcileSessions, stopSession } = await import("./index.ts");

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

/* ---------- After Alex writes: a history read before his message is stored is stale (Alex, 22 Dec) ---------- */
const OLD = "Die alte Antwort, die Alex gelesen hat.";
const setup = (n: string, last: () => any, extra: object = {}) => {
  _testSeed({ ...h, lastTurn: async () => last() } as any, { id: `hermes~${n}`, harness: "hermes", native: n, area: null, title: "t", state: "replied", preview: OLD, answer: OLD, stateAt: Date.now() - 60000, createdAt: 0, updatedAt: Date.now(), ...extra } as any);
  return get(`hermes~${n}`);
};
const inbox = (n: string) => {
  const s = get(`hermes~${n}`);
  return { state: s.state, imEingang: s.state === "replied" && s.readStateAt !== s.stateAt };
};
const old = () => ({ role: "assistant", text: OLD });

test("A: senden, dann meldet die Seite running:false, Verlauf noch alt", async () => {
  const s = setup("a", old);
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  await turnReported(get(s.id), false);
  assert.deepEqual(inbox("a"), { state: "running", imEingang: false });
});

test("B: senden, dann Abgleich (Fokus/Minute), Verlauf noch alt", async () => {
  const s = setup("b", old);
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  await reconcileSessions();
  assert.deepEqual(inbox("b"), { state: "running", imEingang: false });
});

test("C: Reihenfolge vertauscht, turn kommt vor wrote", async () => {
  const s = setup("c", old);
  await turnReported(get(s.id), true);
  await tick();
  alexWrote(s.id, false);
  await turnReported(get(s.id), false);
  assert.equal(inbox("c").imEingang, false);
});

test("D: Kontrolle, echte neue Antwort ist neu", async () => {
  let t = OLD;
  const s = setup("d", () => ({ role: "assistant", text: t }));
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  t = "Eine neue Antwort.";
  await turnReported(get(s.id), false);
  assert.deepEqual(inbox("d"), { state: "replied", imEingang: true });
});

test("3: the message never got into the history (send failed): after the wait, replied, the old answer stays read", async () => {
  const s = setup("e", old);
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  process.env.JEFF_WROTE_WAIT_MS = "0";
  try {
    await reconcileSessions();
  } finally {
    delete process.env.JEFF_WROTE_WAIT_MS;
  }
  assert.deepEqual(inbox("e"), { state: "replied", imEingang: false });
  assert.equal(get(s.id).wrote ?? null, null);
});

test("3: stopped without an answer: replied, the old answer stays read", async () => {
  const s = setup("f", () => ({ role: "user", text: "Alex' Frage", users: 2 }), { users: 1 });
  alexWrote(s.id, true);
  assert.equal(get(s.id).state, "running");
  await stopSession(s.id);
  assert.deepEqual(inbox("f"), { state: "replied", imEingang: false });
});

test("4: a real new answer with the same words is new: told apart by the history's user messages", async () => {
  let users = 1;
  const s = setup("g", () => ({ role: "assistant", text: OLD, users }), { users: 1 });
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  await reconcileSessions();
  assert.deepEqual(inbox("g"), { state: "running", imEingang: false }, "his message not stored yet");
  users = 2;
  await turnReported(get(s.id), false);
  assert.deepEqual(inbox("g"), { state: "replied", imEingang: true });
  assert.equal(get(s.id).users, 2);
});

test("5: an unread answer stays unread when Alex did not write", async () => {
  const s = setup("h", old);
  await reconcileSessions();
  await turnReported(get(s.id), false);
  assert.deepEqual(inbox("h"), { state: "replied", imEingang: true });
  assert.equal(get(s.id).stateAt, s.stateAt, "no new stateAt");
});

// The server's count is old: a report came in as a user message, Jeff answered, no history read since.
for (const way of ["turnReported", "reconcile"])
  test("E " + way + ": schnelle Antwort vor dem naechsten Abgleich", async () => {
    const n = "e" + way;
    const NEU = "Antwort auf die Rueckmeldung.";
    const s = setup(n, () => ({ role: "assistant", text: NEU, users: 6 }));
    Object.assign(get(s.id), { users: 5, readStateAt: get(s.id).stateAt });
    _testReport("hermes", n, { state: "running" });
    await tick();
    _testReport("hermes", n, { state: "replied", preview: NEU, lastAnswer: NEU } as any);
    await tick();
    alexWrote(s.id, false);
    await turnReported(get(s.id), true);
    await tick();
    if (way === "reconcile") await reconcileSessions();
    else await turnReported(get(s.id), false);
    assert.equal(inbox(n).imEingang, false);
    assert.equal(get(s.id).state, "running");
  });

test("count unknown at writing and not readable then: a known answer stays out, a real same-text answer still comes", async () => {
  let last: any = null; // the history cannot be read at the moment he writes
  const s = setup("u1", () => last);
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  last = { role: "assistant", text: OLD, users: 4 };
  await reconcileSessions();
  assert.deepEqual(inbox("u1"), { state: "running", imEingang: false }, "the known answer is stale");
  // His message is stored now (the count moved past the stale read's): the same words again are a new answer.
  last = { role: "assistant", text: OLD, users: 5 };
  await turnReported(get(s.id), false);
  assert.deepEqual(inbox("u1"), { state: "replied", imEingang: true });
});

test("the count is confirmed right after a new answer, so the next write knows it", async () => {
  const NEU = "Noch eine Antwort.";
  let last: any = { role: "assistant", text: NEU, users: 7 };
  const s = setup("u2", () => last, { users: 3 });
  process.env.JEFF_USERS_CONFIRM_MS = "5";
  _testReport("hermes", "u2", { state: "running" });
  await tick();
  _testReport("hermes", "u2", { state: "replied", preview: NEU, lastAnswer: NEU } as any);
  await new Promise((r) => setTimeout(r, 30));
  delete process.env.JEFF_USERS_CONFIRM_MS;
  assert.equal(get(s.id).users, 7);
  assert.equal(get(s.id).usersAt, get(s.id).stateAt);
  last = { role: "user", text: "x", users: 8 };
  alexWrote(s.id, false);
  assert.equal(get(s.id).wrote?.users, 7);
});

test("a compacted history (fewer user messages) is not taken for his message: by the words", async () => {
  let last: any = { role: "assistant", text: OLD, users: 9 };
  const s = setup("u3", () => last, { users: 9 });
  Object.assign(get(s.id), { usersAt: get(s.id).stateAt });
  alexWrote(s.id, false);
  await turnReported(get(s.id), true);
  await tick();
  last = { role: "assistant", text: OLD, users: 2 }; // /compact rewrote it, his message not in yet
  await reconcileSessions();
  assert.deepEqual(inbox("u3"), { state: "running", imEingang: false });
  last = { role: "assistant", text: "Nach dem Komprimieren geantwortet.", users: 3 };
  await reconcileSessions();
  assert.deepEqual(inbox("u3"), { state: "replied", imEingang: true });
});
