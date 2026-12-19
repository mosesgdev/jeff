import { test } from "node:test";
import assert from "node:assert/strict";
import { _resetSpoken, noteSpoken, spoken } from "./voice.ts";

test("a message counts as spoken when most of it was dictated", () => {
  _resetSpoken();
  assert.equal(spoken("Hallo Jeff"), false);
  noteSpoken("ich brauch deine Hilfe bei der Website");
  assert.equal(spoken("Ich brauch deine Hilfe bei der Website"), true);
  assert.equal(spoken("Kurz: ich brauch deine Hilfe bei der Website."), true);
  assert.equal(spoken("Ein langer getippter Text, in dem nur am Ende steht: ich brauch deine Hilfe bei der Website, und noch viel mehr Getipptes danach"), false);
  assert.equal(spoken("ich brauch deine Hilfe bei der Website", Date.now() + 16 * 60_000), false);
});
