// lib/cal/logic: Berlin ranges, moving and resizing on the 15-minute snap, collision columns, routine grouping, and the
// patch a form sends (only what changed; a move sends the times only; never guests).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "./cal/logic.ts";

const berlin = (y: number, m: number, d: number, h = 0, mi = 0) => L.zonedToEpoch({ y, m, d, h, mi });

test("week range: Monday to Sunday in Berlin, also across the October clock change", () => {
  const r = L.rangeFor("week", berlin(2026, 10, 28, 12));
  assert.equal(r.days.length, 7);
  assert.equal(L.dateStr(r.from), "2026-10-26");
  assert.equal(L.dateStr(r.to), "2026-11-02");
  const oct = L.rangeFor("week", berlin(2026, 10, 25, 12));
  assert.equal(L.dateStr(oct.days[6]), "2026-10-25");
  assert.equal(L.minutesOfDay(oct.days[6]), 0);
  assert.equal(L.rangeFor("month", berlin(2026, 12, 21)).days.length, 42);
});

test("moved: snaps to 15 minutes, moves across days, resize keeps at least 15 minutes", () => {
  const e = { start: berlin(2026, 12, 21, 9), end: berlin(2026, 12, 21, 10) };
  const m = L.moved(e, "move", 68, 2); // 68 min snaps to 75
  assert.equal(m.start, berlin(2026, 12, 23, 10, 15));
  assert.equal(m.end - m.start, 3_600_000);
  assert.equal(L.moved(e, "resize", -500, 0).end, e.start + 15 * 60_000);
});

test("packCollisions: overlapping events share the width", () => {
  const p = L.packCollisions([{ id: "a", startMin: 600, endMin: 690 }, { id: "b", startMin: 630, endMin: 690 }, { id: "c", startMin: 720, endMin: 780 }]);
  assert.deepEqual(p.get("a"), { column: 0, columns: 2 });
  assert.deepEqual(p.get("b"), { column: 1, columns: 2 });
  assert.deepEqual(p.get("c"), { column: 0, columns: 1 });
});

test("groupRoutineItems: runs closer than 30 minutes become one block", () => {
  const at = berlin(2026, 12, 21, 7);
  const it = (min: number) => ({ key: `k${min}`, routineKey: "default/x", profile: "default", id: "x", name: "X", at: at + min * 60_000, kind: "next" as const, status: "scheduled" as const, dense: false });
  const b = L.groupRoutineItems([it(0), it(10), it(20), it(120)]);
  assert.deepEqual(b.map((x) => x.count), [3, 1]);
});

test("inputFromForm: a patch carries only what changed, a create carries no guests and Meet only when ticked", () => {
  const ev = { title: "Weekly", allDay: false, start: berlin(2026, 12, 21, 9), end: berlin(2026, 12, 21, 10), location: "Büro", description: null, meetLink: null, recurrence: null, calendarId: "primary" } as unknown as L.CalEvent;
  const f = L.formFromEvent(ev);
  assert.deepEqual(L.inputFromForm({ ...f, title: "Weekly neu" }, ev), { title: "Weekly neu" });
  assert.deepEqual(L.inputFromForm({ ...f, startTime: "10:00", endTime: "11:00" }, ev), { start: berlin(2026, 12, 21, 10), end: berlin(2026, 12, 21, 11), allDay: false });
  const create = L.inputFromForm(f)!;
  assert.ok(!("attendees" in create) && !("meet" in create));
  assert.equal(L.inputFromForm({ ...f, meet: true })!.meet, true);
  assert.equal(L.inputFromForm({ ...f, endTime: "08:00" }), null, "end before start");
});
