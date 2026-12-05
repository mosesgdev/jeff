// Background workers Hermes starts for a session show up and keep the session running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { progressIn, workerLabel, workersByParent } from "./workers.ts";

test("tracked processes are grouped by their session; dead ones are left out", () => {
  const json = JSON.stringify([
    { session_id: "proc_a", parent_session_id: "local-1", pid: 11, command: "cd ~/w && time ./run_batch.sh 010; tail logs/b010.err", started_at: "1796512750.5" },
    { session_id: "proc_b", parent_session_id: "local-1", pid: 12, command: "x" },
    { session_id: "proc_c", owner_task_id: "local-2", pid: 13, command: "y" },
  ]);
  const m = workersByParent(["/h"], () => json, (pid) => pid !== 12);
  assert.deepEqual(m.get("local-1")!.map((w) => w.id), ["proc_a"]);
  assert.equal(m.get("local-2")!.length, 1);
  assert.equal(m.get("local-1")![0].startedAt, 1796512750500);
});

test("a worker is named by its script, and its progress is the last n/total it printed", () => {
  assert.equal(workerLabel("cd ~/data/impactrecycling/work && time ./run_batch.sh 010; tail -c 600 logs/b010.err"), "./run_batch.sh 010");
  assert.equal(workerLabel("cd ~/w && ls batches | sed 's/b\\([0-9]*\\).json/\\1/' | xargs -P 6 -n 1 ./run_batch.sh"), "run_batch.sh · 6 parallel");
  assert.deepEqual(progressIn("start\n1/91 fertig\n2/91 fertig\n"), { done: 2, total: 91 });
  assert.equal(progressIn("nothing yet"), null);
});
