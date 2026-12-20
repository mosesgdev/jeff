// Session-übergreifend: an agent may send a message to any session it can find (header "von Session <Titel>",
// no report back). Steering (status, close) stays with the parent.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, sessionList } = await import("./index.ts");
const { agentRoutes, relayText } = await import("./agent.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");

const sent: { native: string; text: string }[] = [];
const fake = (id: string) => ({ id, online: () => true, start: async () => ({ native: "x" }), send: async (native: string, text: string) => void sent.push({ native, text }), stop: async () => {} });
const hermes = fake("hermes");
const t3 = fake("t3-mac");

const app: Server = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
const get = (id: string) => sessionList().find((s) => s.id === id)!;

async function call(method: string, path: string, body?: Record<string, unknown>) {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
const id = (x: string) => encodeURIComponent(x);

before(async () => {
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  agentRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const now = Date.now();
  _testSeed(hermes as any, { id: "hermes~orch", harness: "hermes", native: "orch", area: "immo", title: "PR-Planung", state: "running", createdAt: now, updatedAt: now });
  _testSeed(t3 as any, { id: "t3-mac~foreign", harness: "t3-mac", native: "foreign", area: "immo", title: "Fremde T3", state: "replied", createdAt: now, updatedAt: now });
  _testSeed(t3 as any, { id: "t3-mac~theirs", harness: "t3-mac", native: "theirs", area: "immo", title: "Kind von anderem", state: "replied", parent: "hermes~someone-else", createdAt: now, updatedAt: now });
  _testSeed(t3 as any, { id: "t3-mac~old", harness: "t3-mac", native: "old", area: "immo", title: "Alt", state: "done", archived: true, createdAt: now, updatedAt: now });
});
after(() => app.close());

test("relay to a session the caller did not start: delivered with a header, running, no parent change", async () => {
  sent.length = 0;
  const r = await call("POST", `/api/agent/sessions/${id("t3-mac~foreign")}/relay`, { caller: "orch", text: "PR #42 ist offen." });
  assert.equal(r.status, 200);
  assert.equal(r.body.relayed, true);
  assert.deepEqual(sent, [{ native: "foreign", text: "[von Session „PR-Planung“]\n\nPR #42 ist offen." }]);
  assert.equal(get("t3-mac~foreign").state, "running");
  assert.equal(get("t3-mac~foreign").parent, undefined);
});

test("relay to another session's child leaves its parent alone", async () => {
  const r = await call("POST", `/api/agent/sessions/${id("t3-mac~theirs")}/relay`, { caller: "orch", text: "Info" });
  assert.equal(r.status, 200);
  assert.equal(get("t3-mac~theirs").parent, "hermes~someone-else");
});

test("relay from an unknown caller session names no title", () => {
  assert.equal(relayText(undefined, "x"), "[von einer anderen Session]\n\nx");
});

test("relay: unknown id 404, archived 409, itself 400, empty text 400", async () => {
  sent.length = 0;
  const unknown = await call("POST", `/api/agent/sessions/${id("t3-mac~nope")}/relay`, { caller: "orch", text: "x" });
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /gibt es in Jeff nicht/);
  assert.equal((await call("POST", `/api/agent/sessions/${id("t3-mac~old")}/relay`, { caller: "orch", text: "x" })).status, 409);
  assert.equal((await call("POST", `/api/agent/sessions/${id("hermes~orch")}/relay`, { caller: "orch", text: "x" })).status, 400);
  assert.equal((await call("POST", `/api/agent/sessions/${id("t3-mac~foreign")}/relay`, { caller: "orch", text: "  " })).status, 400);
  assert.equal(sent.length, 0);
});

test("send to a session the caller did not start: a message with the header, no parent change", async () => {
  sent.length = 0;
  for (const target of ["t3-mac~foreign", "t3-mac~theirs"]) {
    const r = await call("POST", `/api/agent/sessions/${id(target)}/send`, { caller: "orch", text: "Bitte PR prüfen." });
    assert.equal(r.status, 200);
    assert.equal(r.body.relayed, true);
  }
  assert.deepEqual(sent.map((x) => x.text), ["[von Session „PR-Planung“]\n\nBitte PR prüfen.", "[von Session „PR-Planung“]\n\nBitte PR prüfen."]);
  assert.equal(get("t3-mac~foreign").parent, undefined);
  assert.equal(get("t3-mac~theirs").parent, "hermes~someone-else");
  assert.equal((await call("POST", `/api/agent/sessions/${id("t3-mac~old")}/send`, { caller: "orch", text: "x" })).status, 409);
  assert.equal((await call("POST", `/api/agent/sessions/${id("t3-mac~nope")}/send`, { caller: "orch", text: "x" })).status, 404);
});

test("status of any session is readable (own: false); the orchestrator close of one it did not start stays 403", async () => {
  sent.length = 0;
  for (const target of ["t3-mac~foreign", "t3-mac~theirs"]) {
    const st = await call("GET", `/api/agent/sessions/${id(target)}?caller=orch`);
    assert.equal(st.status, 200);
    assert.equal(st.body.own, false);
    assert.equal((await call("POST", `/api/agent/sessions/${id(target)}/close`, { caller: "orch", force: true })).status, 403);
  }
  assert.equal(sent.length, 0);
});

test("finding sessions: q searches every session the caller can write to, own children marked", async () => {
  const r = await call("GET", `/api/agent/sessions?caller=orch&q=${encodeURIComponent("fremde")}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sessions.map((s: { id: string; own: boolean }) => [s.id, s.own]), [["t3-mac~foreign", false]]);
  const all = await call("GET", `/api/agent/sessions?caller=orch&all=1`);
  const ids = all.body.sessions.map((s: { id: string }) => s.id);
  assert.ok(ids.includes("t3-mac~theirs") && !ids.includes("t3-mac~old") && !ids.includes("hermes~orch"));
});

test("relay needs the agent token (401)", async () => {
  const r = await fetch(`${base}/api/agent/sessions/${id("t3-mac~foreign")}/relay`, { method: "POST", headers: { Authorization: "Bearer nope" }, body: "{}" });
  assert.equal(r.status, 401);
});
