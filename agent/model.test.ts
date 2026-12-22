// T3's model refusal (agent/model.ts): the list it names, the newest Opus in it, exactly one more try.
import assert from "node:assert/strict";
import { test } from "node:test";
import { advertised, fallbackModel, startWithModel } from "./model.ts";

const REFUSAL = "Model claude-opus-5-6 is not advertised by provider claude-team-immo. Advertised models: claude-opus-5-5, claude-sonnet-5-5, claude-fable-5-2, claude-haiku-5-5, claude-fable-5-1, claude-fable-5, claude-opus-5, claude-opus-4-8 and 6 more; orchestrator_capabilities with search finds them.";

test("the refusal names its list (without the 'and N more' tail)", () => {
  assert.deepEqual(advertised(REFUSAL), ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-haiku-5-5", "claude-fable-5-1", "claude-fable-5", "claude-opus-5", "claude-opus-4-8"]);
  assert.equal(advertised("Ordner nicht gefunden: /x"), null);
});

test("the newest Opus of that list, never the refused one, never another family", () => {
  assert.equal(fallbackModel(REFUSAL, "claude-opus-5-6"), "claude-opus-5-5");
  assert.equal(fallbackModel("Model x is not advertised by provider p. Advertised models: claude-opus-4-8, claude-opus-5, claude-opus-5-1", "x"), "claude-opus-5-1");
  assert.equal(fallbackModel("Model x is not advertised by provider p. Advertised models: claude-sonnet-5-5, claude-fable-5-2", "x"), null);
  assert.equal(fallbackModel("rate limit reached", "claude-opus-5-6"), null);
});

test("startWithModel: one more try with the fallback, and it says which model ran", async () => {
  const tried: string[] = [];
  const r = await startWithModel("claude-opus-5-6", async (m) => {
    tried.push(m);
    if (m === "claude-opus-5-6") throw new Error(REFUSAL);
    return { id: "t3~1" };
  });
  assert.deepEqual(tried, ["claude-opus-5-6", "claude-opus-5-5"]);
  assert.deepEqual(r, { out: { id: "t3~1" }, model: "claude-opus-5-5" });
});

test("startWithModel: the first model when it works; other errors and a second refusal are not retried again", async () => {
  assert.equal((await startWithModel("claude-opus-5-5", async () => 1)).model, "claude-opus-5-5");
  let n = 0;
  await assert.rejects(startWithModel("a", async () => (n++, Promise.reject(new Error("Ordner nicht gefunden")))), /Ordner/);
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(startWithModel("claude-opus-5-6", async () => (n++, Promise.reject(new Error(REFUSAL)))), /not advertised/);
  assert.equal(n, 2);
});
