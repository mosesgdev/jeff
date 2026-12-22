// Koordinator pro Projekt (server/projects/coordinator.ts): settings in the front matter (on, off, on again), exactly
// one coordinator per project, its instruction exactly once and hidden, the limit and the queue (also after a
// restart), a failed start, switching off with waiting tasks, closing the project, and projects without a
// coordinator unchanged. Fixture vault (its own Git repo) and a fake Hermes only.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-coord-"));
const vaults = join(root, "vaults");
const ops = join(vaults, "mosesgdev");
const base = join(ops, "projekte");
const page = (title: string, front = "") => `---\ntitle: ${title}\ncreated: 2026-12-01\n${front}---\n# ${title}\n\n## Ziel\nZiel von ${title}.\n\n## Stand\n\n## Regeln\n`;
for (const [id, title, front] of [
  ["app", "Muster-App", "aliases: [MA]\n"],
  ["web", "Webseite", ""],
  ["zwei", "Zwei", "koordinator: an\nkoordinator-sessions: 2\n"],
  ["fehl", "Fehlstart", "koordinator: an\nkoordinator-sessions: 1\n"],
  ["aus", "Ausschalten", "koordinator: an\nkoordinator-sessions: 1\n"],
  ["zu", "Abschluss", "koordinator: an\nkoordinator-sessions: 1\n"],
] as const) {
  mkdirSync(join(base, "muster", id), { recursive: true });
  writeFileSync(join(base, "muster", id, "context.md"), page(title, front));
}
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
const g = (...a: string[]) => execFileSync("git", ["-C", ops, ...a], { encoding: "utf8" });
g("init", "-q", "-b", "main");
g("config", "user.email", "t@t");
g("config", "user.name", "t");
g("add", "-A");
g("commit", "-q", "-m", "start");
const env = { JEFF_VAULTS: vaults, JEFF_CONFIG: join(root, "jeff.json"), JEFF_DATA: join(root, "data"), JEFF_REPORT_WAIT_MS: "0" };
Object.assign(process.env, env);

const { projectOf, withFront, setClosed } = await import("./index.ts");
const C = await import("./coordinator.ts");
const { _testSeed, _testFlush, sessionList } = await import("../sessions/index.ts");

type Start = { prompt: string; context?: string | null; parent?: string | null; title: string; project?: string | null };
const starts: Start[] = [];
const sends: { native: string; text: string; context?: string | null }[] = [];
const updates = new Map<string, (n: string, p: object) => void>();
let failNext: string | null = null;
let n = 0;
const fake = {
  id: "hermes",
  online: () => true,
  start: async (r: Start, update: (n: string, p: object) => void) => {
    if (failNext) {
      const m = failNext;
      failNext = null;
      throw new Error(m);
    }
    await new Promise((ok) => setTimeout(ok, 20)); // two windows at the same moment really overlap
    starts.push(r);
    const native = `n${++n}`;
    updates.set(native, update);
    return { native };
  },
  send: async (native: string, text: string, _a: unknown, _f: unknown, context?: string | null) => void sends.push({ native, text, context }),
  stop: async () => {},
};
const now = Date.now();
_testSeed(fake as any, { id: "hermes~plain", harness: "hermes", native: "plain", area: "muster", title: "Ohne Koordinator", state: "replied", project: "web", stateAt: now, createdAt: now, updatedAt: now });
const rec = (id: string) => sessionList().find((s) => s.id === id)!;
const kids = (caller: string) => sessionList().filter((s) => s.parent === caller);
/** A child's turn ends (it no longer runs). */
const finish = (id: string) => updates.get(rec(id).native)!(rec(id).native, { state: "replied", lastAnswer: "fertig" });
const ask = (caller: string, title: string) => C.coordinatedStart(rec(caller), { title, prompt: `Auftrag ${title}`, runner: "hermes", area: "muster" }, () => import("../sessions/index.ts").then((m) => m.startSession({ area: "muster", title, prompt: `Auftrag ${title}`, harness: "hermes", parent: caller } as any)));

