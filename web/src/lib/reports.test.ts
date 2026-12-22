import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReport } from "./reports.ts";

test("a child's report: its name, its state, its id", () => {
  const r = parseReport("[Rückmeldung aus Unter-Session] T3 „Muster: Knopf reparieren“ hat geantwortet.\nStand: live\n\nFertig.\n\nSession-Id: s_abc123. Prüf das Ergebnis …");
  assert.deepEqual(r, { kind: "report", title: "Muster: Knopf reparieren", id: "s_abc123", what: "hat geantwortet" });
});

test("a note and a failed queued start", () => {
  assert.deepEqual(parseReport("[Hinweis aus Unter-Session] Hermes „Liste“: baut gerade\nSession-Id: s_1. Nichts zu tun"), { kind: "note", title: "Liste", id: "s_1", what: "baut gerade" });
  assert.deepEqual(parseReport("[Hinweis aus der Warteschlange] „Export“ konnte nicht starten: kaputt\nDie Aufgabe …"), { kind: "queue", title: "Export", id: null, what: "konnte nicht starten" });
});

test("Alex' own words stay as they are", () => {
  assert.equal(parseReport("Bitte prüf die Rückmeldung"), null);
  assert.equal(parseReport("[Rückmeldung] ohne Namen"), null);
});
