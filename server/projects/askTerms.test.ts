import assert from "node:assert/strict";
import { test } from "node:test";
import { askedFor, dayStart } from "./askTerms.ts";

const now = Date.parse("2026-12-29T10:00:00Z"); // a Tuesday
const at = (iso: string) => Date.parse(iso);

test("filler goes, topic words stay as stems, the project's own name says nothing", () => {
  const a = askedFor("Kannst du mir bitte sagen, warum die Anmeldungen für Büros im Projekt Kran so lange dauern?", now, ["Kran"]);
  assert.deepEqual(a.terms.map((t) => t.word), ["Anmeldungen", "Büros", "lange", "dauern"]);
  assert.equal(a.terms[0].forms, "anmeld");
  assert.equal(a.status, false);
  assert.equal(a.since, null);
});

test("PR and ticket numbers weigh most; a date is a time, not a number", () => {
  const a = askedFor("Ist PR #2107 seit 24.12.2026 gemergt, und was ist mit IM-1833?", now);
  assert.deepEqual(a.terms.filter((t) => t.weight === 3).map((t) => t.word), ["#2107", "1833"]);
  assert.ok(!a.terms.some((t) => t.forms === "2026"));
  assert.equal(a.since, at("2026-12-23T23:00:00Z"));
  assert.equal(a.status, false);
});

test("questions without a topic are status questions", () => {
  for (const q of ["Was ist seit gestern live?", "Wie ist der Stand?", "Was gibt es Neues?", "Was ist heute passiert", "Was ist seit gestern auf Prod live?"]) assert.equal(askedFor(q, now).status, true, q);
  const a = askedFor("Was ist seit gestern auf Prod live?", now);
  assert.match(a.terms[0].forms, /prod\|produktion/);
  assert.ok(a.terms.every((t) => t.weak));
});

test("times, in Berlin days", () => {
  const since = (q: string) => askedFor(q, now).since;
  assert.equal(since("seit gestern"), at("2026-12-27T23:00:00Z"));
  assert.equal(since("heute"), at("2026-12-28T23:00:00Z"));
  assert.equal(since("in den letzten 3 Tagen"), at("2026-12-25T23:00:00Z"));
  assert.equal(since("diese Woche"), at("2026-12-27T23:00:00Z"));
  assert.equal(since("letzte Woche"), at("2026-12-20T23:00:00Z"));
  assert.equal(since("seit Freitag"), at("2026-12-24T23:00:00Z"));
  assert.equal(since("letzten 6 Stunden"), now - 6 * 3600_000);
  // Summer time, and shortly after midnight in Berlin.
  assert.equal(dayStart(at("2026-07-10T22:30:00Z")), at("2026-07-10T22:00:00Z"));
});
