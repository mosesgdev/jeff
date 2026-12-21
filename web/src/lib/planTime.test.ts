// Kalender → Planen arithmetic (lib/planTime.ts): free stretches of the working day, moving and resizing blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { atHour, dur, freeGaps, H, moved, perArea, resized } from "./planTime.ts";

const day = new Date(2026, 11, 22).getTime(); // local midnight
const at = (h: number) => atHour(day, h);

test("free stretches: inside the working day, between events, at least 30 minutes", () => {
  const busy = [
    { s: at(9), e: at(9.5) },
    { s: at(9.25), e: at(10) }, // overlaps the first
    { s: at(10.25), e: at(12) }, // leaves 15 min: too short
    { s: at(18.5), e: at(21) }, // past the end
  ];
  assert.deepEqual(freeGaps(day, busy, [8, 19]), [
    { s: at(8), e: at(9) },
    { s: at(12), e: at(18.5) },
  ]);
  assert.deepEqual(freeGaps(day, [], [8, 19]), [{ s: at(8), e: at(19) }]);
  assert.deepEqual(freeGaps(day, [{ s: at(7), e: at(20) }], [8, 19]), []);
});

test("durations as the plan view writes them", () => {
  assert.equal(dur(45 * 60_000), "45 min");
  assert.equal(dur(H), "1 h");
  assert.equal(dur(1.5 * H), "1 h 30");
});

test("move: 15-minute steps, inside the day", () => {
  const b = { s: at(9), e: at(10) };
  assert.deepEqual(moved(b, 0.4 * H, day, day + 24 * H), { s: at(9.5), e: at(10.5) });
  assert.deepEqual(moved(b, -20 * H, day, day + 24 * H), { s: day, e: day + H });
  assert.deepEqual(moved(b, 20 * H, day, day + 24 * H), { s: day + 23 * H, e: day + 24 * H });
});

test("resize: at least 30 minutes, not past the day", () => {
  const b = { s: at(9), e: at(10) };
  assert.deepEqual(resized(b, 0.5 * H, day + 24 * H), { s: at(9), e: at(10.5) });
  assert.deepEqual(resized(b, -2 * H, day + 24 * H), { s: at(9), e: at(9.5) });
});

test("planned time per Bereich, only inside the range, biggest first", () => {
  const r = perArea(
    [
      { s: at(8), e: at(9), area: "jeff" },
      { s: at(10), e: at(12), area: "immo" },
      { s: at(13), e: at(13.5), area: null },
      { s: day + 30 * H, e: day + 31 * H, area: "immo" },
    ],
    day,
    day + 24 * H,
  );
  assert.deepEqual(r, [
    { area: "immo", ms: 2 * H },
    { area: "jeff", ms: H },
    { area: "", ms: 0.5 * H },
  ]);
});
