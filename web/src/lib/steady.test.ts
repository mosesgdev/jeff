import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUp } from "./steady.ts";

test("what comes above is scrolled away; room is held open where the list cannot scroll that far", () => {
  assert.deepEqual(makeUp(100, 500, 30), { scroll: 130, top: 0, bottom: 0 });
  assert.deepEqual(makeUp(0, -200, 30), { scroll: 30, top: 0, bottom: 230 }, "a short list: enough room to scroll by 30");
  assert.deepEqual(makeUp(500, 500, 30), { scroll: 530, top: 0, bottom: 30 });
  assert.deepEqual(makeUp(100, 500, -30), { scroll: 70, top: 0, bottom: 0 });
  assert.deepEqual(makeUp(10, 500, -30), { scroll: 0, top: 20, bottom: 0 }, "it cannot scroll above its top");
});
