// The wide Bereich page: every session exactly once, and the head line adds up to the rows below it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bereichModel, headLine, PROJECT_ROWS, stateLine } from "./bereichModel.ts";
import type { Session } from "./sessions.ts";
import type { Project } from "./projects.ts";

const NOW = 1_800_000_000_000;
let n = 0;
const ses = (p: Partial<Session>): Session => ({ id: `s${++n}`, harness: "hermes", native: `n${n}`, area: "a", title: `S${n}`, state: "replied", createdAt: NOW - 10_000 + n, updatedAt: NOW - 5_000, stateAt: NOW - 5_000, ...p });
const proj = (id: string, p: Partial<Project> = {}): Project => ({ id, area: "a", name: id.toUpperCase(), path: `x/${id}`, aliases: [], people: [], updated: NOW - 1000, closed: null, goal: null, ...p });

/** Every session id the page shows in its middle (rows and child rows) or in its right column. */
function shown(m: ReturnType<typeof bereichModel>) {
  const rows = [...m.need, ...m.open.flatMap((g) => g.rows), ...m.loose];
  return [...rows.flatMap((r) => [r.s.id, ...r.kids.map((k) => k.id)]), ...m.fertig.map((s) => s.id)];
}

test("each session exactly once: waiting under Braucht dich only, running and new under their project, finished on the right", () => {
  const P = [proj("bugs"), proj("buzz"), proj("ui"), proj("idle"), proj("old", { closed: NOW - 86_400_000 })];
  const wait = ses({ project: "bugs", state: "waiting", preview: "Frage?" , ask: { question: "Alte auch?", options: [] } });
  const run = ses({ project: "bugs", state: "running" });
  const run2 = ses({ project: "buzz", state: "running" });
  const fresh = ses({ project: "ui", state: "replied" });
  const seen = ses({ project: "ui", state: "replied", seenAt: NOW - 1000 });
  const closed = ses({ project: "bugs", state: "done", closedAt: NOW - 2000 });
  const loose = ses({ state: "running" });
  const parent = ses({ project: "buzz", state: "replied", seenAt: NOW });
  const kid = ses({ parent: parent.id, state: "running", harness: "t3-mac" });
  const doneKid = ses({ parent: run.id, state: "done", closedAt: NOW - 100 });
  const other = ses({ area: "b", state: "running" });
  const archived = ses({ state: "running", archived: true });
  const m = bereichModel([wait, run, run2, fresh, seen, closed, loose, parent, kid, doneKid, other, archived], "a", P, NOW);
  const ids = shown(m);
  assert.equal(ids.length, new Set(ids).size, "no session twice");
  // all of this Bereich's sessions are there, the other Bereich's and the archived one are not
  for (const s of [wait, run, run2, fresh, seen, closed, loose, parent, kid]) assert.ok(ids.includes(s.id), s.id);
  assert.ok(!ids.includes(other.id) && !ids.includes(archived.id));
  // a finished child is only counted on its parent's row
  assert.ok(!ids.includes(doneKid.id));
  assert.equal(m.open.find((g) => g.p.id === "bugs")!.rows[0].more, 1);
  assert.deepEqual(m.need.map((r) => r.s.id), [wait.id]);
  // Bugs: the waiting one only counts ("1 wartet"), its running one is a row
  const bugs = m.open.find((g) => g.p.id === "bugs")!;
  assert.deepEqual(bugs.rows.map((r) => r.s.id), [run.id]);
  assert.equal(stateLine(bugs), "1 wartet · 1 läuft");
  // Buzz: a seen parent with a running child runs (orchestrator rule), the child under it
  const buzz = m.open.find((g) => g.p.id === "buzz")!;
  assert.equal(stateLine(buzz), "3 laufen");
  assert.deepEqual(buzz.rows.find((r) => r.s.id === parent.id)!.kids.map((k) => k.id), [kid.id]);
  // UI: the new answer is a row, the opened one is finished
  const ui = m.open.find((g) => g.p.id === "ui")!;
  assert.deepEqual(ui.rows.map((r) => r.s.id), [fresh.id]);
  assert.ok(m.fertig.some((s) => s.id === seen.id) && m.fertig.some((s) => s.id === closed.id));
  // without open work: folded; closed: Abgeschlossen
  assert.deepEqual(m.quiet.map((p) => p.id), ["idle"]);
  assert.deepEqual(m.closed.map((p) => p.id), ["old"]);
  assert.deepEqual(m.loose.map((r) => r.s.id), [loose.id]);
  // waiting first, then running, then new answers
  assert.deepEqual(m.open.map((g) => g.p.id), ["bugs", "buzz", "ui"]);
});