test("settings live in the front matter: on, off, on again; every other line stays", async () => {
  const file = join(base, "muster", "app", "context.md");
  assert.equal(projectOf("muster", "app")!.coordinator, false);
  assert.equal(projectOf("muster", "app")!.parallel, 3);
  await C.saveSettings("muster", "app", { coordinator: true, parallel: 4 });
  let t = readFileSync(file, "utf8");
  assert.match(t, /^---\ntitle: Muster-App\ncreated: 2026-12-01\naliases: \[MA\]\nkoordinator: an\nkoordinator-sessions: 4\n---\n/);
  assert.equal(projectOf("muster", "app")!.coordinator, true);
  assert.equal(projectOf("muster", "app")!.parallel, 4);
  await C.saveSettings("muster", "app", { coordinator: false });
  t = readFileSync(file, "utf8");
  assert.doesNotMatch(t, /koordinator: an/);
  assert.match(t, /koordinator-sessions: 4/);
  assert.equal(projectOf("muster", "app")!.coordinator, false);
  await C.saveSettings("muster", "app", { coordinator: true, parallel: 3 });
  t = readFileSync(file, "utf8");
  assert.match(t, /koordinator: an/);
  assert.doesNotMatch(t, /koordinator-sessions/); // the default needs no line
  assert.match(t, /## Ziel\nZiel von Muster-App\./);
  assert.ok(Number(g("rev-list", "--count", "HEAD").trim()) >= 4, "each change one commit");
  // Pure: a key in place, a new one at the end, none at all.
  assert.equal(withFront("---\na: 1\nb: 2\n---\nx", { a: "3", c: "4" }), "---\na: 3\nb: 2\nc: 4\n---\nx");
  assert.equal(withFront("---\na: 1\n---\nx", { a: null }), "x");
});

test("exactly one coordinator per project, made with Alex's first message (two windows at once), its instruction once and hidden", async () => {
  starts.length = sends.length = 0;
  assert.equal(C.coordinatorOf("muster", "app"), null); // switched on: nothing made yet
  const [a, b] = await Promise.all([C.askCoordinator("muster", "app", "Erste Aufgabe"), C.askCoordinator("muster", "app", "Zweite aus dem anderen Fenster")]);
  assert.equal(a.session.id, b.session.id);
  assert.equal(starts.length, 1);
  assert.equal(sessionList().filter((s) => s.coordinator === "app").length, 1);
  const s = rec(a.session.id);
  assert.equal(s.project, "app");
  assert.equal(s.title, "Koordinator Muster-App");
  // The instruction and the project's context ride hidden with the first message, once.
  assert.equal(starts[0].prompt, "Erste Aufgabe");
  assert.equal((starts[0].context ?? "").split("[Koordinator · einmal zum Start]").length, 2);
  assert.match(starts[0].context ?? "", /jeff_start_session/);
  assert.ok((starts[0].context ?? "").split("\n\n")[0].length <= 1500);
  // The second window's message went to the same conversation, without the instruction.
  assert.deepEqual(sends.map((x) => [x.text, x.context ?? null]), [["Zweite aus dem anderen Fenster", null]]);
  await C.askCoordinator("muster", "app", "Dritte");
  assert.equal(sends.at(-1)!.context ?? null, null);
  assert.equal(starts.length, 1);
});

test("off: the conversation stays an ordinary session; on again: the same conversation goes on", async () => {
  const before = C.coordinatorOf("muster", "app")!.id;
  await C.saveSettings("muster", "app", { coordinator: false });
  assert.equal(C.activeProjectOf(rec(before)), null);
  assert.equal(rec(before).archived, undefined);
  await assert.rejects(C.askCoordinator("muster", "app", "x"), /aus/);
  await C.saveSettings("muster", "app", { coordinator: true });
  await C.askCoordinator("muster", "app", "Weiter");
  assert.equal(C.coordinatorOf("muster", "app")!.id, before);
  assert.equal(sessionList().filter((s) => s.coordinator === "app").length, 1);
});

test("the limit holds for the coordinator's children; over it a task waits, and starts by itself once one ends", async () => {
  const { session } = await C.askCoordinator("muster", "zwei", "Los");
  const c = session.id;
  const r1 = await ask(c, "Eins");
  const r2 = await ask(c, "Zwei");
  const r3 = await ask(c, "Drei");
  assert.ok("started" in r1 && "started" in r2);
  assert.ok("waiting" in r3);
  assert.equal(C.runningChildren(c).length, 2);
  assert.equal(C.coordinatorState("muster", "zwei").waiting.map((w) => w.title).join(), "Drei");
  // Sub-sessions inherit the project (the existing way).
  assert.equal(rec((r1 as any).started.id).project, "zwei");
  finish((r1 as any).started.id);
  await C.drain();
  assert.deepEqual(kids(c).map((k) => k.title).sort(), ["Drei", "Eins", "Zwei"]);
  assert.equal(C.coordinatorState("muster", "zwei").waiting.length, 0);
  assert.equal(C.runningChildren(c).length, 2);
});

test("after a restart the queue is still there and starts once there is room (a fresh process)", async () => {
  const c = C.coordinatorOf("muster", "zwei")!.id;
  const r = await ask(c, "Vier");
  assert.ok("waiting" in r);
  // Make room, write both files, then a second process reads them and starts the waiting task. All of this runs
  // without yielding, so this process's own drain (a timer) cannot start it first.
  C.runningChildren(c).forEach((k) => finish(k.id));
  _testFlush();
  C._testQueue.flush();
  const waiting = JSON.parse(readFileSync(join(root, "data", "coordinator-queue.json"), "utf8"));
  assert.equal(waiting.waiting[0].title, "Vier");
  const script = `
    const { _testSeed, sessionList } = await import(${JSON.stringify(new URL("../sessions/index.ts", import.meta.url).href)});
    const C = await import(${JSON.stringify(new URL("./coordinator.ts", import.meta.url).href)});
    const started = [];
    _testSeed({ id: "hermes", online: () => true, start: async (r) => (started.push(r.title), { native: "after" }), send: async () => {}, stop: async () => {} }, sessionList().find((s) => s.id === ${JSON.stringify(c)}));
    const before = C.coordinatorState("muster", "zwei").waiting.map((w) => w.title);
    await C.drain();
    console.log(JSON.stringify({ before, started, after: C.coordinatorState("muster", "zwei").waiting.length }));
  `;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ...env }, encoding: "utf8" });
  const got = JSON.parse(out.stdout.trim().split("\n").at(-1) || "{}");
  assert.deepEqual(got.before, ["Vier"], out.stderr);
  assert.deepEqual(got.started, ["Vier"]);
  assert.equal(got.after, 0);
  // This process stands for the one before the restart: it lets go of the task the new one started.
  C.removeWaiting(waiting.waiting[0].id);
});

