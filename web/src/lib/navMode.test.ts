// The navigation form's default (Alex, 22 Dec): the navbar on top; a stored "left" stays valid.
import { test } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const { readNavMode } = await import("./navMode.ts");

test("without a stored jeff.nav the navbar on top is the default", () => {
  store.clear();
  assert.equal(readNavMode(), "top");
  store.set("jeff.nav", "garbage");
  assert.equal(readNavMode(), "top");
});

test("a stored 'left' keeps the rail, a stored 'top' the navbar", () => {
  store.set("jeff.nav", "left");
  assert.equal(readNavMode(), "left");
  store.set("jeff.nav", "top");
  assert.equal(readNavMode(), "top");
});

test("without storage (it throws) the default is still top", () => {
  const ls = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: () => { throw new Error("blocked"); } };
  try {
    assert.equal(readNavMode(), "top");
  } finally {
    (globalThis as any).localStorage = ls;
  }
});

test("a coordinated project's column: beside from 900px whatever jeff.side.off says, its own off, a sheet below", async () => {
  const { coordSideShown, COORD_SIDE_MIN_WIDTH } = await import("./navMode.ts");
  assert.equal(COORD_SIDE_MIN_WIDTH, 900);
  assert.equal(coordSideShown(955, false, false), "column");
  assert.equal(coordSideShown(1910, false, false), "column");
  assert.equal(coordSideShown(1440, true, false), null);
  assert.equal(coordSideShown(899, false, false), null);
  assert.equal(coordSideShown(899, false, true), "sheet");
});
