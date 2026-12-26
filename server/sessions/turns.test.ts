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
