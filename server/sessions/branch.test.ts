// /btw and /branch: a copy of a session gets the question; the original session gets nothing, not when the
// copy starts and not when it answers. An unreachable harness is a clear message, not a silent failure.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
process.env.JEFF_REPORT_WAIT_MS = "20";
const { _testSeed, _testReport, _testNamer, branchSession, sessionList, sideTitle } = await import("./index.ts");
const { historyPrompt, BTW_MARK, BTW_ASK } = await import("./hermes.ts");

const sent: { native: string; text: string }[] = [];
const branched: { native: string; o: any }[] = [];
let online = true;
let fail: Error | null = null;
const fake = {
  id: "hermes",
  online: () => online,
  start: async () => ({ native: "x" }),
  send: async (native: string, text: string) => void sent.push({ native, text }),
  stop: async () => {},
  branch: async (native: string, o: any) => {
    if (fail) throw fail;
    branched.push({ native, o });
    return { native: `b${branched.length}`, profile: "default", copied: true };
  },
};
const now = Date.now();
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const get = (id: string) => sessionList().find((s) => s.id === id)!;
_testNamer(async () => null);
_testSeed(fake as any, { id: "hermes~main", harness: "hermes", native: "main", area: "immo", title: "Angebot Müller", state: "running", stateAt: now - 1000, project: "mueller", createdAt: now - 5000, updatedAt: now - 1000 });

test("/btw makes a side child with parent and side; the question goes to the copy only", async () => {
  const s = await branchSession("hermes~main", { side: true, prompt: "Wie hoch war nochmal die Provision?" });
  assert.equal(s.parent, "hermes~main");
  assert.equal(s.side, true);
  assert.equal(s.branch, undefined);
  assert.equal(s.area, "immo");
  assert.equal(s.project, "mueller");
  assert.equal(s.title, "Wie hoch war nochmal die Provision?");
  assert.equal(s.forkQuestion, "Wie hoch war nochmal die Provision?");
  assert.equal(branched.at(-1)!.native, "main");
  assert.equal(branched.at(-1)!.o.prompt, "Wie hoch war nochmal die Provision?");
  assert.equal(branched.at(-1)!.o.side, true);
  assert.equal(sent.length, 0, "nothing is sent into the main session");
  assert.equal(get("hermes~main").state, "running", "the main session keeps working");
});

test("the side question's answers never reach the main session", async () => {
  _testReport("hermes", "b1", { state: "replied", lastAnswer: "3 % zzgl. USt." });
  _testReport("hermes", "b1", { state: "waiting", preview: "Frage" });
  _testReport("hermes", "b1", { state: "failed", preview: "kaputt" });
  await wait();
  assert.equal(sent.length, 0);
});

test("/branch makes a full copy: parent kept, not side, never reports back", async () => {
  const s = await branchSession("hermes~main", { side: false });
  assert.equal(s.parent, "hermes~main");
  assert.equal(s.branch, true);
  assert.equal(s.side, undefined);
  assert.equal(s.title, "Angebot Müller (Abzweig)");
  assert.equal(s.state, "replied");
  _testReport("hermes", s.native, { state: "replied", lastAnswer: "weiter" });
  await wait();
  assert.equal(sent.length, 0);
});

test("an unreachable gateway is a clear message, and nothing is created", async () => {
  const before = sessionList().length;
  online = false;
  await assert.rejects(branchSession("hermes~main", { side: true, prompt: "Frage" }), (e: any) => e.status === 503 && /Hermes ist gerade nicht erreichbar\. Die Nebenfrage konnte nicht starten\./.test(e.message));
  online = true;
  fail = new Error("Hermes gateway not connected");
  await assert.rejects(branchSession("hermes~main", { side: true, prompt: "Frage" }), (e: any) => e.status === 503 && /nicht erreichbar/.test(e.message));
  fail = new Error("session_busy");
  await assert.rejects(branchSession("hermes~main", { side: false }), (e: any) => e.status === 502 && /Der Abzweig konnte nicht starten/.test(e.message));
  fail = null;
  assert.equal(sessionList().length, before);
  assert.equal(sent.length, 0);
});

test("/btw without a question is refused (the page opens an empty pane instead)", async () => {
  await assert.rejects(branchSession("hermes~main", { side: true, prompt: "  " }), (e: any) => e.status === 400);
});

test("a long question becomes a short title", () => {
  const t = sideTitle("Kannst du mir bitte noch einmal ganz genau erklären, warum wir beim Angebot für Müller die Provision anders berechnet haben?");
  assert.ok(t.length <= 72 && t.endsWith(" …"));
});

test("the history copy (main session mid-turn) carries the history and then the question", () => {
  const p = historyPrompt([{ role: "user", text: "Merke dir 4711" }, { role: "assistant", text: "OK" }], "Angebot Müller", "Welche Zahl?");
  assert.ok(p.startsWith(`${BTW_MARK} „Angebot Müller“`));
  assert.match(p, /Alex: Merke dir 4711\n\nJeff: OK/);
  assert.ok(p.endsWith(`${BTW_ASK}\n\nWelche Zahl?`));
  const long = historyPrompt(Array.from({ length: 50 }, (_, i) => ({ role: "user" as const, text: `Nachricht ${i} ` + "x".repeat(100) })), "T", "F", 1000);
  assert.ok(long.length < 1400);
  assert.match(long, /Nachricht 49/);
});
