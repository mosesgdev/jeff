import { test } from "node:test";
import assert from "node:assert/strict";
import { ftsQuery } from "./index.ts";

test("ftsQuery quotes every word and lets the last one match as a prefix", () => {
  assert.equal(ftsQuery('obsidian  sync'), '"obsidian" "sync"*');
  assert.equal(ftsQuery('IM-1416 "edge" (deploy)'), '"IM-1416" "edge" "deploy"*');
  assert.equal(ftsQuery(' * " '), "");
});
