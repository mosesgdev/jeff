import { test } from "node:test";
import assert from "node:assert/strict";
import { liteSessions, wantsLite } from "./lite.ts";

test("lite list drops only finished sessions' answers", () => {
  const list = [
    { id: "a", state: "done", answer: "long", title: "A" },
    { id: "b", state: "replied", answer: "read me", title: "B" },
    { id: "c", state: "waiting", answer: "q", title: "C" },
    { id: "d", state: "done", title: "D" },
  ];
  const out = liteSessions(list);
  assert.equal(JSON.stringify(out[0]), JSON.stringify({ id: "a", state: "done", title: "A" }));
  assert.equal(out[1], list[1]);
  assert.equal(out[2].answer, "q");
  assert.equal(out[3], list[3]);
  // the stored records stay whole
  assert.equal(list[0].answer, "long");
});

test("only ?lite=1 asks for it", () => {
  assert.equal(wantsLite(new URLSearchParams("lite=1")), true);
  assert.equal(wantsLite(new URLSearchParams("")), false);
  assert.equal(wantsLite(undefined), false);
});
