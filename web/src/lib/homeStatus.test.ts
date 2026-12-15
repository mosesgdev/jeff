// Jeff's main view: "braucht dich" only for what really waits, replied = "neu", the orchestrator rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { homeGroups, kindOf, ownKind, totals, visibleRows } from "./homeStatus.ts";
import type { Session } from "./sessions.ts";

const NOW = 1_800_000_000_000;
let n = 0;
const ses = (p: Partial<Session>): Session => ({ id: `s${++n}`, harness: "hermes", native: `n${n}`, area: "jeff", title: `S${n}`, state: "replied", createdAt: NOW - 10_000 + n, updatedAt: NOW - 5_000, stateAt: NOW - 5_000, ...p });
const AREAS = [
  { id: "jeff", name: "Jeff App" },
  { id: "immo", name: "immoautomation" },
];

test("replied is neu, never braucht dich", () => {
  const s = ses({ state: "replied" });
  assert.deepEqual(ownKind(s, NOW), { k: "neu" });
  const [g] = homeGroups([s], AREAS, NOW);
  assert.equal(g.need, 0);
  assert.equal(g.neu, 1);
});

test("opening a replied session takes it out of neu", () => {
  const s = ses({ state: "replied", stateAt: NOW - 5_000, seenAt: NOW - 1_000 });
  assert.equal(ownKind(s, NOW).k, "off");
  assert.deepEqual(homeGroups([s], AREAS, NOW), []);
  // a newer answer after the visit is new again
  assert.equal(ownKind({ ...s, stateAt: NOW }, NOW + 1).k, "neu");
});

test("closed (Erledigt) and archived ones are off", () => {
  assert.equal(ownKind(ses({ state: "done" }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "replied", archived: true }), NOW).k, "off");
});

test("the kind of need comes from the data: Freigabe, Frage, Blockiert, else Braucht dich", () => {
  assert.deepEqual(ownKind(ses({ state: "waiting", preview: "Freigabe: git push" }), NOW), { k: "need", need: "freigabe" });
  assert.deepEqual(ownKind(ses({ state: "waiting", ask: { question: "Welche Variante?", options: [] } }), NOW), { k: "need", need: "frage" });
  assert.deepEqual(ownKind(ses({ state: "replied", ask: { question: "A oder B?", options: [{ label: "A" }, { label: "B" }] } }), NOW), { k: "need", need: "frage" });
  assert.deepEqual(ownKind(ses({ state: "waiting", preview: "Wartet" }), NOW), { k: "need", need: "wartet" });
  assert.deepEqual(ownKind(ses({ state: "failed", stateAt: NOW - 3_600_000 }), NOW), { k: "need", need: "blockiert" });
  // an old or closed failure is history
  assert.equal(ownKind(ses({ state: "failed", stateAt: NOW - 3 * 86_400_000 }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "failed", closedAt: NOW - 1 }), NOW).k, "off");
});

test("orchestrator: a waiting child makes the parent braucht dich, a running child makes it läuft", () => {
  const parent = ses({ state: "replied", seenAt: NOW });
  const waitingKid = ses({ state: "waiting", preview: "Freigabe: deploy", parent: parent.id, harness: "t3-mac" });
  assert.deepEqual(kindOf(parent, [waitingKid], NOW), { k: "need", need: "freigabe" });
  const runningKid = ses({ state: "running", parent: parent.id });
  assert.deepEqual(kindOf(parent, [runningKid], NOW), { k: "run" });
  // need wins over run
  assert.equal(kindOf(parent, [runningKid, waitingKid], NOW).k, "need");
  // a closed parent with a waiting child still shows, the child under it, not as a row of its own
  const done = ses({ state: "done" });
  const kid = ses({ state: "waiting", parent: done.id });
  const [g] = homeGroups([done, kid], AREAS, NOW);
  assert.equal(g.rows.length, 1);
  assert.equal(g.rows[0].s.id, done.id);
  assert.deepEqual(g.rows[0].kids.map((k) => k.id), [kid.id]);
  // counts are rows that show the word: the parent and its waiting child
  assert.equal(g.need, 2);
});

test("groups: Bereiche with something waiting first, then by activity; empty ones left out; no Bereich = Ohne Bereich", () => {
  const a = ses({ area: "jeff", state: "running", activeAt: NOW });
  const b = ses({ area: "immo", state: "waiting", activeAt: NOW - 50_000 });
  const c = ses({ area: null, state: "replied" });
  const d = ses({ area: "immo", state: "done" });
  const gs = homeGroups([a, b, c, d], AREAS, NOW);
  assert.deepEqual(gs.map((g) => g.name), ["immoautomation", "Jeff App", "Ohne Bereich"]);
  assert.deepEqual(totals(gs), { need: 1, blocked: 0, run: 1, neu: 1 });
});

test("rows: braucht dich → läuft → neu; running ones never fall into 'weitere' while there is room", () => {
  const neu = Array.from({ length: 6 }, (_, i) => ses({ state: "replied", activeAt: NOW - i }));
  const run = [ses({ state: "running", activeAt: NOW - 100_000 }), ses({ state: "running", activeAt: NOW - 200_000 })];
  const wait = ses({ state: "waiting", activeAt: NOW - 300_000 });
  const [g] = homeGroups([...neu, ...run, wait], AREAS, NOW);
  const shown = visibleRows(g, 5);
  assert.deepEqual(shown.slice(0, 3).map((r) => r.kind.k), ["need", "run", "run"]);
  assert.equal(g.rows.length - shown.length, 4);
});

test("a side question never needs Alex; a /branch copy is a row of its own", () => {
  const parent = ses({ state: "replied", seenAt: NOW });
  const side = ses({ state: "waiting", side: true, parent: parent.id });
  assert.equal(ownKind(side, NOW).k, "off");
  assert.equal(kindOf(parent, [side], NOW).k, "off");
  const branch = ses({ state: "replied", branch: true, parent: parent.id });
  const [g] = homeGroups([parent, branch], AREAS, NOW);
  assert.deepEqual(g.rows.map((r) => r.s.id), [branch.id]);
});

test("'N laufen' matches the 'arbeitet' rows, child rows included", () => {
  const p1 = ses({ state: "replied", seenAt: NOW });
  const k1 = ses({ state: "running", parent: p1.id });
  const p2 = ses({ state: "running" });
  const [g] = homeGroups([p1, k1, p2], AREAS, NOW);
  const rows = g.rows.flatMap((r) => [r.kind, ...r.kids.map((k) => ownKind(k, NOW))]).filter((k) => k.k === "run").length;
  assert.equal(g.run, 3);
  assert.equal(rows, 3);
});
