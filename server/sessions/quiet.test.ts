// T3 re-reads its whole thread list on every change anywhere. A re-read that changes nothing must not
// reach the pages: no session.changed, no new updatedAt (it used to be ~30 events a second, each one
// re-rendering the whole web app and the iPhone list).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, sessionList, changes } = await import("./index.ts");
const { _tapLive } = await import("../core/live.ts");
const { T3Harness } = await import("./t3.ts");

const fake = { id: "fake", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {} };
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const events: string[] = [];
_tapLive((e) => e.t === "session.changed" && events.push((e.session as { id: string }).id));

test("changes(): only a differing field counts", () => {
  assert.equal(changes({ a: 1, b: "x" }, { a: 1 }), false);
  assert.equal(changes({ a: 1 }, { b: undefined }), false);
  assert.equal(changes({ a: { o: [1] } }, { a: { o: [1] } }), false);
  assert.equal(changes({ a: 1 }, { a: 2 }), true);
  assert.equal(changes({ a: 1 }, { a: undefined }), true);
});

test("a report that changes nothing sends nothing and keeps updatedAt", () => {
  _testSeed(fake as any, { id: "fake~q1", harness: "fake", native: "q1", area: null, title: "t", state: "running", stateAt: 1, createdAt: 0, updatedAt: 1 });
  events.length = 0;
  _testReport("fake", "q1", { state: "replied", preview: "fertig", lastAnswer: "fertig" });
  assert.deepEqual(events, ["fake~q1"]);
  const at = get("fake~q1").updatedAt;
  for (let i = 0; i < 5; i++) _testReport("fake", "q1", { state: "replied", preview: "fertig", lastAnswer: "fertig" });
  assert.deepEqual(events, ["fake~q1"]);
  assert.equal(get("fake~q1").updatedAt, at);
  _testReport("fake", "q1", { state: "running" });
  assert.deepEqual(events, ["fake~q1", "fake~q1"]);
});

test("T3: re-reading an unchanged list sends 0 events", async () => {
  const tokenFile = join(process.env.JEFF_DATA!, "t3-token");
  writeFileSync(tokenFile, "t\n");
  const list = { sessions: [1, 2, 3].map((n) => ({ id: `th${n}`, state: "done", title: `Thread ${n}`, updatedAt: 1000 + n, preview: `Antwort ${n}`, project: { path: "/repo" } })) };
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => new Response(JSON.stringify(String(u).includes("/gone") ? {} : list), { status: 200 })) as typeof fetch;
  try {
    const h = new (T3Harness as any)({ id: "q", label: "Q", url: "http://t3.invalid", tokenFile });
    h.watch = async () => {};
    h.digest = async () => {};
    for (const n of [1, 2, 3]) _testSeed(h, { id: `t3-q~th${n}`, harness: "t3-q", native: `th${n}`, area: null, title: `Thread ${n}`, state: "running", stateAt: 1, createdAt: 0, updatedAt: 1 });
    h.bind((n: string, p: object) => _testReport("t3-q", n, p as any), ["th1", "th2", "th3"]);
    events.length = 0;
    await h.refresh();
    assert.equal(events.length, 3, "first read: each thread changed once");
    events.length = 0;
    for (let i = 0; i < 10; i++) await h.refresh();
    assert.equal(events.length, 0, "unchanged re-reads send nothing");
    list.sessions[1].updatedAt = 5000;
    await h.refresh();
    assert.deepEqual(events, ["t3-q~th2"]);
  } finally {
    globalThis.fetch = real;
  }
});
