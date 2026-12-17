// A T3 question answered from Jeff (the Eingang, Buzz, a chat line): the answer goes out keyed by T3's
// question id, which T3 (since 0.0.45) requires; its refusal comes back in German.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { T3Harness } = await import("./t3.ts");

function harness() {
  const tokenFile = join(process.env.JEFF_DATA!, "t3-token");
  writeFileSync(tokenFile, "t\n");
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const h = new (T3Harness as any)({ id: "a", label: "A", url: "http://t3.invalid", tokenFile });
  globalThis.fetch = real;
  const posts: { path: string; body: any }[] = [];
  h.post = async (path: string, body: unknown) => (posts.push({ path, body }), { ok: true });
  return { h, posts };
}

test("answer(): the choice goes to /respond keyed by the question id from the digest", async () => {
  const { h, posts } = harness();
  h.get = async () => ({ last: "Frage", ask: { id: "0", question: "Welcher Weg?", options: [{ label: "A" }] }, asks: 1 });
  h.work = async () => null;
  await h.digest("th1");
  h.pending.set("th1", { request: "req1", kind: "question" });
  await h.answer("th1", { choice: "A" });
  assert.deepEqual(posts, [{ path: "/respond", body: { id: "th1", request: "req1", answers: { "0": "A" } } }]);
});

test("answer(): an older agent without ids still gets the question text", async () => {
  const { h, posts } = harness();
  h.get = async () => ({ last: null, ask: { question: "Welcher Weg?", options: [] }, asks: 1 });
  h.work = async () => null;
  await h.digest("th2");
  h.pending.set("th2", { request: "req2", kind: "question" });
  await h.answer("th2", { text: "eigener Weg" });
  assert.deepEqual(posts[0].body.answers, { "Welcher Weg?": "eigener Weg" });
});

test("respond(): T3's refusal comes back in German", async () => {
  const { h } = harness();
  h.post = async () => {
    throw new Error("Answer each question before sending.");
  };
  await assert.rejects(h.respond("th3", "r", { "0": "A" }), /Bitte jede Frage beantworten/);
});
