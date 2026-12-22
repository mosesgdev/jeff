// Buzz's typing rules (typing-protocol.ts, relay/typing.ts): what Jeff sends and which received events count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { typingScope, typingTemplate } from "./typing.ts";

const R = "a".repeat(64);
const M = "b".repeat(64);
const now = 1_000_000;

test("Alex's typing event carries the place only", () => {
  assert.deepEqual(typingTemplate("ch-1", null), { kind: 20002, content: "", tags: [["h", "ch-1"]] });
  assert.deepEqual(typingTemplate("ch-1", R).tags, [["h", "ch-1"], ["e", R, "", "reply"]]);
  assert.throws(() => typingTemplate("bad channel", null));
});

test("received: a person in a channel or thread, an agent's pulse, and what Buzz drops", () => {
  const ev = (tags: string[][], o: Partial<{ content: string; created_at: number }> = {}) => ({ kind: 20002, content: "", created_at: now, tags, ...o });
  assert.deepEqual(typingScope(ev([["h", "c"]]), now), { channel: "c", root: null });
  assert.deepEqual(typingScope(ev([["h", "c"], ["e", R, "", "reply"]]), now), { channel: "c", root: R });
  assert.deepEqual(typingScope(ev([["h", "c"], ["e", R, "", "root"], ["e", M, "", "reply"]]), now), { channel: "c", root: R });
  assert.equal(typingScope(ev([["h", "c"]], { content: "draft" }), now), undefined, "never text");
  assert.equal(typingScope(ev([["h", "c"]], { created_at: now - 9 }), now), undefined, "older than 8 s");
  assert.equal(typingScope(ev([["h", "c"]], { created_at: now + 30 }), now), undefined, "from the future");
  assert.equal(typingScope(ev([["h", "c"], ["h", "d"]]), now), undefined);
  assert.equal(typingScope(ev([["h", "c"], ["e", R, "", "root"]]), now), undefined, "a root without its reply");
  assert.equal(typingScope(ev([["h", "c"], ["e", "xyz", "", "reply"]]), now), undefined);
});
