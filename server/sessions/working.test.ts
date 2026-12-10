// The working line's words (web/src/lib/working.ts; the iPhone mirrors the table).
import { test } from "node:test";
import assert from "node:assert/strict";
import { activityWord } from "../../web/src/lib/working.ts";

test("Hermes and T3 steps become short German words", () => {
  assert.equal(activityWord(null), "Denkt nach");
  assert.equal(activityWord("denkt nach"), "Denkt nach");
  assert.equal(activityWord("schreibt"), "Fasse zusammen");
  assert.equal(activityWord("mcp__gmail__search_threads"), "Lese Mails");
  assert.equal(activityWord("search_files"), "Suche im Code");
  assert.equal(activityWord("Grep"), "Suche im Code");
  assert.equal(activityWord("Bash"), "Arbeite im Terminal");
  assert.equal(activityWord("Edit"), "Schreibe Code");
  assert.equal(activityWord("lädt Anhang 1 von 3"), "Lädt Anhang 1 von 3");
  assert.equal(activityWord("something_new"), "Arbeite");
});
