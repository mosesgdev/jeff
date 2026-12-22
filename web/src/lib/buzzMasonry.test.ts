import { test } from "node:test";
import assert from "node:assert/strict";
import { masonry, tileRatio } from "./buzzMasonry.ts";

test("Buzz masonry: one row when the photos fit, else two rows with the rest as +N", () => {
  const one = masonry([4 / 3, 4 / 3], 800, { height: 240, gap: 2 });
  assert.equal(one.rows.length, 1);
  assert.equal(one.hidden, 0);
  assert.deepEqual(one.rows[0].widths.map(Math.round), [320, 320], "narrower than the box: own widths, no stretch");
  const many = masonry(Array(9).fill(4 / 3), 500, { height: 240, gap: 2 });
  assert.equal(many.rows.length, 2);
  assert.equal(many.rows[0].height, 119);
  assert.ok(many.hidden > 0);
  assert.equal(tileRatio("image", 4000, 100), 2);
  assert.equal(tileRatio("video"), 16 / 9);
});
