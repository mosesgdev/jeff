// Sessions are private: nothing in the session registry may write to Buzz (no thread per session, no
// answers, no mirrored messages). Sharing is Alex's own act from the Buzz composer. Guards the leak of
// 2026-12-05, where session answers landed in #general.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

test("the session registry never sends to Buzz", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.send\(\s*(s\.buzz|a\.buzz|t\.channel|[a-z]+\.channel)/);
  assert.doesNotMatch(src, /\b(c|community)\.send\(/);
});
