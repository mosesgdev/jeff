import { test } from "node:test";
import assert from "node:assert/strict";
import { pageName, placeHint } from "./place.ts";

test("page names: the Bereich by its label, comms only by their page", () => {
  assert.equal(pageName("bereich:nord/messe", "Kunde Nord"), "Bereich Kunde Nord");
  assert.equal(pageName("heute"), "Heute");
  assert.equal(pageName("buzz"), "Buzz");
  assert.equal(pageName("session:hermes~x"), "Session");
});
test("the hint names page, project and session with its id, and says that it assigns nothing", () => {
  const h = placeHint({ page: "Bereich Kunde Nord", project: "Messe", session: { id: "hermes~a", title: "Angebot\nprüfen" } })!;
  assert.match(h, /Seite: Bereich Kunde Nord · Projekt Messe/);
  assert.match(h, /„Angebot prüfen“ \(Id hermes~a\)/);
  assert.match(h, /ordnet dieses Gespräch nichts zu/);
  assert.ok(h.length < 700);
  assert.equal(placeHint(null), null);
});
