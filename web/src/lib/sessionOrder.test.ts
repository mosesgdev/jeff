// The Bereich list's order and the btw naming (lib/sessionOrder.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeOf, btwTitle, byActivity, lastActive } from "./sessionOrder.ts";

test("activity: the agent's own time, then the state's, never a sync's updatedAt first", () => {
  assert.equal(activeOf({ activeAt: 5, stateAt: 3, updatedAt: 9 }), 5);
  assert.equal(activeOf({ stateAt: 3, updatedAt: 9 }), 3);
  assert.equal(activeOf({ updatedAt: 9 }), 9);
});

test("a child's activity counts for its parent", () => {
  assert.equal(lastActive({ stateAt: 10, updatedAt: 10 }, [{ activeAt: 50, updatedAt: 0 }, { activeAt: 20, updatedAt: 0 }]), 50);
  assert.equal(lastActive({ stateAt: 10, updatedAt: 10 }), 10);
});

test("newest first, parents by their newest child", () => {
  const kids: Record<string, { activeAt: number; updatedAt: number }[]> = { a: [{ activeAt: 90, updatedAt: 0 }] };
  const rows = [
    { id: "a", stateAt: 10, updatedAt: 10 },
    { id: "b", stateAt: 60, updatedAt: 60 },
    { id: "c", stateAt: 30, updatedAt: 30 },
  ];
  assert.deepEqual(rows.sort(byActivity((s) => lastActive(s, kids[s.id]))).map((s) => s.id), ["a", "b", "c"]);
  const ks = [{ id: "k9", activeAt: 9, updatedAt: 0 }, { id: "k4", activeAt: 4, updatedAt: 0 }, { id: "k1", activeAt: 12, updatedAt: 0 }];
  assert.deepEqual(ks.sort(byActivity()).map((k) => k.id), ["k1", "k9", "k4"]);
});

test("btw: always the badge, never /btw in the title", () => {
  assert.deepEqual(btwTitle({ title: "/btw Nebenfrage neben der Session" }), { btw: true, title: "Nebenfrage neben der Session" });
  assert.deepEqual(btwTitle({ title: "/BTW: was ist mit X?" }), { btw: true, title: "was ist mit X?" });
  assert.deepEqual(btwTitle({ title: "Test-Abfrage nach Haiku", side: true }), { btw: true, title: "Test-Abfrage nach Haiku" });
  assert.deepEqual(btwTitle({ title: "Tab-Logik und /btw Sub-Sessions" }), { btw: false, title: "Tab-Logik und /btw Sub-Sessions" });
  assert.deepEqual(btwTitle({ title: "/btw", side: true }), { btw: true, title: "Nebenfrage" });
});
