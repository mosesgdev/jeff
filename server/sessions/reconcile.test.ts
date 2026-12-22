// The Eingang card is the session's current state, not a snapshot: turns Alex had in the page (which the
// server never hears) are picked up from what Hermes stored.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, reconcileSessions, sessionList, turnReported, pollWorkers } = await import("./index.ts");

let last: { role: "user" | "assistant"; text: string } | null = null;
const h = { id: "fake", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, lastTurn: async () => last };
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const now = Date.now();

test("a stale card takes the session's newer answer and its choices", async () => {
  _testSeed(h as any, { id: "fake~s1", harness: "fake", native: "s1", area: null, title: "t", state: "replied", preview: "Ich habe die letzten beiden Sessions durchgesehen.", stateAt: now - 60_000, createdAt: now - 120_000, updatedAt: now - 60_000 });
  last = { role: "assistant", text: "Kfir ist raus.\n\nWomit soll ich weitermachen?\n\nA) Impressum prüfen\nB) Logo tauschen" };
  await reconcileSessions();
  const s = get("fake~s1");
  assert.equal(s.state, "replied");
  assert.match(s.preview!, /^Kfir ist raus/);
  assert.equal(s.ask?.options.length, 2);
  assert.ok(s.stateAt! > now - 60_000, "a new answer is new for the Eingang");
});

test("Alex's own last message takes the card out of Braucht dich", async () => {
  last = { role: "user", text: "B" };
  await reconcileSessions();
  assert.equal(get("fake~s1").state, "running");
  assert.equal(get("fake~s1").ask, null);
});

test("nothing new: nothing changes", async () => {
  last = { role: "assistant", text: "Logo ist getauscht." };
  await reconcileSessions();
  const at = get("fake~s1").stateAt;
  await reconcileSessions();
  assert.equal(get("fake~s1").stateAt, at);
});

test("a closed session stays closed", async () => {
  _testSeed(h as any, { id: "fake~s2", harness: "fake", native: "s2", area: null, title: "t", state: "done", closedAt: now, stateAt: now, createdAt: now, updatedAt: now });
  last = { role: "assistant", text: "Noch was." };
  await reconcileSessions();
  assert.equal(get("fake~s2").state, "done");
});

test("putting a card away never closes a session whose last answer asks Alex something", async () => {
  const { asksAlex, staysOpen } = await import("./index.ts");
  assert.equal(asksAlex("Import läuft.\n\nSoll ich mit dem Import des WhatsApp-Exports anfangen? Dafür brauche ich die Datei."), true);
  assert.equal(asksAlex("Fertig. Die Liste liegt im Ordner."), false);
  assert.equal(asksAlex("Was meinst du?\n\nIch habe es jetzt so gemacht."), false);
  _testSeed(h as any, { id: "fake~s3", harness: "fake", native: "s3", area: null, title: "t", state: "replied", preview: "alt", createdAt: now, updatedAt: now });
  last = { role: "assistant", text: "Fertig mit Schritt 1.\n\nSoll ich mit dem Import anfangen? Dafür brauche ich die Datei." };
  await reconcileSessions();
  const s = get("fake~s3");
  assert.equal(s.asks, true);
  assert.equal(staysOpen(s as any, true), true, "putting the card away keeps it open");
  assert.equal(staysOpen(s as any, false), false, "Alex's own Erledigt still closes it");
  last = { role: "assistant", text: "Alles erledigt, die Datei ist importiert." };
  await reconcileSessions();
  assert.equal(staysOpen(get("fake~s3") as any, true), false, "an answer that asks nothing can be put away");
});

test("a turn sent from the page shows as running at once and as answered the moment it ends", async () => {
  _testSeed(h as any, { id: "fake~s9", harness: "fake", native: "s9", area: null, title: "t", state: "replied", preview: "Alte Antwort.", answer: "Alte Antwort.", stateAt: now - 60_000, createdAt: now - 120_000, updatedAt: now - 60_000 });
  await turnReported(get("fake~s9"), true);
  assert.equal(get("fake~s9").state, "running");
  last = { role: "assistant", text: "Neue Antwort ist da." };
  await turnReported(get("fake~s9"), false);
  assert.equal(get("fake~s9").state, "replied");
  assert.match(get("fake~s9").preview!, /^Neue Antwort/);
});