test("the head line is the sum of the rows below it", () => {
  const P = [proj("p"), proj("q")];
  const parent = ses({ project: "p", state: "running" });
  const list = [
    ses({ project: "p", state: "waiting" }),
    ses({ state: "failed", stateAt: NOW - 1000 }), // blockiert counts as braucht dich
    parent,
    ses({ parent: parent.id, state: "running" }),
    ses({ parent: parent.id, state: "waiting" }), // a waiting child makes its parent wait
    ses({ project: "q", state: "running" }),
    ses({ project: "q", state: "replied" }),
    ses({ state: "replied" }),
    ses({ state: "idle" }),
  ];
  const m = bereichModel(list, "a", P, NOW);
  // what the page shows as words: need cards, run and neu glyphs in rows and child rows
  let need = m.need.length, run = 0, neu = 0;
  for (const r of [...m.open.flatMap((g) => g.rows), ...m.loose]) {
    if (r.kind.k === "run") run++;
    if (r.kind.k === "neu") neu++;
    for (const k of r.kids) if (k.state === "running") run++;
  }
  assert.deepEqual(m.counts, { need, run, neu });
  assert.equal(headLine(m.counts), `${need} brauchen dich · ${run} ${run === 1 ? "läuft" : "laufen"} · ${neu} neu`);
  // the projects' own counts add up too
  const sum = [...m.open, m.loseCount].reduce((t, g) => ({ need: t.need + g.need, run: t.run + g.run, neu: t.neu + g.neu }), { need: 0, run: 0, neu: 0 });
  assert.deepEqual(sum, m.counts);
  assert.equal(headLine({ need: 0, run: 0, neu: 0 }), "Alles ruhig");
});

test("no projects yet: everything open stands loose; projects still loading keep their sessions under the id", () => {
  const s = ses({ project: "p", state: "running" });
  const m0 = bereichModel([s], "a", [], NOW);
  assert.deepEqual(m0.loose.map((r) => r.s.id), [s.id]);
  assert.equal(m0.open.length + m0.quiet.length + m0.closed.length, 0);
  const m1 = bereichModel([s], "a", null, NOW);
  assert.deepEqual(m1.open.map((g) => g.p.id), ["p"]);
});

test("a coordinator (on) is the project's conversation, not a row; its sessions stand in the project; off: as before", () => {
  const on = [proj("app", { coordinator: true })];
  const c = ses({ project: "app", coordinator: "app", state: "running" });
  const kid = ses({ project: "app", parent: c.id, state: "running", harness: "t3-mac" });
  const m = bereichModel([c, kid], "a", on, NOW);
  const g = m.open.find((x) => x.p.id === "app")!;
  assert.deepEqual(g.rows.map((r) => r.s.id), [kid.id]);
  assert.equal(g.coord?.id, c.id);
  assert.equal(g.run, 1, "the coordinator waiting on its sessions is not 'läuft'");
  assert.ok(!shown(m).includes(c.id));
  // Switched off: the same sessions as without the feature (the conversation is a normal session, its child under it).
  const off = bereichModel([c, kid], "a", [proj("app")], NOW);
  const og = off.open.find((x) => x.p.id === "app")!;
  assert.deepEqual(og.rows.map((r) => [r.s.id, r.kids.map((k) => k.id)]), [[c.id, [kid.id]]]);
});

