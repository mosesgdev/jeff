import assert from "node:assert/strict";
import { test } from "node:test";
import { answerKey, answersFor, t3ErrorText } from "./t3answer.ts";

test("answersFor: keyed by question id, text only when an older agent sends no id", () => {
  const ps = [{ id: "0", question: "Welcher Weg?" }, { id: "1", question: "Deployen?" }];
  assert.deepEqual(answersFor(ps, (i) => ["A", "Ja"][i]), { "0": "A", "1": "Ja" });
  assert.deepEqual(answersFor([{ question: "Welcher Weg?" }], () => "A"), { "Welcher Weg?": "A" });
});

test("answersFor: nothing goes out until every question has an answer", () => {
  assert.equal(answersFor([{ id: "0", question: "a" }, { id: "1", question: "b" }], (i) => (i === 0 ? "A" : " ")), null);
});

test("answerKey and the German refusal", () => {
  assert.equal(answerKey({ id: "0", question: "x" }), "0");
  assert.equal(answerKey(undefined, "x"), "x");
  assert.equal(t3ErrorText("Answer each question before sending."), "Bitte jede Frage beantworten");
});
