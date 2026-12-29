// Jeff's main view: "braucht dich" only for what really waits, replied = "neu", opened = "gesehen" (stays), the
// orchestrator rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEEN_MAX_MS, batchWorkersOf, chatActivity, heldInBackground, homeGroups, kindOf, needRows, nestedIn, ownKind, rank, totals, visibleRows, waitersOf, wordOf } from "./homeStatus.ts";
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

test("opening a replied session only takes away neu: it stays (gesehen), never off", () => {
  const s = ses({ state: "replied", stateAt: NOW - 5_000, seenAt: NOW - 1_000 });
  assert.deepEqual(ownKind(s, NOW), { k: "seen" });
  assert.notEqual(ownKind(s, NOW).k, "off");
  assert.equal(wordOf(ownKind(s, NOW)), "Fertig");
  const [g] = homeGroups([s], AREAS, NOW);
  assert.deepEqual(g.rows.map((r) => r.s.id), [s.id]);
  // a newer answer after the visit is new again
  assert.equal(ownKind({ ...s, stateAt: NOW }, NOW + 1).k, "neu");
});

test("closed (Erledigt) and archived ones are off", () => {
  assert.equal(ownKind(ses({ state: "done", closedAt: NOW - 1 }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "replied", closedAt: NOW - 1, seenAt: NOW }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "replied", archived: true }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "replied", seenAt: NOW, archived: true }), NOW).k, "off");
});

test("a seen session without activity for seven days is off", () => {
  const old = NOW - SEEN_MAX_MS - 1;
  assert.equal(SEEN_MAX_MS, 7 * 86_400_000);
  assert.equal(ownKind(ses({ state: "replied", stateAt: old, activeAt: old, seenAt: old + 1 }), NOW).k, "off");
  assert.equal(ownKind(ses({ state: "replied", stateAt: old, activeAt: NOW - 86_400_000, seenAt: old + 1 }), NOW).k, "seen");
});

test("seen ones: after neu, not in 'N neu', but they count for the five rows and 'N weitere'", () => {
  const seen = Array.from({ length: 4 }, (_, i) => ses({ state: "replied", seenAt: NOW, activeAt: NOW - i }));
  const neu = [ses({ state: "replied", activeAt: NOW - 500_000 }), ses({ state: "replied", activeAt: NOW - 600_000 })];
  const run = ses({ state: "running", activeAt: NOW - 900_000 });
  const [g] = homeGroups([...seen, ...neu, run], AREAS, NOW);
  assert.deepEqual(g.rows.map((r) => r.kind.k), ["run", "neu", "neu", "seen", "seen", "seen", "seen"]);
  assert.equal(g.neu, 2);
  assert.equal(g.seen, 4);
  assert.deepEqual(totals([g]), { need: 0, blocked: 0, run: 1, neu: 2 });
  assert.equal(g.rows.length - visibleRows(g, 5).length, 2);
  assert.ok(rank({ k: "neu" }) < rank({ k: "seen" }));
  // a group with only seen sessions still shows, with no count
  const [only] = homeGroups([ses({ state: "replied", seenAt: NOW })], AREAS, NOW);
  assert.equal(only.neu, 0);
  assert.equal(only.rows.length, 1);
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
  const parent = ses({ state: "done", closedAt: NOW });
  const side = ses({ state: "waiting", side: true, parent: parent.id });
  assert.equal(ownKind(side, NOW).k, "off");
  assert.equal(kindOf(parent, [side], NOW).k, "off");
  const branch = ses({ state: "replied", branch: true, parent: parent.id });
  const [g] = homeGroups([parent, branch], AREAS, NOW);
  assert.deepEqual(g.rows.map((r) => r.s.id), [branch.id]);
});

