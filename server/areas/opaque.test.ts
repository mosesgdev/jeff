// A Bereich logo fills its tile only when it is an app icon: opaque and square.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { isOpaqueSquare } from "./opaque.ts";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(name: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, c]);
}
/** A w×h PNG; `px(x, y)` gives the pixel's channels (3 = RGB, 4 = RGBA). Rows use filter `filter`. */
function png(w: number, h: number, channels: 3 | 4, px: (x: number, y: number) => number[], filter = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  const rows: number[] = [];
  let prev = new Array(w * channels).fill(0);
  for (let y = 0; y < h; y++) {
    const cur = Array.from({ length: w }, (_, x) => px(x, y)).flat();
    rows.push(filter);
    // Filter 2 (Up): each byte minus the one above.
    cur.forEach((v, i) => rows.push(filter === 2 ? (v - prev[i] + 256) & 255 : v));
    prev = cur;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("an opaque square PNG is an app icon", () => {
  assert.equal(isOpaqueSquare(png(16, 16, 3, (x, y) => [x * 10, y * 10, 40]), "png"), true);
  // An alpha channel that is 255 everywhere is opaque too (also through a row filter).
  assert.equal(isOpaqueSquare(png(16, 16, 4, (x, y) => [x * 10, y * 10, 40, 255], 2), "png"), true);
});

test("a PNG with transparent pixels (rounded corners, a cut-out logo) is not", () => {
  assert.equal(isOpaqueSquare(png(16, 16, 4, (x, y) => [0, 0, 0, x === 0 && y === 0 ? 0 : 255]), "png"), false);
  assert.equal(isOpaqueSquare(png(16, 16, 4, (x, y) => [0, 0, 0, x + y < 30 ? 255 : 128], 2), "png"), false);
});

test("a wide PNG, an SVG or a broken file is not", () => {
  assert.equal(isOpaqueSquare(png(32, 16, 3, () => [1, 2, 3]), "png"), false);
  assert.equal(isOpaqueSquare(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'), "svg"), false);
  assert.equal(isOpaqueSquare(Buffer.from("not a png"), "png"), false);
});

test("the iPhone app icon counts as an app icon", () => {
  const icon = readFileSync(join(import.meta.dirname, "../../ios/Jeff/Resources/Assets.xcassets/AppIcon.appiconset/icon.png"));
  assert.equal(isOpaqueSquare(icon, "png"), true);
});
