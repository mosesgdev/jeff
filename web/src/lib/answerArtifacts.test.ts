// The search the T3 agent runs over a whole thread (GET /sessions/artifacts): every answer, in full. Made-up links.
import { test } from "node:test";
import assert from "node:assert/strict";
import { artifactsIn, artifactsOfItems } from "./answerArtifacts.ts";

const A = (id: string) => `https://claude.ai/artifact/${id}`;

test("an artifact in an answer before the last 20 is found", () => {
  const items = [{ kind: "assistant", text: `Erster Entwurf:\n${A("fruehfrueh")}` }];
  for (let i = 0; i < 30; i++) items.push({ kind: "user", text: `Frage ${i}` }, { kind: "assistant", text: `Antwort ${i}` });
  assert.deepEqual(artifactsOfItems(items).map((f) => f.id), ["fruehfrueh"]);
});

test("an artifact after character 1,500 of an answer is found", () => {
  const long = `${"Viel Text. ".repeat(200)}\n\n::artifact{url="${A("spaetspaet")}" title="Spät"}`;
  assert.ok(long.indexOf("::artifact") > 1500);
  assert.deepEqual(artifactsOfItems([{ kind: "assistant", text: long }]).map((f) => [f.id, f.title]), [["spaetspaet", "Spät"]]);
  assert.deepEqual(artifactsIn([long.slice(0, 1500)]), [], "what the 20-turn digest gives does not reach it");
});

test("only the agent's answers count: not Alex's messages, thinking or empty items", () => {
  const items = [{ kind: "user", text: A("vonalexxx") }, { kind: "thinking", text: A("gedachtxx") }, { kind: "assistant" }, { kind: "assistant", text: A("antwortxx") }];
  assert.deepEqual(artifactsOfItems(items).map((f) => f.id), ["antwortxx"]);
});