test("'N laufen' matches the 'Läuft' rows, child rows included", () => {
  const p1 = ses({ state: "replied", seenAt: NOW });
  const k1 = ses({ state: "running", parent: p1.id });
  const p2 = ses({ state: "running" });
  const [g] = homeGroups([p1, k1, p2], AREAS, NOW);
  const rows = g.rows.flatMap((r) => [r.kind, ...r.kids.map((k) => ownKind(k, NOW))]).filter((k) => k.k === "run").length;
  assert.equal(g.run, 3);
  assert.equal(rows, 3);
});

test("a server the session left running never counts as läuft; a batch worker does", () => {
  const srv = { id: "proc_s", label: "python3 -m http.server 4480", startedAt: NOW, server: true, port: 4480 };
  assert.deepEqual(ownKind(ses({ state: "replied", workers: [srv] }), NOW), { k: "neu" });
  // Held by an older rule: still not läuft.
  assert.deepEqual(ownKind(ses({ state: "running", heldByWorkers: true, workers: [srv] }), NOW), { k: "neu" });
  const batch = { id: "proc_b", label: "./run_batch.sh 010", startedAt: NOW };
  assert.deepEqual(ownKind(ses({ state: "running", heldByWorkers: true, workers: [srv, batch] }), NOW), { k: "run" });
  assert.deepEqual(ownKind(ses({ state: "running", workers: [srv] }), NOW), { k: "run" }, "its own turn still runs");
});

test("a watcher (it only waits) never counts as läuft, also when an older rule held the session with it", () => {
  const wait = { id: "proc_w", label: "zsh watch.sh", startedAt: NOW, wait: true };
  const batch = { id: "proc_b", label: "./run_batch.sh 010", startedAt: NOW };
  assert.deepEqual(ownKind(ses({ state: "replied", workers: [wait] }), NOW), { k: "neu" });
  assert.deepEqual(ownKind(ses({ state: "running", heldByWorkers: true, workers: [wait] }), NOW), { k: "neu" });
  assert.deepEqual(ownKind(ses({ state: "running", heldByWorkers: true, workers: [wait, batch] }), NOW), { k: "run" });
  assert.deepEqual(ownKind(ses({ state: "running", workers: [wait] }), NOW), { k: "run" }, "a real turn still runs");
  assert.equal(heldInBackground(ses({ state: "running", heldByWorkers: true, workers: [wait, batch] })), true);
  assert.equal(heldInBackground(ses({ state: "running", workers: [wait, batch] })), false, "its own turn is not background");
  assert.deepEqual(waitersOf(ses({ workers: [wait, batch] })).map((w) => w.id), ["proc_w"]);
  assert.deepEqual(batchWorkersOf(ses({ workers: [wait, batch] })).map((w) => w.id), ["proc_b"]);
});

test("'Denkt nach' and the stop only during a real turn; batch workers after it are background, a watcher is neither", () => {
  const wait = { id: "proc_w", label: "zsh watch.sh", startedAt: NOW, wait: true };
  const batch = { id: "proc_b", label: "./run_batch.sh 010", startedAt: NOW };
  // A real turn with a watcher running: unchanged.
  assert.equal(chatActivity(ses({ state: "running", workers: [wait] }), "running").turn, true);
  assert.equal(chatActivity(ses({ state: "running", workers: [wait] }), null).turn, true, "not loaded yet: the stored turn");
  // Answered, a watcher waits: no turn, no background.
  assert.deepEqual(chatActivity(ses({ state: "replied", workers: [wait] }), "idle"), { turn: false, background: [] });
  // Held by a batch after the turn: background, not a turn (also before the chat loaded).
  const held = ses({ state: "running", heldByWorkers: true, workers: [wait, batch] });
  assert.equal(chatActivity(held, "idle").turn, false);
  assert.equal(chatActivity(held, null).turn, false);
  assert.deepEqual(chatActivity(held, "idle").background.map((w) => w.id), ["proc_b"]);
});

