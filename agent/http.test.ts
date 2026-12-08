import assert from "node:assert/strict";
import { test } from "node:test";
import { secretAnswer } from "./http.ts";

test("secretAnswer: one value, several fields, or a no; anything else is refused", () => {
  assert.deepEqual(secretAnswer({ secret: "  abc  " }), { secret: "abc" });
  assert.deepEqual(secretAnswer({ values: { email: "a@b.c", password: "x" } }), { values: { email: "a@b.c", password: "x" } });
  assert.deepEqual(secretAnswer({ decline: true }), { decline: true });
  assert.equal(secretAnswer({ secret: "   " }), null);
  assert.equal(secretAnswer({ values: { a: 1 } }), null);
  assert.equal(secretAnswer({ values: {} }), null);
  assert.equal(secretAnswer("abc"), null);
  assert.equal(secretAnswer(null), null);
});
