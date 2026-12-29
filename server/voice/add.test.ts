import assert from "node:assert/strict";
import { test } from "node:test";
import { addToTurn } from "./add.ts";

const gw = (resume: any, steer: () => any) => {
  const calls: { m: string; p: any }[] = [];
  return { calls, rpc: async (m: string, p: any) => (calls.push({ m, p }), m === "session.resume" ? resume : steer()) };
};
const running = { session_id: "rt", running: true, execution_generation: 7 };
const add = (g: ReturnType<typeof gw>, file?: any) => addToTurn("n", undefined, "aber nur iPhone", file, g as any);

test("into the running turn, with the hint hidden behind the context mark", async () => {
  const g = gw(running, () => ({ status: "queued" }));
  assert.equal(await add(g, { name: "Bild.jpg", mime: "image/jpeg", data: "", path: "/x/Bild.jpg" }), "steered");
  const p = g.calls[1].p;
  assert.deepEqual([g.calls[1].m, p.session_id, p.execution_generation], ["session.steer", "rt", 7]);
  assert.match(p.text, /^aber nur iPhone\n\n\[Angehängte Datei: Bild\.jpg → \/x\/Bild\.jpg\]\n\n--- Attached Context ---\n\[Jeff-App: gesprochen/);
});

test("nothing running, a question open, refused: the next message instead; when it may have arrived: never again", async () => {
  const no = () => assert.fail("no steer");
  assert.equal(await add(gw({ ...running, running: false }, no)), "idle");
  assert.equal(await add(gw({ ...running, prompts: [{}] }, no)), "idle");
  assert.equal(await add(gw(running, () => ({ status: "rejected", delivered: false }))), "idle");
  assert.equal(await add(gw(running, () => ({ status: "rejected" }))), "unclear");
  assert.equal(await add(gw(running, () => Promise.reject(new Error("stale_generation")))), "idle");
  assert.equal(await add(gw(running, () => Promise.reject(new Error("Hermes gateway disconnected")))), "unclear");
});
