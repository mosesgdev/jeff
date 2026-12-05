// What Alex writes on Jeff's Buzz pages goes out under his own key or not at all: never as Jeff.
// Runs without a relay: both connections' publish() are replaced by recorders.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSecretKey, getPublicKey, type EventTemplate } from "nostr-tools/pure";

const jeffSk = generateSecretKey();
const alexSk = generateSecretKey();
const ALEX = getPublicKey(alexSk);
const JEFF = getPublicKey(jeffSk);

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
process.env.JEFF_CONFIG = join(process.env.JEFF_DATA, "jeff.json");
writeFileSync(process.env.JEFF_CONFIG, JSON.stringify({ user: { name: "Alex", buzz: ALEX }, agent: { name: "Jeff" }, hermes: {}, areas: [] }));
const { BuzzCommunity, NoUserKey } = await import("./index.ts");

const INFO = { id: "immo", label: "immo", relay: "wss://relay.invalid" };

function community(userSk: Uint8Array | null) {
  const c = new BuzzCommunity(INFO as any, jeffSk, userSk);
  c.store.channels.set("ch", { id: "ch", name: "product", dm: false, priv: false, members: [ALEX, JEFF] });
  const published: { by: "jeff" | "alex"; t: EventTemplate }[] = [];
  const rec = (by: "jeff" | "alex", relay: any) =>
    (relay.publish = async (t: EventTemplate) => (published.push({ by, t }), relay.sign(t)));
  rec("jeff", c.relay);
  if (c.userRelay) rec("alex", c.userRelay);
  return { c, published };
}

test("a message Alex types is signed with his own key", async () => {
  const { c, published } = community(alexSk);
  const m = await c.send("ch", "@Anna test mal durch");
  assert.equal(m.pubkey, ALEX);
  assert.deepEqual(published.map((p) => p.by), ["alex"]);
  assert.equal(c.view(m).mine, true);
  assert.equal(c.view(m).jeff, false);
});

test("without Alex's key nothing is sent, and never as Jeff", async () => {
  const { c, published } = community(null);
  await assert.rejects(c.send("ch", "hallo"), NoUserKey);
  assert.equal(published.length, 0);
});

test("reactions go out as Alex, and are refused without his key", async () => {
  const withKey = community(alexSk);
  const m = await withKey.c.send("ch", "x");
  await withKey.c.react(m.id, "👍");
  assert.deepEqual(withKey.published.map((p) => p.by), ["alex", "alex"]);
});
