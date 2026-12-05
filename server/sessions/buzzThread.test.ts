// Alex's reply in a session's source thread reaches the session; teammates, other agents, Jeff's own
// posts and other threads don't (sessions are private, only Alex steers them). Runs without Buzz, Hermes or T3: a fake community and a fake harness.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
process.env.JEFF_CONFIG = join(process.env.JEFF_DATA, "jeff.json");
writeFileSync(process.env.JEFF_CONFIG, JSON.stringify({ user: { name: "Alex", buzz: "a".repeat(64) }, agent: { name: "Jeff" }, hermes: {}, areas: [] }));
const { onThreadMessage, _testSeed } = await import("./index.ts");

type Sent = { kind: "send" | "answer"; native: string; text: string };
function harness(waits: "question" | "approval" | null = null) {
  const sent: Sent[] = [];
  return {
    sent,
    h: {
      id: "fake",
      online: () => true,
      start: async () => ({ native: "n1" }),
      send: async (native: string, text: string) => void sent.push({ kind: "send", native, text }),
      stop: async () => {},
      answer: async (native: string, a: { text?: string }) => void sent.push({ kind: "answer", native, text: a.text ?? "" }),
      waitingFor: () => waits,
    },
  };
}

const ME = "j".repeat(64), ALEX = "a".repeat(64), BOT = "b".repeat(64), ANNA = "r".repeat(64);
const community = {
  info: { id: "immo" },
  me: ME,
  store: { people: new Map([[ALEX, { name: "Alex", bot: false }], [BOT, { name: "Bot", bot: true }], [ANNA, { name: "Anna", bot: false }]]), thread: () => [] },
} as any;
const msg = (pubkey: string, root: string | null, text: string, at = 2000, mentions: string[] = []) => ({ id: Math.random().toString(16).slice(2), ch: "c1", pubkey, at, text, root, mentions });
const session = (id: string, root: string, state: any = "done") => ({ id, harness: "fake", native: id, area: "immo", title: "t", state, buzz: { community: "immo", channel: "c1", root }, buzzSeen: 1000, createdAt: 0, updatedAt: 0 });

test("a reply from Alex in the thread goes to the session, with his name", async () => {
  const { h, sent } = harness();
  _testSeed(h as any, session("s1", "root1"));
  await onThreadMessage(community, msg(ALEX, "root1", "nimm Ben"));
  assert.deepEqual(sent, [{ kind: "send", native: "s1", text: "Alex (in Buzz): nimm Ben" }]);
});

test("Jeff's own posts, other threads and old messages are not forwarded", async () => {
  const { h, sent } = harness();
  _testSeed(h as any, session("s2", "root2"));
  await onThreadMessage(community, msg(ME, "root2", "meine Antwort"));
  await onThreadMessage(community, msg(ALEX, "other", "anderer Thread"));
  await onThreadMessage(community, msg(ALEX, null, "oben im Kanal"));
  await onThreadMessage(community, msg(ALEX, "root2", "alt", 500));
  assert.equal(sent.length, 0);
});

test("teammates and agents never start a turn, not even when they address Jeff", async () => {
  const { h, sent } = harness();
  _testSeed(h as any, session("s3", "root3"));
  await onThreadMessage(community, msg(ANNA, "root3", "lass das mal umsetzen"));
  await onThreadMessage(community, msg(BOT, "root3", "@Jeff kannst du?", 2001, [ME]));
  await onThreadMessage(community, msg(ANNA, "root3", "@Jeff mach", 2002, [ME]));
  assert.equal(sent.length, 0);
});

test("an open question is answered by the reply; an approval is never decided from Buzz", async () => {
  const q = harness("question");
  _testSeed(q.h as any, session("s4", "root4", "waiting"));
  await onThreadMessage(community, msg(ALEX, "root4", "ja, Freitag"));
  assert.equal(q.sent[0].kind, "answer");

  const a = harness("approval");
  _testSeed({ ...a.h, id: "fake2" } as any, { ...session("s5", "root5", "waiting"), harness: "fake2" });
  await onThreadMessage(community, msg(ALEX, "root5", "mach mal"));
  assert.equal(a.sent[0].kind, "send");
});
