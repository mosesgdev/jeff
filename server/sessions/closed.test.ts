// A session Alex closed ("Erledigt", in the Eingang, a Bereich or the session) stays closed everywhere:
// a late "turn ended" from the harness must not bring it back. Writing to it opens it again.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, sessionList } = await import("./index.ts");

const h = { id: "fake", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {} };
const get = (id: string) => sessionList().find((s) => s.id === id)!;

test("a harness report does not reopen a closed session", () => {
  _testSeed(h as any, { id: "fake~c1", harness: "fake", native: "c1", area: null, title: "t", state: "done", closedAt: 5, stateAt: 5, createdAt: 0, updatedAt: 5 });
  _testReport("fake", "c1", { state: "replied", preview: "spät" });
  assert.equal(get("fake~c1").state, "done");
  assert.equal(get("fake~c1").stateAt, 5);
  assert.equal(get("fake~c1").preview, "spät");
});

test("a new answer moves stateAt; the same state does not", () => {
  _testSeed(h as any, { id: "fake~c2", harness: "fake", native: "c2", area: null, title: "t", state: "running", stateAt: 1, createdAt: 0, updatedAt: 1 });
  _testReport("fake", "c2", { state: "replied" });
  const at = get("fake~c2").stateAt!;
  assert.ok(at > 1);
  _testReport("fake", "c2", { state: "replied", preview: "nochmal" });
  assert.equal(get("fake~c2").stateAt, at);
});
