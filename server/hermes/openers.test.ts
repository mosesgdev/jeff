import { test } from "node:test";
import assert from "node:assert/strict";
import { openerFor, openerText, setOpener } from "./openers.ts";

test("a started session's first message stands in until Hermes stored a user turn, then never again", () => {
  setOpener("s1", "Hallo Jeff");
  assert.equal(openerText("s1"), "Hallo Jeff");
  assert.equal(openerFor("s1", false), "Hallo Jeff");
  assert.equal(openerFor("s1", false), "Hallo Jeff");
  assert.equal(openerFor("s1", true), null);
  assert.equal(openerFor("s1", false), null);
  assert.equal(openerText("s1"), null);
  assert.equal(openerFor("unknown", false), null);
});
