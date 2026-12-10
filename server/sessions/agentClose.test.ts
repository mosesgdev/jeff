// An orchestrator (the Hermes session that started a child with jeff_start_session) closes its own children
// through the agent API. A T3 child is settled in T3 too, the same as Alex's "Erledigt".
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, sessionList, closeSession, markRunning } = await import("./index.ts");
const { agentRoutes } = await import("./agent.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");
const { T3Harness } = await import("./t3.ts");

// A stand-in for the T3 agent on the MacBook: records every POST /act.
const acts: any[] = [];
const t3agent = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/act") acts.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
});
const tokenFile = join(process.env.JEFF_DATA!, "t3-token");
writeFileSync(tokenFile, "t3-secret\n");

// The real T3Harness (its act() talks HTTP to the agent), without its watcher; stop is recorded.
const stopped: string[] = [];
function t3(url: string) {
  const h = Object.create(T3Harness.prototype);
  Object.assign(h, { id: "t3-mac", host: { id: "mac", label: "Mac", url, tokenFile }, stop: async (n: string) => void stopped.push(n), send: async () => {}, online: () => true });
  return h;
}
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {} };

const app: Server = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const settleWait = () => new Promise((r) => setTimeout(r, 80));

async function close(id: string, body: Record<string, unknown>) {
  const r = await fetch(`${base}/api/agent/sessions/${encodeURIComponent(id)}/close`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}

before(async () => {
  await new Promise<void>((r) => t3agent.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  agentRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const h = t3(`http://127.0.0.1:${(t3agent.address() as AddressInfo).port}`);
  const now = Date.now();
  _testSeed(hermes as any, { id: "hermes~orch", harness: "hermes", native: "orch", area: "immo", title: "Orchestrator", state: "running", createdAt: now, updatedAt: now });
  const child = (native: string, state: any, parent = "hermes~orch") => _testSeed(h, { id: `t3-mac~${native}`, harness: "t3-mac", native, area: "immo", title: native, state, parent, note: "PR #3 · offen", createdAt: now, updatedAt: now });
  child("done1", "replied");
  child("busy", "running");
  child("asks", "waiting");
  child("other", "replied", "hermes~someone-else");
  child("forced", "running");
  child("again", "replied");
});
after(() => {
  app.close();
  t3agent.close();
});

test("T3Harness.act posts the action to the T3 agent", async () => {
  acts.length = 0;
  await (t3(`http://127.0.0.1:${(t3agent.address() as AddressInfo).port}`) as InstanceType<typeof T3Harness>).act("n1", { type: "settle" });
  assert.deepEqual(acts, [{ id: "n1", type: "settle" }]);
});

test("the orchestrator closes its own finished child, and T3 settles it", async () => {
  acts.length = 0;
  const r = await close("t3-mac~done1", { caller: "orch", note: "Geprüft, PR passt." });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, "done");
  assert.equal(r.body.note, "Geprüft, PR passt.");
  assert.ok(get("t3-mac~done1").closedAt);
  await settleWait();
  assert.deepEqual(acts, [{ id: "done1", type: "settle" }]);
});

test("someone else's child is refused (403)", async () => {
  const r = await close("t3-mac~other", { caller: "orch" });
  assert.equal(r.status, 403);
  assert.equal(get("t3-mac~other").state, "replied");
});

test("a running or waiting child is not closed without force (409)", async () => {
  acts.length = 0;
  const run = await close("t3-mac~busy", { caller: "orch" });
  assert.equal(run.status, 409);
  assert.match(run.body.error, /arbeitet noch/);
  const ask = await close("t3-mac~asks", { caller: "orch" });
  assert.equal(ask.status, 409);
  assert.match(ask.body.error, /wartet/);
  assert.equal(get("t3-mac~busy").state, "running");
  assert.equal(get("t3-mac~asks").state, "waiting");
  await settleWait();
  assert.equal(acts.length, 0);
});

test("with force a running child is stopped and closed", async () => {
  acts.length = 0;
  const r = await close("t3-mac~forced", { caller: "orch", force: true });
  assert.equal(r.status, 200);
  assert.deepEqual(stopped, ["forced"]);
  assert.equal(get("t3-mac~forced").state, "done");
  await settleWait();
  assert.deepEqual(acts, [{ id: "forced", type: "settle" }]);
});

test("a wrong token is refused (401)", async () => {
  const r = await fetch(`${base}/api/agent/sessions/t3-mac~done1/close`, { method: "POST", headers: { Authorization: "Bearer nope" }, body: "{}" });
  assert.equal(r.status, 401);
});

test("a follow-up to a closed child opens it again and unsettles it in T3", async () => {
  await closeSession("t3-mac~again");
  await settleWait();
  acts.length = 0;
  markRunning("t3-mac~again");
  assert.equal(get("t3-mac~again").state, "running");
  assert.equal(get("t3-mac~again").closedAt, undefined);
  await settleWait();
  assert.deepEqual(acts, [{ id: "again", type: "unsettle" }]);
});
