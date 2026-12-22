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

import { buffers, busyNow, focusSlot, gapEnd, stepOf } from "./heute.ts";

test("Jetzt is Alex's own step, never the building itself", () => {
  const nr = ["Niklas Kietaibl", "Rafael Kietaibl"];
  assert.deepEqual(stepOf({ text: "Das Energieausweis-Feld für die Pflicht ab 2027 umsetzen", to: nr }), { kind: "delegieren", label: "An Jeff geben: Energieausweis-Feld für die Pflicht ab 2027 umsetzen", min: 15 });
  assert.equal(stepOf({ text: "Voice Mode mit echtem Anruf testen („Worum geht es hier?“)", to: ["Jeff"] }).kind, "testen");
  assert.equal(stepOf({ text: "Entscheiden, ob das Website-Mockup als Vorschau auf Cloudflare Pages kommt", to: ["Jeff"] }).kind, "entscheiden");
  assert.equal(stepOf({ text: "Footer-Text mit Feldern im Chat schicken", to: ["Viola Rotter"] }).label, "Schreiben an Viola: Footer-Text mit Feldern im Chat schicken");
  assert.equal(stepOf({ text: "Planung 2027 besprechen, im nächsten Gespräch", to: ["Jeff"] }).kind, "besprechen");
});

test("the gap now, buffers after focus and at the end of the day, a free hour for side projects", () => {
  const end = at(19);
  const busy = [{ s: at(9), e: at(10) }, { s: at(14), e: at(14, 45) }];
  assert.equal(gapEnd(at(12, 30), busy, end), at(14));
  assert.equal(gapEnd(at(15), busy, end), end);
  assert.equal(busyNow(at(9, 30), busy), true);
  assert.deepEqual(buffers(at(12), [{ s: at(14), e: at(14, 45) }], end), [{ s: at(14, 45), e: at(15) }, { s: at(18), e: at(19) }]);
  assert.deepEqual(focusSlot(at(12, 30), busy, end), { s: at(12, 45), e: at(13, 45) });
  assert.deepEqual(focusSlot(at(13), busy, end), { s: at(15), e: at(16) });
  assert.equal(focusSlot(at(17, 30), busy, end), null);
});
