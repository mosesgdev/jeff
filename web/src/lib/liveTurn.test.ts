import assert from "node:assert/strict";
import { test } from "node:test";
import { steerTurn, stopTurn } from "./liveTurn.ts";

/** Answers in order per method; an Error is thrown. */
const gw = (answers: Record<string, any[]>) => {
  const calls: [string, any][] = [];
  const rpc = async (m: string, p: any) => {
    calls.push([m, p]);
    const a = answers[m]?.shift();
    if (a === undefined) assert.fail(`${m} not expected`);
    if (a instanceof Error) throw a;
    return a;
  };
  return { rpc, calls, names: () => calls.map((c) => c[0].replace("session.", "")) };
};
const at = (gen: number, more = {}) => ({ session_id: "rt", running: true, execution_generation: gen, ...more });
const idle = { session_id: "rt", running: false, execution_generation: 9 };
const stale = () => new Error("stale_generation");

test("steer: with the current generation; the turn changed: read again, once; it ended: idle", async () => {
  const g = gw({ "session.resume": [at(3)], "session.steer": [{ status: "queued" }] });
  assert.deepEqual(await steerTurn(g.rpc, "n", () => "x"), { status: "steered", asking: false });
  assert.deepEqual(g.calls[1][1], { session_id: "rt", text: "x", execution_generation: 3 });

  const next = gw({ "session.resume": [at(3), at(4)], "session.steer": [stale(), { status: "queued" }] });
  assert.equal((await steerTurn(next.rpc, "n", () => "x")).status, "steered");
  assert.equal(next.calls[3][1].execution_generation, 4);

  const over = gw({ "session.resume": [at(3), idle], "session.steer": [stale()] });
  assert.equal((await steerTurn(over.rpc, "n", () => "x")).status, "idle");
  const twice = gw({ "session.resume": [at(3), at(4)], "session.steer": [stale(), stale()] });
  assert.equal((await steerTurn(twice.rpc, "n", () => "x")).status, "idle");
});

test("steer: no turn makes no text; a lost line or a timeout is unclear and tried once; an unreadable session throws", async () => {
  assert.equal((await steerTurn(gw({ "session.resume": [idle] }).rpc, "n", () => assert.fail("no text"))).status, "idle");
  for (const e of ["session.steer timed out", "Hermes gateway disconnected", "session.steer: keine Antwort", "Verbindung zu Jeff getrennt"]) {
    const g = gw({ "session.resume": [at(3)], "session.steer": [new Error(e)] });
    assert.equal((await steerTurn(g.rpc, "n", () => "x")).status, "unclear", e);
    assert.deepEqual(g.names(), ["resume", "steer"]);
  }
  await assert.rejects(steerTurn(gw({ "session.resume": [new Error("session.resume timed out")] }).rpc, "n", () => "x"));
});

test("stop: with the current generation; changed: once more; nothing running is fine; a real failure is said", async () => {
  const g = gw({ "session.resume": [at(3)], "session.interrupt": [{}] });
  assert.equal(await stopTurn(g.rpc, "n"), "stopped");
  assert.deepEqual(g.calls[1][1], { session_id: "rt", execution_generation: 3 });
  const next = gw({ "session.resume": [at(3), at(4)], "session.interrupt": [stale(), {}] });
  assert.equal(await stopTurn(next.rpc, "n"), "stopped");
  assert.equal(next.calls[3][1].execution_generation, 4);
  assert.equal(await stopTurn(gw({ "session.resume": [at(3), idle], "session.interrupt": [stale()] }).rpc, "n"), "idle");
  assert.equal(await stopTurn(gw({ "session.resume": [idle] }).rpc, "n"), "idle");
  // Just sent, the turn starts a moment later.
  assert.equal(await stopTurn(gw({ "session.resume": [{ ...idle, pending: [{}] }, at(10)], "session.interrupt": [{}] }).rpc, "n"), "stopped");
  await assert.rejects(stopTurn(gw({ "session.resume": [at(3), at(4)], "session.interrupt": [stale(), stale()] }).rpc, "n"), /nochmal stoppen/);
  await assert.rejects(stopTurn(gw({ "session.resume": [at(3)], "session.interrupt": [new Error("session.interrupt timed out")] }).rpc, "n"), /timed out/);
});
