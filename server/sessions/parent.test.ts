// Main session → orchestrator → worker: a child session (a T3 run a Hermes session started) reports each
// new answer, question or failure back to its parent, once, inside Jeff. Nothing goes to Buzz.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
process.env.JEFF_REPORT_WAIT_MS = "20";
const { _testSeed, _testReport, sessionList, setParent, reportText } = await import("./index.ts");

const sent: { native: string; text: string }[] = [];
const fake = (id: string) => ({ id, online: () => true, start: async () => ({ native: "x" }), send: async (native: string, text: string) => void sent.push({ native, text }), stop: async () => {} });
const now = Date.now();
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const get = (id: string) => sessionList().find((s) => s.id === id)!;

_testSeed(fake("hermes") as any, { id: "hermes~p1", harness: "hermes", native: "p1", area: "immo", title: "Orchestrator", state: "replied", stateAt: now - 1000, createdAt: now - 5000, updatedAt: now - 1000 });
_testSeed(fake("t3-mac") as any, { id: "t3-mac~c1", harness: "t3-mac", native: "c1", area: "immo", title: "Onboarding", state: "running", parent: "hermes~p1", stateAt: now - 1000, createdAt: now - 5000, updatedAt: now - 1000 });

test("a child's answer goes to its parent once, and the parent runs again", async () => {
  _testReport("t3-mac", "c1", { state: "replied", preview: "PR offen", lastAnswer: "PR #12 ist offen, alle 19 Punkte umgesetzt." });
  _testReport("t3-mac", "c1", { note: "PR #12 · offen" }); // same answer, more detail: no second report
  await wait();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].native, "p1");
  assert.match(sent[0].text, /Rückmeldung aus Unter-Session/);
  assert.match(sent[0].text, /Session-Id: t3-mac~c1/);
  assert.equal(get("hermes~p1").state, "running");
});

test("a question and a failure report too; running does not", async () => {
  sent.length = 0;
  _testReport("t3-mac", "c1", { state: "running" });
  await wait();
  assert.equal(sent.length, 0);
  _testReport("t3-mac", "c1", { state: "failed", preview: "Build bricht" });
  await wait();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /hängt fest/);
});

test("a state that moved on before the wait ends is not reported", async () => {
  sent.length = 0;
  _testReport("t3-mac", "c1", { state: "replied", lastAnswer: "Zwischenstand" });
  _testReport("t3-mac", "c1", { state: "running" });
  await wait();
  assert.equal(sent.length, 0);
});

test("a session without a parent reports nothing", async () => {
  sent.length = 0;
  setParent("t3-mac~c1", null);
  _testReport("t3-mac", "c1", { state: "replied", lastAnswer: "fertig" });
  await wait();
  assert.equal(sent.length, 0);
});

test("the report names the open question and its options", () => {
  const text = reportText({ id: "t3-mac~c2", harness: "t3-mac", native: "c2", area: null, title: "X", state: "waiting", ask: { question: "Migration anwenden?", options: [{ label: "Ja" }, { label: "Nein" }] }, createdAt: 0, updatedAt: 0 });
  assert.match(text, /Frage: Migration anwenden\? \(Optionen: Ja, Nein\)/);
  assert.match(text, /von der Jeff-App, nicht von Alex/);
});

test("a rate-limit failure the agent moved to team-make: the parent gets the short note, not 'hängt fest'", async () => {
  sent.length = 0;
  setParent("t3-mac~c1", "hermes~p1");
  _testReport("t3-mac", "c1", { state: "running" });
  await wait();
  sent.length = 0;
  const at = Date.now();
  _testReport("t3-mac", "c1", { state: "failed", preview: "Claude API rate limit reached. Try again later.", fallback: { at, text: "Rate-Limit auf team-immo: auf team-make umgestellt und fortgesetzt." } });
  _testReport("t3-mac", "c1", { state: "running", fallback: { at, text: "Rate-Limit auf team-immo: auf team-make umgestellt und fortgesetzt." } });
  await wait();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /auf team-make umgestellt/);
  assert.doesNotMatch(sent[0].text, /hängt fest/);
  // team-make at the limit too: the agent drops the note, the failure reports honestly.
  sent.length = 0;
  _testReport("t3-mac", "c1", { state: "failed", preview: "Claude API rate limit reached. Try again later.", fallback: undefined });
  await wait();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /hängt fest/);
});