test("Braucht dich: over every project, the waiting Unter-Session instead of its Haupt-Session", () => {
  const p = ses({ id: "p", state: "running", project: "a" });
  const kid = ses({ id: "k", state: "waiting", parent: "p", project: "x", area: "immo", activeAt: NOW - 1 });
  const own = ses({ id: "o", state: "waiting", project: "b", activeAt: NOW - 2 });
  const others = [
    ses({ id: "btw", state: "waiting", parent: "p", side: true }),
    ses({ id: "neu", state: "replied" }),
    ses({ id: "lauf", state: "running" }),
    ses({ id: "kf", state: "failed", parent: "p" }),
    ses({ id: "weg", state: "waiting", archived: true }),
  ];
  const all = [p, own, kid, ...others];
  assert.deepEqual(needRows(all, "jeff", NOW).map((r) => [r.s.id, r.top.id, wordOf(r.kind)]), [["k", "p", "Braucht dich"], ["o", "o", "Braucht dich"]], "the Unter-Session counts where its Haupt-Session sits");
  assert.deepEqual(needRows(all, "immo", NOW).map((r) => [r.s.id, r.top.id]), [["k", "k"]], "and in its own Bereich, where its Haupt-Session is not listed (Alex, 29 Dec)");
  assert.deepEqual(needRows([...all, ses({ id: "i", area: "immo", state: "failed", activeAt: NOW - 3 })], null, NOW).map((r) => r.s.id), ["k", "o", "i"], "Jeff's own page: every Bereich, a fresh failure too");
  assert.deepEqual(needRows([{ ...p, state: "waiting", activeAt: NOW - 5 }, kid], null, NOW).map((r) => r.s.id), ["k", "p"], "both wait: both stand there");
  assert.deepEqual(needRows([ses({ id: "c", state: "waiting", parent: "p", branch: true }), p], null, NOW).map((r) => r.top.id), ["c"], "a /branch copy is a session of its own");
});

test("a call and its Unter-Sessions in other places: under it where both are listed, a row of its own elsewhere, never twice, never gone", () => {
  const call = ses({ area: "jeff", project: "ui", call: true, state: "running" });
  const same = ses({ parent: call.id, area: "jeff", project: "ui", state: "running" });
  const proj = ses({ parent: call.id, area: "jeff", project: "t3", state: "running" });
  const far = ses({ parent: call.id, area: "immo", state: "running" });
  const side = ses({ parent: call.id, area: "jeff", side: true, state: "running" });
  const copy = ses({ parent: call.id, area: "jeff", branch: true, state: "running" });
  const all = [call, same, proj, far, side, copy];
  const under = (holds?: (s: Session) => boolean) => all.filter(nestedIn(all, holds)).map((s) => s.id);
  assert.deepEqual(under(), [same.id, proj.id, far.id, side.id], "Jeff's page: everything under the call");
  assert.deepEqual(under((p) => p.area === "immo"), [side.id], "the other Bereich: a row of its own");
  assert.deepEqual(under((p) => p.project === "t3"), [side.id]);
  const groups = homeGroups(all, AREAS, NOW);
  const shown = groups.flatMap((g) => g.rows.flatMap((r) => [r.s.id, ...r.kids.map((k) => k.id)]));
  assert.equal(shown.length, new Set(shown).size);
  assert.deepEqual(new Set(shown), new Set(all.map((s) => s.id)));
  assert.deepEqual(groups.map((g) => g.id), ["jeff"]);
});

test("Braucht dich in one Bereich: a child whose Haupt-Session is in another one waits for itself", () => {
  const call = ses({ area: "jeff", call: true });
  const kid = ses({ parent: call.id, area: "immo", state: "waiting" });
  const bad = ses({ parent: call.id, area: "immo", state: "failed", stateAt: NOW });
  assert.deepEqual(needRows([call, kid, bad], "immo", NOW).map((r) => [r.s.id, r.top.id]).sort(), [[kid.id, kid.id], [bad.id, bad.id]].sort());
  assert.deepEqual(needRows([call, kid, bad], "jeff", NOW).map((r) => [r.s.id, r.top.id]), [[kid.id, call.id]]);
  assert.deepEqual(needRows([call, kid, bad], null, NOW).map((r) => r.s.id), [kid.id]);
});
