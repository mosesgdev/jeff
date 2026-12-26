// The status pill's rules: which state wins, what counts as waiting, and that nothing is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOf, limitOf, pillSince, pillStates, pillWord, t3Pill, tasksOf, type PillInput, type PillTask } from "./statusPill.ts";
import type { Session } from "./sessions.ts";
import type { T3Item } from "./t3.ts";

const NOW = new Date(2026, 11, 26, 14, 0).getTime();
const kinds = (x: Partial<PillInput>) => pillStates({ turn: false, ...x }).map((s) => s.k);
const word = (x: Partial<PillInput>) => pillWord(pillStates({ turn: false, ...x })[0], NOW);
const sub = (o: Partial<PillTask> = {}): PillTask => ({ key: "a", id: "a", title: "Tests", since: NOW - 5000, ...o });
const all: Partial<PillInput> = {
  turn: true, status: "Befehl · pnpm test", since: NOW - 9000,
  tasks: [sub(), sub({ key: "b", id: "b", need: "Frage" })],
  background: [{ id: "w", label: "batch.sh", startedAt: NOW - 60_000 }],
  queue: [{ id: "q", run: "r", text: "Danach bitte deployen" }],
  limit: { reset: NOW + 3600_000, text: "Limit" },
  branch: { from: "main", to: "feature" },
};

test("nothing goes on: no pill", () => assert.deepEqual(kinds({}), []));

test("one pill, the most urgent first, the rest behind it", () => {
  assert.deepEqual(kinds(all), ["limit", "need", "work", "wait", "background", "queue", "branch"]);
  const order: (keyof PillInput)[] = ["limit", "tasks", "turn", "background", "queue", "branch"];
  const lead: string[] = [];
  const x: Partial<PillInput> = { ...all };
  for (const k of order) {
    lead.push(kinds(x)[0]);
    delete x[k];
  }
  assert.deepEqual(lead, ["limit", "need", "work", "background", "queue", "branch"]);
});

test("it works or it waits, never both words for the same thing", () => {
  assert.deepEqual(kinds({ turn: true, status: "Befehl · ls", tasks: [sub()] }), ["work", "wait"], "a step of its own runs");
  assert.deepEqual(kinds({ turn: true, spoke: true, tasks: [sub()] }), ["wait"], "its words are finished");
  assert.deepEqual(kinds({ turn: true, status: "delegate_task · Tests", tasks: [sub()] }), ["wait"], "the running tool is the waiting");
  assert.deepEqual(kinds({ turn: true, status: "mcp__t3-code__t3_thread_wait · x", tasks: [sub()] }), ["wait"]);
  assert.deepEqual(kinds({ turn: false, tasks: [sub()] }), ["wait"], "the turn is over, the Unter-Session still runs");
  assert.deepEqual(kinds({ turn: true, parked: true }), ["background"], "T3 parks the turn: nothing is being thought");
});

test("the words: singular, plural, kinds", () => {
  assert.equal(word({ tasks: [sub()] }), "Wartet auf 1 Unter-Session");
  assert.equal(word({ tasks: [sub(), sub({ key: "b", id: undefined })] }), "Wartet auf 1 Unter-Session und 1 Subagent");
  assert.equal(word({ tasks: [sub({ need: "Frage" })] }), "1 Unter-Session braucht dich");
  assert.equal(word({ tasks: [sub({ need: "Frage" }), sub({ key: "b", need: "Freigabe" })] }), "2 Unter-Sessions brauchen dich");
  assert.equal(word({ queue: [{ id: "1", run: "1", text: "a" }] }), "1 Nachricht wartet");
  assert.equal(word({ turn: true }), "Denkt nach");
});

test("the time runs since the longest waiting task", () => {
  const s = pillStates({ turn: false, tasks: [sub({ since: 5 }), sub({ key: "b", since: 3 }), sub({ key: "c", since: null })] });
  assert.equal(pillSince(s[0]), 3);
  assert.equal(pillSince(pillStates({ turn: true })[0]), null, "an unknown start shows no time");
});

test("limit: only from a usage limit, the reset only when its text names it", () => {
  assert.equal(limitOf(null), null);
  assert.equal(limitOf({ error: "Tool crashed", cls: "unknown", at: NOW }, NOW), null);
  const bare = limitOf({ error: "You've hit your usage limit.", cls: "rate_limit", at: NOW }, NOW);
  assert.equal(bare?.reset, null);
  assert.equal(pillWord({ k: "limit", ...bare! }, NOW), "Limit erreicht");
  const known = limitOf({ error: "Beide Konten am Limit. Reset 26.12. 17:30", cls: "rate_limit", at: NOW }, NOW)!;
  assert.equal(pillWord({ k: "limit", ...known }, NOW), "Limit erreicht · Reset 17:30");
  assert.equal(pillWord({ k: "limit", ...known }, NOW + 4 * 3600_000), "Limit seit 17:30 zurückgesetzt");
  assert.equal(limitOf({ error: "usage limit", cls: "rate_limit", at: NOW - 3 * 86_400_000 }, NOW), null, "days old: over");
});

test("branch: only in the thread's own folder", () => {
  const s = { branch: "t3/a", cwd: "/w/a" };
  assert.deepEqual(branchOf(s, { branch: "main", cwd: "/w/a" }), { from: "t3/a", to: "main" });
  assert.equal(branchOf(s, { branch: "main", cwd: "/w/b" }), null, "it works in another checkout");
  assert.equal(branchOf(s, { branch: "t3/a", cwd: "/w/a" }), null);
  assert.equal(branchOf(s, { branch: "HEAD", cwd: "/w/a" }), null, "a detached head names no branch");
  assert.equal(branchOf(s, null), null);
});

test("Unter-Sessions: running and waiting ones, no side questions, no finished ones", () => {
  const k = (id: string, o: Partial<Session>) => ({ id, title: id, harness: "hermes", parent: "p", state: "running", stateAt: NOW - 1000, activeAt: NOW, updatedAt: NOW, ...o }) as Session;
  const t = tasksOf([k("läuft", {}), k("alt", { stateAt: NOW - 9000 }), k("wartet", { state: "waiting" }), k("btw", { side: true }), k("fertig", { state: "done" })], NOW);
  assert.deepEqual(t.map((x) => [x.id, !!x.need]), [["alt", false], ["läuft", false], ["wartet", true]]);
});

test("T3: tool, start and parking come from the items; an unloaded start is unknown", () => {
  const user = { kind: "user", id: "u", at: 1000, text: "Los" } as T3Item;
  const tool = (name: string, status: string) => ({ kind: "tool", id: name, at: 2000, name, input: "pnpm\n test", status }) as unknown as T3Item;
  const said = { kind: "assistant", id: "s", at: 3000, text: "Ich warte.", streaming: false } as unknown as T3Item;
  assert.deepEqual({ ...t3Pill([user, tool("Befehl", "running")], [], true) }, { status: "Befehl · pnpm test", since: 1000, tasks: [], queue: [] });
  assert.equal(t3Pill([tool("Befehl", "running")], [], true).since, null);
  assert.equal(t3Pill([user, tool("mcp__t3-code__t3_background_wait", "completed"), said], [], true).parked, true);
  assert.equal(t3Pill([user, tool("Befehl", "completed"), said], [], true).parked, undefined, "only the moment between two steps");
  assert.deepEqual(t3Pill([user], [], false), { queue: [] }, "a finished turn has no work");
});