test("a session counts as running while its background workers run, and is answered again when they end", () => {
  const hh = { ...h, id: "hermes-t" };
  _testSeed(hh as any, { id: "hermes-t~w1", harness: "hermes-t", native: "w1", area: null, title: "t", state: "replied", preview: "Testpaket läuft.", stateAt: now, createdAt: now, updatedAt: now });
  pollWorkers(new Map([["w1", [{ id: "proc_1", command: "cd ~/w && time ./run_batch.sh 010", startedAt: now, pid: 1 }]]]));
  assert.equal(get("hermes-t~w1").state, "running");
  assert.equal(get("hermes-t~w1").workers?.[0].label, "./run_batch.sh 010");
  pollWorkers(new Map());
  assert.equal(get("hermes-t~w1").state, "replied");
  assert.deepEqual(get("hermes-t~w1").workers, []);
});

test("a server a session left running never makes it running; it shows as a worker with its port", () => {
  const hh = { ...h, id: "hermes-t" };
  _testSeed(hh as any, { id: "hermes-t~sv", harness: "hermes-t", native: "sv", area: null, title: "t", state: "replied", preview: "Mockup steht.", stateAt: now, createdAt: now, updatedAt: now });
  pollWorkers(new Map([["sv", [{ id: "proc_s", command: "cd ~/mock && python3 -m http.server 4480", startedAt: now, pid: 2, server: true, port: 4480 }]]]));
  assert.equal(get("hermes-t~sv").state, "replied");
  assert.equal(get("hermes-t~sv").heldByWorkers, undefined);
  assert.deepEqual(get("hermes-t~sv").workers?.[0], { id: "proc_s", label: "python3 -m http.server 4480", startedAt: now, server: true, port: 4480 });
  // A session held by an older rule (server counted as work) is answered again on the next poll.
  _testSeed(hh as any, { ...get("hermes-t~sv"), state: "running", heldByWorkers: true });
  pollWorkers(new Map([["sv", [{ id: "proc_s", command: "python3 -m http.server 4480", startedAt: now, pid: 2, server: true, port: 4480 }]]]));
  assert.equal(get("hermes-t~sv").state, "replied");
  pollWorkers(new Map());
});

test("a closed session loses the workers that died after it closed, and its hold, without changing state", () => {
  const hh = { ...h, id: "hermes-t" };
  _testSeed(hh as any, { id: "hermes-t~dd", harness: "hermes-t", native: "dd", area: null, title: "t", state: "done", closedAt: now, heldByWorkers: true, workers: [{ id: "proc_x", label: "python3 -I server.py 127.0.0.1 4471", startedAt: now }], stateAt: now, createdAt: now, updatedAt: now });
  pollWorkers(new Map());
  assert.deepEqual(get("hermes-t~dd").workers, []);
  assert.equal(get("hermes-t~dd").heldByWorkers, false);
  assert.equal(get("hermes-t~dd").state, "done");
  assert.ok(get("hermes-t~dd").closedAt, "stays closed");
});

test("a history read that a new turn overtook does not mark the session answered", async () => {
  _testSeed(h as any, { id: "fake~race", harness: "fake", native: "race", area: null, title: "t", state: "replied", preview: "Alte Antwort.", stateAt: now - 60_000, createdAt: now - 120_000, updatedAt: now - 60_000 });
  // Alex writes while the read is in flight: the turn starts, the read still returns Jeff's older answer.
  const slow = { ...h, lastTurn: async (native: string) => {
    if (native !== "race") return null;
    await turnReported(get("fake~race"), true);
    return { role: "assistant" as const, text: "Noch ältere Antwort, gelesen vor Alex' Nachricht." };
  } };
  _testSeed(slow as any, get("fake~race"));
  await reconcileSessions();
  assert.equal(get("fake~race").state, "running");
  _testSeed(h as any, get("fake~race"));
});
