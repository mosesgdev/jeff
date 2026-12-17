import assert from "node:assert/strict";
import { test } from "node:test";
import { keyAnswers, questionPrompts, t3Error } from "./t3.ts";

// As T3 0.0.45 stores a user_input_request's questions (orchestration_v2_projection_turn_items.payload_json).
const qs = [
  { id: "0", header: "Weg", question: "Welchen Weg nehmen wir?", options: [{ label: "A", description: "schnell" }, { label: "B" }] },
  { id: "1", question: "Gleich deployen?", options: [{ label: "Ja" }, { label: "Nein" }], multiSelect: false },
];

test("questionPrompts: each prompt carries T3's question id; without one, its position", () => {
  const ps = questionPrompts(qs);
  assert.deepEqual(ps.map((p) => p.id), ["0", "1"]);
  assert.equal(ps[0].question, "Welchen Weg nehmen wir?");
  assert.deepEqual(ps[0].options, [{ label: "A", description: "schnell" }, { label: "B", description: undefined }]);
  assert.deepEqual(questionPrompts([{ question: "x" }, { question: "y" }]).map((p) => p.id), ["0", "1"]);
  assert.deepEqual(questionPrompts([{ id: 7, question: "x" }]).map((p) => p.id), ["7"]);
});

test("keyAnswers: a question's text (old clients) becomes its id; an id stays", () => {
  assert.deepEqual(keyAnswers(qs, { "Welchen Weg nehmen wir?": "A" }), { "0": "A" });
  assert.deepEqual(keyAnswers(qs, { "Welchen Weg nehmen wir?": "B", "Gleich deployen?": "Ja" }), { "0": "B", "1": "Ja" });
  assert.deepEqual(keyAnswers(qs, { "0": "A", "1": "Nein" }), { "0": "A", "1": "Nein" });
  assert.deepEqual(keyAnswers(qs, { Weg: "A" }), { "0": "A" }); // by header
});

test("keyAnswers: questions unknown, keys go by position", () => {
  assert.deepEqual(keyAnswers(null, { "Welchen Weg?": "A" }), { "0": "A" });
  assert.deepEqual(keyAnswers(undefined, { "0": "A" }), { "0": "A" });
});

test("t3Error: T3's refusal in German", () => {
  assert.equal(t3Error(new Error("Answer each question before sending.")).message, "Bitte jede Frage beantworten");
  assert.equal(t3Error(new Error("anders")).message, "anders");
});
