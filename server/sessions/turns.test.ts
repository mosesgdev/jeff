import { test } from "node:test";
import assert from "node:assert/strict";
import { stepTurns } from "./turns.ts";

test("a turn keeps its words, steps and time; notes and empty rows are none", () => {
  const t = stepTurns([
    { role: "user", content: "Los\n\n[Jeff · App]\nHinweis", timestamp: 100 },
    { role: "assistant", content: "Ich sehe nach.", reasoning: "Hm", timestamp: 110, tool_calls: [{ id: "c1", function: { name: "terminal", arguments: '{"command":"ls -la"}' } }] },
    { role: "tool", tool_call_id: "c1", content: "a.txt" },
    { role: "x", content: "?" },
    { role: "assistant", content: "Model", display_kind: "model_switch" },
    { role: "assistant", content: [{ type: "text", text: "Fertig." }], timestamp: 260 },
    { role: "user", content: "Danke" },
    { role: "assistant", content: "Gern." },
  ]);
  assert.deepEqual(t.map((x) => [x.role, x.text]), [["user", "Los"], ["assistant", "Ich sehe nach.\n\nFertig."], ["user", "Danke"], ["assistant", "Gern."]]);
  const a = t[1];
  assert.ok(a.role === "assistant");
  assert.equal(a.took, 160);
  assert.deepEqual(a.items.map((x) => x.kind), ["thinking", "assistant", "tool", "assistant"]);
  assert.deepEqual(a.items[2], { id: "c1", kind: "tool", name: "terminal", title: "ls -la", input: '{\n  "command": "ls -la"\n}', output: "a.txt", status: "done" });
  const last = t[3];
  assert.ok(last.role === "assistant" && last.took === undefined, "no times: none made up");
});

test("joined messages stand one by one; an answer to a question starts a run of its own, with its own time", () => {
  const t = stepTurns([
    { role: "user", content: "a\n\n[Jeff · App]\nx\nDiese Notiz kommt von der App, nicht von Alex.\n\nb", timestamp: 100 },
    { role: "assistant", content: "Ich frage.", timestamp: 105, tool_calls: [{ id: "q", function: { name: "clarify", arguments: "{}" } }, { id: "l", function: { name: "terminal", arguments: "{}" } }] },
    { role: "tool", tool_name: "clarify", tool_call_id: "q", content: JSON.stringify({ responses: [{ status: "answered", user_response: "ja" }] }), timestamp: 900 },
    { role: "tool", tool_name: "terminal", tool_call_id: "l", content: "spät", timestamp: 901 },
    { role: "assistant", content: "Gut.", timestamp: 910 },
  ]);
  assert.deepEqual(t.map((x) => [x.role, x.text]), [["user", "a"], ["joined", "b"], ["assistant", "Ich frage."], ["answer", "ja"], ["assistant", "Gut."]]);
  const [first, second] = t.filter((x) => x.role === "assistant");
  assert.deepEqual([first.took, second.took], [5, 10], "the wait for Alex is nobody's work");
  assert.equal(first.items.find((x) => x.id === "l" && x.kind === "tool" && x.output === "spät")?.id, "l", "a late result still finds its step");
});
