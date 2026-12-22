import test from "node:test";
import assert from "node:assert/strict";
import { approvalText, scopeApproval, APPROVAL_MAX } from "./approval.ts";
import type { SessionRecord } from "./types.ts";

test("approvalText keeps the whole text with its line breaks", () => {
  const long = "Als Jeff senden?\n\n" + "Wort ".repeat(120).trim() + "\n- eins\n- zwei";
  assert.equal(approvalText({ description: long }), long);
  assert.equal(approvalText({ command: "git push  \r\n" }), "git push");
  assert.equal(approvalText({ description: "  ", command: "rm -rf build" }), "rm -rf build");
  assert.equal(approvalText({}), null);
  assert.equal(approvalText({ description: "x".repeat(APPROVAL_MAX + 1) }), null, "too long to show in full: none");
});

test("scopeApproval drops the text with any other state or a wait without one", () => {
  const run: Partial<SessionRecord> = { state: "running" };
  scopeApproval(run);
  assert.ok("approval" in run && run.approval === undefined);
  const ask: Partial<SessionRecord> = { state: "waiting", preview: "Frage?" };
  scopeApproval(ask);
  assert.ok("approval" in ask && ask.approval === undefined);
  const ok: Partial<SessionRecord> = { state: "waiting", approval: "git push" };
  scopeApproval(ok);
  assert.equal(ok.approval, "git push");
  const title: Partial<SessionRecord> = { title: "x" };
  scopeApproval(title);
  assert.ok(!("approval" in title), "a patch without a state leaves it alone");
});
