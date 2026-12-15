import { test } from "node:test";
import assert from "node:assert/strict";
import { fitText } from "./fitText.ts";

const mono = (t: string) => t.length; // one unit per character

test("no space before the ellipsis, the full text when it fits", () => {
  assert.equal(fitText("Tab-Logik und /btw Sub-Sessions in Jeff App", 33, mono), "Tab-Logik und /btw Sub-Sessions…");
  assert.equal(fitText("kurz", 10, mono), "kurz");
  assert.ok(!/\s…$/.test(fitText("ein zwei drei vier", 9, mono)));
});