test("projects without open work are all there, the last active first, with when something last happened", () => {
  const P = [proj("a1", { updated: NOW - 9 * 86_400_000 }), proj("b2", { updated: NOW - 2 * 86_400_000 }), proj("c3", { updated: NOW - 5 * 86_400_000 }), proj("zu", { closed: NOW - 1000 })];
  // a finished session in a1 yesterday makes it the last active one, newer than b2's folder
  const done = ses({ project: "a1", state: "done", closedAt: NOW - 86_400_000, stateAt: NOW - 86_400_000, updatedAt: NOW - 86_400_000, createdAt: NOW - 86_400_000 - 1 });
  const m = bereichModel([done], "a", P, NOW);
  assert.deepEqual(m.quiet.map((p) => p.id), ["a1", "b2", "c3"]);
  assert.ok(m.quietLast.a1 >= NOW - 86_400_000 && m.quietLast.a1 < NOW - 86_000_000);
  assert.equal(m.quietLast.b2, NOW - 2 * 86_400_000);
  assert.ok(!("zu" in m.quietLast), "closed ones stay under Abgeschlossen");
});

test("a project's rows: running first (the page shows PROJECT_ROWS of them), the counts still count all", () => {
  const P = [proj("viel")];
  const list = [ses({ project: "viel", state: "replied", stateAt: NOW - 100 }), ...Array.from({ length: 4 }, (_, i) => ses({ project: "viel", state: "running", stateAt: NOW - 1000 * (i + 1) })), ses({ project: "viel", state: "waiting" })];
  const m = bereichModel(list, "a", P, NOW);
  const g = m.open[0];
  assert.equal(PROJECT_ROWS, 3);
  assert.deepEqual(g.rows.slice(0, PROJECT_ROWS).map((r) => r.kind.k), ["run", "run", "run"]);
  assert.equal(g.rows.length - PROJECT_ROWS, 2, "+2 weitere");
  assert.equal(stateLine(g), "1 wartet · 4 laufen · 1 neu");
  assert.deepEqual(m.counts, { need: 1, run: 4, neu: 1 });
  assert.equal(m.need.length, 1, "what waits stays whole under Braucht dich");
});

test("a call's Unter-Sessions: under it on the Bereich page, rows of their own in their project's view and in another Bereich", () => {
  const P = [proj("ui"), proj("t3")];
  const call = ses({ project: "ui", call: true, state: "running" });
  const near = ses({ parent: call.id, project: "t3", state: "running" });
  const doneKid = ses({ parent: call.id, project: "t3", state: "replied", seenAt: NOW });
  const far = ses({ parent: call.id, area: "b", state: "running" });
  const all = [call, near, doneKid, far];
  const page = bereichModel(all, "a", P, NOW);
  assert.deepEqual(page.open.map((g) => g.p.id), ["ui"]);
  assert.deepEqual(new Set(page.open[0].rows[0].kids.map((k) => k.id)), new Set([near.id, far.id]));
  assert.equal(page.open[0].rows[0].more, 1);
  assert.equal(shown(page).length, new Set(shown(page)).size);
  // Its own project's view: a list of its own, so nothing is missing there.
  const t3 = bereichModel(all, "a", P, NOW, "t3");
  assert.deepEqual(t3.open.find((g) => g.p.id === "t3")!.rows.map((r) => r.s.id), [near.id]);
  assert.ok(t3.fertig.some((s) => s.id === doneKid.id));
  // The call's project still has them all under the call.
  assert.deepEqual(new Set(bereichModel(all, "a", P, NOW, "ui").open.find((g) => g.p.id === "ui")!.rows.flatMap((r) => [r.s.id, ...r.kids.map((k) => k.id)])), new Set([call.id, near.id, far.id]));
  assert.deepEqual(bereichModel(all, "b", [], NOW).loose.map((r) => r.s.id), [far.id]);
});