test("a waiting task that fails to start tells the coordinator once and leaves the queue (no loop)", async () => {
  const { session } = await C.askCoordinator("muster", "fehl", "Los");
  const c = session.id;
  const r1 = await ask(c, "Läuft");
  const r2 = await ask(c, "Kaputt");
  assert.ok("started" in r1 && "waiting" in r2);
  sends.length = 0;
  failNext = "T3 auf MacBook ist gerade nicht erreichbar.";
  finish((r1 as any).started.id);
  await C.drain();
  await C.drain();
  const notes = sends.filter((x) => x.native === rec(c).native && /Warteschlange/.test(x.text));
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /„Kaputt“ konnte nicht starten: T3 auf MacBook ist gerade nicht erreichbar/);
  assert.equal(C.coordinatorState("muster", "fehl").waiting.length, 0);
  assert.ok(!kids(c).some((k) => k.title === "Kaputt"));
});

test("switching off with waiting tasks: refused until Alex chooses; drop removes them, start starts them", async () => {
  const { session } = await C.askCoordinator("muster", "aus", "Los");
  const c = session.id;
  await ask(c, "Läuft");
  await ask(c, "Wartet A");
  await ask(c, "Wartet B");
  await assert.rejects(C.saveSettings("muster", "aus", { coordinator: false }), /2 Aufgaben warten/);
  assert.equal(projectOf("muster", "aus")!.coordinator, true);
  // One is removed by hand (visible and removable), the other started when switching off.
  C.removeWaiting(C.coordinatorState("muster", "aus").waiting[0].id);
  await C.saveSettings("muster", "aus", { coordinator: false, waiting: "start" });
  assert.equal(projectOf("muster", "aus")!.coordinator, false);
  assert.deepEqual(kids(c).map((k) => k.title).sort(), ["Läuft", "Wartet B"]);
  assert.equal(C.coordinatorState("muster", "aus").waiting.length, 0);
  // Off: no limit any more, its sessions run on.
  const r = await ask(c, "Frei");
  assert.ok("started" in r);
  assert.equal(C.runningChildren(c).length, 3);
});

test("a closed project starts nothing from the queue", async () => {
  const { session } = await C.askCoordinator("muster", "zu", "Los");
  const c = session.id;
  const r1 = await ask(c, "Läuft");
  await ask(c, "Wartet");
  await setClosed("muster", "zu", true);
  finish((r1 as any).started.id);
  await C.drain();
  assert.ok(!kids(c).some((k) => k.title === "Wartet"));
  assert.equal(C.coordinatorState("muster", "zu").waiting.length, 1); // still listed, Alex can remove it
  assert.equal(C.coordinatorState("muster", "zu").on, false);
});

test("projects without a coordinator are unchanged: sub-sessions start as before, without a limit", async () => {
  const before = starts.length;
  for (const t of ["a", "b", "c", "d", "e"]) assert.ok("started" in (await ask("hermes~plain", t)));
  assert.equal(starts.length, before + 5);
  assert.ok(starts.slice(before).every((s) => !/Koordinator · einmal/.test(s.context ?? "")));
  assert.equal(rec("hermes~plain").coordinator, undefined);
});
