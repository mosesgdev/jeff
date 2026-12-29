// Messages to a working Hermes session go into its running turn, and stop ends it (Alex, 29 Dec): the agent API and the
// app's own send, through the real harness over a stand-in for Hermes' gateway.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
process.env.JEFF_REPORT_WAIT_MS = "20";
const { gatewayClient } = await import("../hermes/client.ts");
const gw = gatewayClient("test") as any;
/** Hermes' rule: steer and interrupt only with the running turn's generation. */
const turn = { running: true, gen: 5, prompts: [] as object[], fail: null as string | null, moves: false };
const calls: [string, any][] = [];
gw.connect = async () => {};
gw.rpc = async (m: string, p: any) => {
  if (m !== "session.resume" && m !== "session.steer" && m !== "session.interrupt" && m !== "prompt.submit") return {};
  if (m === "session.resume") {
    const r = { session_id: `rt-${p.session_id}`, running: turn.running, execution_generation: turn.gen, prompts: turn.prompts };
    if (turn.moves) (turn.moves = false), turn.gen++;
    return r;
  }
  calls.push([m, p]);
  if (turn.fail === m) throw new Error(`${m} timed out`);
  if (m === "prompt.submit") return { status: "queued" };
  if (!turn.running || p.execution_generation !== turn.gen) throw new Error("stale_generation");
  if (m === "session.interrupt") turn.running = false;
  return { status: "queued" };
};
const names = () => calls.map((c) => c[0]);

const S = await import("./index.ts");
const { agentRoutes } = await import("./agent.ts");
const { HermesHarness } = await import("./hermes.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");
const h = new HermesHarness("test");
h.bind((n, p) => S._testReport("hermes", n, p as any));
const event = (type: string, native: string, payload = {}) => gw.listeners.forEach((f: any) => f({ type, session_id: `rt-${native}`, payload }));

const app = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
const get = (n: string) => S.sessionList().find((s) => s.id === `hermes~${n}`)!;
async function call(path: string, body: Record<string, unknown>) {
  const r = await fetch(base + path, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ caller: "orch", ...body }) });
  return { status: r.status, body: (await r.json()) as any };
}
const seed = (native: string, state: string, more = {}) => {
  const now = Date.now();
  S._testSeed(h, { id: `hermes~${native}`, harness: "hermes", native, area: null, title: native, titleSource: "user", state, stateAt: now, createdAt: now, updatedAt: now, ...more } as any);
};
const send = (n: string, text = "Nimm Blau") => call(`/api/agent/sessions/hermes~${n}/send`, { text });
const act = (n: string, body: object) => call(`/api/agent/sessions/hermes~${n}/action`, { ...body });

before(async () => {
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  agentRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
});
after(() => app.close());
beforeEach(() => {
  calls.length = 0;
  Object.assign(turn, { running: true, gen: 5, prompts: [], fail: null, moves: false });
  seed("orch", "running");
  seed("kid", "running", { parent: "hermes~orch" });
  seed("other", "running");
});

test("a working child: into its turn, and its answer still comes back to the parent", async () => {
  const r = await send("kid");
  assert.deepEqual([r.status, r.body.ok, r.body.delivery], [200, true, "steered"]);
  assert.match(r.body.say, /^Eingesteuert/);
  assert.deepEqual(calls, [["session.steer", { session_id: "rt-kid", text: "Nimm Blau", execution_generation: 5 }]]);
  calls.length = 0;
  event("message.complete", "kid", { text: "Ist blau." });
  await new Promise((go) => setTimeout(go, 200));
  // The report itself is not steered: the parent gets it as its next message.
  const report = calls.filter((c) => c[0] === "prompt.submit");
  assert.equal(report.length, 1);
  assert.equal(report[0][1].session_id, "rt-orch");
  assert.match(report[0][1].text, /Rückmeldung aus Unter-Session[\s\S]*Ist blau\./);
  assert.ok(!names().includes("session.steer"));
});

