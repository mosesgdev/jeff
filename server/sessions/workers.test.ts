// Background workers Hermes starts for a session show up and keep the session running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { classify, killWorker, listeningPorts, noteProgress, portIn, progressIn, waitCandidates, workerLabel, workersByParent } from "./workers.ts";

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

test("a worker that listens on a port, or starts a known server, is a server; a batch script is not", () => {
  const w = (id: string, pid: number, command: string) => ({ id, pid, command, startedAt: 1 });
  const found = new Map([["s1", [w("p1", 101, "cd ~/mock && python3 -m http.server 4480"), w("p2", 102, "./run_batch.sh 010"), w("p3", 103, "node tool.js")]]]);
  const m = classify(found, () => new Map([[103, [5173]]]));
  const [a, b, c] = m.get("s1")!;
  assert.deepEqual([a.server, a.port], [true, 4480], "known server command, port from the command");
  assert.equal(b.server, undefined, "a batch job counts as work");
  assert.deepEqual([c.server, c.port], [true, 5173], "a LISTEN port makes it a server");
  assert.equal(classify(found, () => new Map()).get("s1")![2].server, true, "once a server, always a server");
  assert.equal(portIn("npx vite --port 5175"), 5175);
  assert.equal(portIn("./run_batch.sh 010"), undefined);
  assert.equal(portIn("ssh mini2 'ssh -N -o ExitOnForwardFailure=yes -L 4499:localhost:4410 x'"), 4499);
  assert.equal(classify(new Map([["s3", [w("p5", 105, "ssh mini2 'ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -R 9222:localhost:9222 mini1'")]]]), () => new Map()).get("s3")![0].server, true, "an ssh tunnel is long-lived");
  assert.equal(classify(new Map([["s2", [w("p4", 104, "pnpm vite build")]]]), () => new Map()).get("s2")![0].server, undefined);
});

test("a real python http.server is found listening through its shell, and stopping it ends the process", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const sh = spawn("sh", ["-c", `python3 -m http.server ${port} --bind 127.0.0.1 >/dev/null 2>&1`], { stdio: "ignore" });
  const t0 = Date.now();
  let ports: number[] = [];
  while (Date.now() - t0 < 8000 && !ports.length) {
    await new Promise((r) => setTimeout(r, 200));
    ports = listeningPorts([sh.pid!]).get(sh.pid!) ?? [];
  }
  assert.deepEqual(ports, [port]);
  const gone = new Promise((r) => sh.on("exit", r));
  killWorker(sh.pid!);
  await gone;
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(listeningPorts([sh.pid!]).get(sh.pid!) ?? [], [], "the python child is gone too");
  const res = await fetch(`http://127.0.0.1:${port}/`).then(() => "up", () => "down");
  assert.equal(res, "down");
});

test("a watcher only waits (JEFF_WAIT=1 or a waiting script's own name); progress, a port or doubt decide otherwise", () => {
  const w = (id: string, pid: number, command: string) => ({ id, pid, command, startedAt: 1 });
  const cmds: [string, string, boolean][] = [
    ["q1", "zsh /Users/x/.hermes/cache/scratch/t3-update/watch.sh", true],
    ["q2", "JEFF_WAIT=1 ./check_loop.sh", true],
    ["q3", "cd ~/w && export JEFF_WAIT=1; ./poll.sh", true],
    ["q4", "bash ./wait-for-deploy.sh 30", true],
    ["q5", "cd ~/h && python3 gateway-restart-when-idle.py", true],
    ["q6", "./wait_ci.sh", true],
    ["q6b", "zsh ~/.hermes/cache/scratch/t3-update/watch-night.sh 93810", true],
    ["q7", "npx vitest --watch", false],
    ["q8", "tsc --watch -p .", false],
    ["q9", "watch -n 5 ls", false],
    ["q10", "./run_batch.sh 010", false],
    ["q11", "cd ~/w && ./watchdog.sh", false],
    ["q12", "JEFF_WAIT=10 ./x.sh", false],
    ["q13", "pnpm run watch", false],
    ["q14", "node watch.shim.js", false],
    ["q15", "./stopwatch.sh", false],
  ];
  const found = new Map([["s4", cmds.map(([id, c], i) => w(id, 300 + i, c))]]);
  const m = classify(found, () => new Map()).get("s4")!;
  for (const [i, [id, c, wait]] of cmds.entries()) assert.equal(m[i].wait, wait || undefined, `${id}: ${c}`);
  assert.ok(m.every((x) => !x.server), "a watcher is not a server");
  // It prints progress (x/y): a batch from then on, also when the output moves on.
  noteProgress("q1");
  const again = classify(found, () => new Map()).get("s4")!;
  assert.equal(again[0].wait, undefined, "progress makes it a batch");
  assert.equal(classify(found, () => new Map()).get("s4")![0].wait, undefined, "and it stays one");
  // Only waiting ones are asked about their progress.
  assert.deepEqual(waitCandidates(classify(found, () => new Map())).map((x) => x.w.id), ["q2", "q3", "q4", "q5", "q6", "q6b"]);
  // A watcher that listens on a port is a server (a poll that no longer lists the others forgets them) (the server rule comes first).
  const srv = classify(new Map([["s5", [w("q20", 400, "./watch.sh")]]]), () => new Map([[400, [8080]]])).get("s5")![0];
  assert.deepEqual([srv.server, srv.wait], [true, undefined]);
});
