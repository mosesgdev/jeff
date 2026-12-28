// GPT Live's still from the phone: a picture that cannot be attached never holds up Alex's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withFiles } from "./hermes.ts";
import { uploads } from "./index.ts";

const still = { name: "Kamerabild.jpg", mime: "image/jpeg", data: "AAAA" };
const gw = (rpc: (m: string, p: unknown, wait?: number) => Promise<unknown>) => ({ rpc }) as Parameters<typeof withFiles>[4];

test("the flag comes through only as true", () => {
  assert.equal(uploads([{ ...still, optional: true }])[0].optional, true);
  assert.equal("optional" in uploads([{ ...still, optional: "ja" }])[0], false);
  assert.equal("optional" in uploads([still])[0], false);
});

test("an optional picture goes along, with a short wait", async () => {
  let wait = 0;
  const out = await withFiles("p", "s", "Was ist das?", [{ ...still, optional: true }], gw(async (_m, _p, w) => ((wait = w ?? 0), { path: "/x/k.jpg" })));
  assert.equal(out, "@image:/x/k.jpg\n\nWas ist das?");
  assert.equal(wait, 15_000);
});

test("failing, it is left out and the words go; any other file still stops the message", async () => {
  const bad = gw(async () => {
    throw new Error("zu groß");
  });
  assert.equal(await withFiles("p", "s", "Was ist das?", [{ ...still, optional: true }], bad), "Was ist das?");
  await assert.rejects(withFiles("p", "s", "Was ist das?", [still], bad), /zu groß/);
});
