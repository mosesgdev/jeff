// A list's order holds still while Alex works in it (lib/stableOrder.ts, DESIGN.md "Sessionliste: Ordnung").
import { test } from "node:test";
import assert from "node:assert/strict";
import { openedOff, stableOrder, type OpenedOff } from "./stableOrder.ts";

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

test("the open session keeps its row only when it was already erledigt as it opened", () => {
  const steps = (seq: [string | null, boolean | undefined][]) => {
    let m: OpenedOff = null;
    return seq.map(([id, off]) => !!(m = openedOff(m, id, off))?.off);
  };
  // opened active, then Erledigt: no hold, the row goes at once
  assert.deepEqual(steps([["a", false], ["a", true]]), [false, false]);
  // opened from "N erledigt": held; Wieder öffnen, then Erledigt again: gone
  assert.deepEqual(steps([["a", true], ["a", true], ["a", false], ["a", true]]), [true, true, false, false]);
  // another session opens: judged anew; not known yet: no decision
  assert.deepEqual(steps([["a", true], ["b", false], ["b", undefined], ["c", undefined], ["c", true]]), [true, false, false, false, true]);
});
