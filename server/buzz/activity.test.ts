// Follow choices as Buzz reads and writes them (follow-sync.ts): the exact format, the merge, the plaintext.
import { test } from "node:test";
import assert from "node:assert/strict";
import { followCoordinate, followPlaintext, mergeFollowSlots, parseFollowPayload } from "./activity.ts";

const K = "kanal:" + "a".repeat(64);
test("parseFollowPayload takes Buzz's format and keeps unknown fields; anything else is unreadable", () => {
  const p = parseFollowPayload({ v: 1, client_id: "desk", x: 1, threads: { [K]: { follow: true, at: 5, y: "z" } } });
  assert.deepEqual(p, { clientId: "desk", threads: { [K]: { follow: true, at: 5, extra: { y: "z" } } }, extra: { x: 1 } });
  assert.deepEqual(JSON.parse(followPlaintext(p)), { x: 1, v: 1, client_id: "desk", threads: { [K]: { y: "z", follow: true, at: 5 } } });
  for (const bad of [null, { v: 2, client_id: "a", threads: {} }, { v: 1, client_id: "", threads: {} }, { v: 1, client_id: "a", threads: { "kein-schlüssel": { follow: true, at: 1 } } }, { v: 1, client_id: "a", threads: { [K]: { follow: "ja", at: 1 } } }, { v: 1, client_id: "a", threads: { [K]: { follow: true, at: -1 } } }])
    assert.throws(() => parseFollowPayload(bad), /Unreadable/);
});

test("mergeFollowSlots: newest choice per thread, an unfollow wins a tie", () => {
  const m = mergeFollowSlots([{ [K]: { follow: true, at: 10 } }, { [K]: { follow: false, at: 10 } }]);
  assert.equal(m.get(K)!.follow, false);
  assert.equal(mergeFollowSlots([{ [K]: { follow: false, at: 9 } }, { [K]: { follow: true, at: 10 } }]).get(K)!.follow, true);
});

test("followCoordinate: one d tag of 32 hex and exactly one thread-follows t tag", () => {
  const d = "thread-follows:" + "0".repeat(32);
  assert.equal(followCoordinate({ kind: 30078, tags: [["d", d], ["t", "thread-follows"]] }), d);
  assert.equal(followCoordinate({ kind: 30078, tags: [["d", d]] }), undefined);
  assert.equal(followCoordinate({ kind: 30078, tags: [["d", "thread-follows:xyz"], ["t", "thread-follows"]] }), undefined);
  assert.equal(followCoordinate({ kind: 30078, tags: [["d", d], ["d", d], ["t", "thread-follows"]] }), undefined);
});
