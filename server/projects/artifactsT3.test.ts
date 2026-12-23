// T3 sessions' artifacts (Alex, 23 Dec): the agent searches every answer in full (GET /sessions/artifacts). An agent
// older than that way: silently its last 20 turns, each cut at 1,500 characters, as before; once the agent knows the
// way, such an entry is read once more even unchanged, and after that only when it changed. Fake harness, made-up links.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-art3-"));
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
process.env.JEFF_VAULTS = join(root, "vaults");
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { projectArtifacts, _reads, _forgetTries } = await import("./artifacts.ts");
const { _testSeed } = await import("../sessions/index.ts");
const { artifactsOfItems } = await import("../../web/src/lib/answerArtifacts.ts");

const A = (id: string) => `https://claude.ai/artifact/${id}`;
// A thread: an artifact in the first answer (before the last 20 turns), one after character 1,500, one in the last answer.
const items: { kind: string; text: string }[] = [{ kind: "user", text: "Los" }, { kind: "assistant", text: `Entwurf:\n${A("fruehfrueh")}` }];
for (let i = 0; i < 25; i++) items.push({ kind: "user", text: `Frage ${i}` }, { kind: "assistant", text: `Antwort ${i}` });
items.push({ kind: "user", text: "Und?" }, { kind: "assistant", text: `${"Lang. ".repeat(400)}\n\n${A("spaetspaet")}` });
items.push({ kind: "user", text: "Noch?" }, { kind: "assistant", text: `Hier:\n${A("zuletztxx")}` });

let agentNew = false;
let agentCalls = 0;
const fake = {
  id: "t3",
  online: () => true,
  start: async () => ({ native: "x" }),
  send: async () => {},
  stop: async () => {},
  // like T3Harness.turns: the agent's /digest, last 20 user and assistant items, each cut at 1,500 characters
  turns: async () => items.slice(-20).map((x) => ({ role: x.kind, text: x.text.slice(0, 1500) })),
  // like T3Harness.artifacts: null when the agent answers 404 "not found" (older than the way)
  artifacts: async () => (agentCalls++, agentNew ? artifactsOfItems(items) : null),
};
const now = Date.now();
_testSeed(fake as any, { id: "t3~faden", harness: "t3", native: "t3~faden", area: "muster", project: "shop", title: "Session faden", state: "replied", stateAt: now, createdAt: now - 9000, updatedAt: now - 9000 } as any);
const ids = async () => (await projectArtifacts("muster", "shop")).map((a) => a.id).sort();

test("an agent without the way: silently the last turns as before, no error", async () => {
  assert.deepEqual(await ids(), ["zuletztxx"], "the early and the late one are past what the last turns give");
  assert.equal(agentCalls, 1);
});

test("still the old agent: unchanged, it is not read again within the 5 minutes", async () => {
  const before = _reads();
  assert.deepEqual(await ids(), ["zuletztxx"]);
  assert.equal(_reads() - before, 0);
  assert.equal(agentCalls, 1);
});

test("after the agent restart: read once more though unchanged, all three found; then only when it changed", async () => {
  agentNew = true;
  _forgetTries(); // the 5 minutes passed
  assert.deepEqual(await ids(), ["fruehfrueh", "spaetspaet", "zuletztxx"]);
  const before = _reads();
  _forgetTries();
  assert.deepEqual(await ids(), ["fruehfrueh", "spaetspaet", "zuletztxx"]);
  assert.equal(_reads() - before, 0, "read the full way: not again while unchanged");
  items.push({ kind: "assistant", text: A("neuneuneu") });
  _testSeed(fake as any, { id: "t3~faden", harness: "t3", native: "t3~faden", area: "muster", project: "shop", title: "Session faden", state: "replied", stateAt: now + 5000, createdAt: now - 9000, updatedAt: now - 9000 } as any);
  assert.ok((await ids()).includes("neuneuneu"));
  assert.equal(_reads() - before, 1);
});

test("T3Harness.artifacts: the new agent's finds; an older agent's 404 'not found' is null, not an error", async () => {
  const { createServer } = await import("node:http");
  const tok = join(root, "token");
  writeFileSync(tok, "geheim-test");
  let isNew = false;
  const srv = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("Content-Type", "application/json");
    if (u.pathname === "/sessions/artifacts" && isNew) return res.end(JSON.stringify({ v: 1, found: artifactsOfItems(items) }));
    res.statusCode = 404; // what serveSessions answers for a path it does not know
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = (srv.address() as { port: number }).port;
  const { T3Harness } = await import("../sessions/t3.ts");
  const h = new T3Harness({ id: "test", label: "Testgerät", url: `http://127.0.0.1:${port}/sessions`, tokenFile: tok } as any);
  try {
    assert.equal(await h.artifacts("t3~faden"), null);
    isNew = true;
    assert.ok((await h.artifacts("t3~faden"))!.some((f) => f.id === "fruehfrueh"));
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
