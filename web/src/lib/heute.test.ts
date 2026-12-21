import { test } from "node:test";
import assert from "node:assert/strict";
import { capacity, capacityLine, firstNames, minutes, proposeDay, renegotiation } from "./heute.ts";

const at = (h: number, m = 0) => new Date(2026, 11, 21, h, m).getTime();
const day = new Date(2026, 11, 21).getTime();

test("capacity: free from now between events, minus 1 h buffer; the most binding fit first", () => {
  const busy = [{ s: at(9), e: at(10) }, { s: at(14), e: at(14, 45) }];
  const c = capacity(at(12, 30), day, [8, 19], busy, [{ id: "a", effort: 90 }, { id: "b", effort: 90 }, { id: "c", effort: 15 }]);
  // 12:30–14:00 and 14:45–19:00
  assert.equal(minutes(c.free), "5 h 45");
  assert.equal(minutes(c.left), "4 h 45");
  assert.deepEqual(c.fits, ["a", "b", "c"]);
  const late = capacity(at(18, 30), day, [8, 19], busy, [{ id: "a", effort: 45 }]);
  assert.equal(late.left, 0);
  assert.deepEqual(late.fits, []);
  assert.deepEqual(capacityLine(late, 1), { free: "0 Min frei", rest: "nach 1 h Puffer · heute passt keine mehr" });
  const some = capacity(at(16), day, [8, 19], busy, [{ id: "a", effort: 90 }, { id: "b", effort: 90 }, { id: "c", effort: 15 }]);
  assert.deepEqual(some.fits, ["a", "c"]);
  assert.equal(capacityLine(some, 3).rest, "nach 1 h Puffer · 2 von 3 passen");
});

test("names and the renegotiation draft: neutral, a concrete day, nothing about guilt", () => {
  assert.equal(firstNames(["Niklas Kietaibl", "Rafael Kietaibl"]), "Niklas und Rafael");
  assert.equal(proposeDay(at(10)), "Mittwoch");
  assert.equal(proposeDay(new Date(2026, 11, 24, 10).getTime()), "Montag");
  const d = renegotiation([{ text: "Den Slideshow-Stand aktualisieren", to: ["Niklas Kietaibl", "Rafael Kietaibl"] }], at(10));
  assert.equal(d, "Hi Niklas, hi Rafael, „Slideshow-Stand aktualisieren“ habe ich nicht wie zugesagt geschafft. Ich schlage Mittwoch vor. Passt das für euch?");
  assert.match(renegotiation([{ text: "Footer-Text schicken", to: ["Viola Rotter"] }], at(10)), /für dich\?$/);
});
