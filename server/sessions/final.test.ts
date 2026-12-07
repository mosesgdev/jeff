// Cards may only show a finished turn's final, visible answer: never thoughts, tool output or the lines
// Jeff says between steps, and nothing while the turn still works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalTurn, stateTurn } from "./final.ts";

const call = { tool_calls: [{ id: "1", function: { name: "terminal" } }] };

test("a running turn (last message a tool call or a tool result) has no answer yet", () => {
  assert.equal(finalTurn([{ role: "user", content: "hol die Transkription" }, { role: "assistant", content: "Media endpoint exists. 762 MB zip — download on MacBook, then copy.", ...call }]), null);
  assert.equal(finalTurn([{ role: "user", content: "x" }, { role: "assistant", content: "", ...call }, { role: "tool", content: "762 MB" }]), null);
});

test("the answer is only the final messages after the last step, never the lines between steps", () => {
  const t = finalTurn([
    { role: "user", content: "hol die Transkription" },
    { role: "assistant", content: "Media endpoint exists. 762 MB zip — download on MacBook, then copy.", ...call },
    { role: "tool", content: "ok" },
    { role: "assistant", content: "Die Transkription liegt jetzt im Vault." },
  ]);
  assert.deepEqual(t, { role: "assistant", text: "Die Transkription liegt jetzt im Vault." });
});

test("a thought-only message and notes are skipped; Alex's own last message is the user's", () => {
  assert.deepEqual(finalTurn([{ role: "assistant", content: "Fertig." }, { role: "assistant", content: "" }]), { role: "assistant", text: "Fertig." });
  assert.deepEqual(finalTurn([{ role: "assistant", content: "Fertig." }, { role: "user", content: "Danke" }]), { role: "user", text: "Danke" });
  assert.deepEqual(finalTurn([{ role: "assistant", content: "Fertig." }, { role: "assistant", content: "Kontext komprimiert", display_kind: "note" }]), { role: "assistant", text: "Fertig." });
});

test("for the session state, a turn still working counts as Alex's message being the latest", () => {
  const working = [{ role: "assistant", content: "Alte Antwort." }, { role: "user", content: "Ja mach weiter" }, { role: "assistant", content: "", ...call }, { role: "tool", content: "73 convex/schema.ts" }];
  assert.equal(finalTurn(working), null);
  assert.deepEqual(stateTurn(working), { role: "user", text: "Ja mach weiter" });
  assert.deepEqual(stateTurn([{ role: "user", content: "x" }, { role: "assistant", content: "Fertig." }]), { role: "assistant", text: "Fertig." });
  assert.equal(stateTurn([{ role: "assistant", content: "" }]), null);
});