test("another session: into its turn with the header", async () => {
  const r = await send("other");
  assert.deepEqual([r.body.relayed, r.body.delivery], [true, "steered"]);
  assert.equal(calls[0][1].text, "[von Session „orch“]\n\nNimm Blau");
});

test("nothing running: the next message", async () => {
  turn.running = false;
  seed("kid", "replied", { parent: "hermes~orch" });
  const r = await send("kid");
  assert.equal(r.body.delivery, "next");
  assert.match(r.body.say, /nächste Nachricht/);
  assert.deepEqual(names(), ["prompt.submit"]);
  assert.equal(get("kid").state, "running");
});

test("the turn changes in between: into the new one", async () => {
  turn.moves = true;
  assert.equal((await send("kid")).body.delivery, "steered");
  assert.deepEqual(calls.map((c) => c[1].execution_generation), [5, 6]);
});

test("a timeout: said, never sent twice", async () => {
  turn.fail = "session.steer";
  for (const n of ["kid", "other"]) {
    calls.length = 0;
    const r = await send(n);
    assert.deepEqual([r.body.ok, r.body.delivery, r.body.relayed], [false, "unclear", undefined]);
    assert.match(r.body.say, /Unklar/);
    assert.deepEqual(names(), ["session.steer"]);
  }
  Object.assign(turn, { running: false, fail: "prompt.submit" });
  calls.length = 0;
  assert.equal((await send("kid")).body.delivery, "unclear");
  assert.deepEqual(names(), ["prompt.submit"]);
});

test("an open question stays open: read after its answer, still waiting", async () => {
  turn.prompts = [{ kind: "clarify" }];
  seed("kid", "waiting", { parent: "hermes~orch" });
  const r = await send("kid");
  assert.deepEqual([r.body.delivery, r.body.asking], ["steered", true]);
  assert.match(r.body.say, /beantwortet sie nicht/);
  assert.deepEqual(names(), ["session.steer"]);
  assert.equal(get("kid").state, "waiting");
});

test("Alex's own message from the phone: into the turn, a picture by its path; a timeout is an error", async () => {
  await S.sendAsAlex("hermes~other", "Und in Grün", [{ name: "a.pdf", mime: "application/pdf", data: "", path: "/x/a.pdf" }]);
  assert.deepEqual(names(), ["session.steer"]);
  assert.equal(calls[0][1].text, "Und in Grün\n\n[Angehängte Datei: a.pdf → /x/a.pdf]");
  assert.equal(get("other").state, "running");
  turn.fail = "session.steer";
  calls.length = 0;
  await assert.rejects(S.sendAsAlex("hermes~other", "Nochmal"), /Unklar/);
  assert.deepEqual(names(), ["session.steer"]);
  turn.running = false;
  await S.sendAsAlex("hermes~other", "Weiter");
  assert.equal(calls.at(-1)![0], "prompt.submit");
});

test("stop: with the turn's generation, again when it changed, and fine when nothing runs", async () => {
  turn.moves = true;
  const r = await act("other", { action: "stop" });
  assert.deepEqual([r.status, r.body.state], [200, "replied"]);
  assert.match(r.body.say, /ist gestoppt/);
  assert.deepEqual(calls.map((c) => [c[0], c[1].execution_generation]), [["session.interrupt", 5], ["session.interrupt", 6]]);
  seed("other", "running");
  calls.length = 0;
  const none = await act("other", { action: "stop" });
  assert.deepEqual([none.status, none.body.state, calls.length], [200, "replied", 0]);
  assert.match(none.body.say, /läuft gerade nicht/);
});

test("close with force stops the turn, also a waiting one; it stays open when that fails", async () => {
  turn.fail = "session.interrupt";
  assert.equal((await act("other", { action: "close", force: true })).status, 502);
  assert.equal(get("other").state, "running");
  turn.fail = null;
  seed("other", "waiting");
  const r = await act("other", { action: "close", force: true });
  assert.deepEqual([r.status, r.body.state, turn.running], [200, "done", false]);
});
