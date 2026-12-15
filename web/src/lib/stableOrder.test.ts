// A list's order holds still while Alex works in it (lib/stableOrder.ts, DESIGN.md "Sessionliste: Ordnung").
import { test } from "node:test";
import assert from "node:assert/strict";
import { stableOrder } from "./stableOrder.ts";

const id = (s: string) => s;

test("without a held order: the order given", () => {
  assert.deepEqual(stableOrder(undefined, ["b", "a"], id), ["b", "a"]);
});

test("held: the old places win over a new sort", () => {
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "a", "b"], id), ["a", "b", "c"]);
});

test("a new one comes in at the top, a gone one leaves without moving the rest", () => {
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "x", "a"], id), ["x", "a", "c"]);
});

test("idempotent: arranging its own result changes nothing", () => {
  const once = stableOrder(["a", "b"], ["y", "b", "x", "a"], id);
  assert.deepEqual(stableOrder(once, ["b", "a", "x", "y"], id), once);
});
