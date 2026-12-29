// The Wegwerf-Chat (Alex, 29 Dec; SessionRecord.ghost): an ordinary Hermes session that is in no list and no count from its
// start and never sorted. At most one is open; ending puts it away without stopping or deleting anything; "Behalten"
// makes it an ordinary session, sorted as usual. Fixture config and a fake model only.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-ghost-"));
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "kunde", label: "Kunde" }, { id: "privat", label: "Privat" }] }));
process.env.JEFF_VAULTS = join(root, "vaults");
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { _testAsk } = await import("../projects/auto.ts");
const S = await import("./index.ts");
const { agentRoutes } = await import("./agent.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");
const { sessionEvent } = await import("../notify/rules.ts");
const { ownKind, homeGroups } = await import("../../web/src/lib/homeStatus.ts");

S._testNamer(async () => null);
let asked = 0;
let says = "klar kunde";
_testAsk(async () => (asked++, says));
const stops: string[] = [];
let n = 0;
const hermes = {
  id: "hermes",
  online: () => true,
  start: async () => ({ native: `g${++n}` }),
  send: async () => {},
  stop: async (x: string) => void stops.push(x),
  messages: async () => [{ role: "user", text: "/usage" }, { role: "user", text: "Angebot für den Kunden" }],
  branch: async () => ({ native: `b${++n}`, copied: true }),
};
S._testSeed(hermes as any, { id: "hermes~alt", harness: "hermes", native: "alt", area: null, title: "Alt", state: "replied", stateAt: 1, seenAt: 2, createdAt: 1, updatedAt: 1 } as any);
const rec = (id: string) => S.sessionList().find((s) => s.id === id)!;
const start = (more: Record<string, unknown> = {}) => S.startSession({ area: null, title: "Knödel", titleSource: "user", prompt: "Rezept für Knödel", autoProject: true, ghost: true, ...more } as any);
const answer = (id: string, text = "Mit Topfen.") => S._testReport("hermes", id.slice(7), { state: "replied", preview: text, lastAnswer: text });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const open = () => S.sessionList().filter(S.openGhost).map((s) => s.id);
/** No list, no count: the main view, and nothing that needs Alex. */
const nowhere = (id: string) => {
  const all = S.sessionList() as any[];
  assert.ok(!JSON.stringify(homeGroups(all, [])).includes(id), "not on the main view");
  assert.equal(ownKind(rec(id) as any).k, "off");
  assert.equal(rec(id).archived, true);
};

test("it starts marked, is never sorted and stands nowhere, running, answered or failed", async () => {
  const s = await start();
  await tick();
  assert.deepEqual([rec(s.id).ghost, rec(s.id).area, !!rec(s.id).areaPending, asked], [true, null, false, 0]);
  nowhere(s.id);
  answer(s.id);
  nowhere(s.id);
  assert.equal(sessionEvent(rec(s.id)), null, "an answer is no notice");
  S._testReport("hermes", s.native, { state: "failed", preview: "weg" });
  nowhere(s.id);
  assert.equal(sessionEvent(rec(s.id)), null);
});

test("no T3, no Bereich, no project", async () => {
  for (const x of [{ harness: "t3" }, { harness: "t3", scratch: true }, { area: "kunde" }, { project: "x" }, { parent: "hermes~alt" }]) await assert.rejects(start(x), /kein T3/);
});

test("it notifies only while it really waits for Alex, and stays out of the counts then", async () => {
  const s = await start();
  S._testReport("hermes", s.native, { state: "waiting", preview: "Freigabe: Mail lesen" });
  const e = sessionEvent(rec(s.id));
  assert.deepEqual([e?.kind, e?.need, e?.target.session], ["need", "freigabe", s.id]);
  nowhere(s.id);
  // Ended with the question open: that notice is over. One that comes afterwards still reaches him.
  S.endGhost(s.id);
  assert.equal(sessionEvent(rec(s.id)), null);
  await tick(5);
  S._testReport("hermes", s.native, { state: "running" });
  S._testReport("hermes", s.native, { state: "waiting", preview: "Freigabe: noch eine" });
  assert.equal(sessionEvent(rec(s.id))?.need, "freigabe");
  nowhere(s.id);
});

test("ending while he works stops nothing; the answer arrives and brings it into no list", async () => {
  const s = await start();
  S.endGhost(s.id);
  assert.deepEqual([rec(s.id).state, stops.length, rec(s.id).autoHidden, open()], ["running", 0, true, []]);
  answer(s.id, "Fertig gekocht.");
  assert.equal(rec(s.id).preview, "Fertig gekocht.");
  assert.equal(rec(s.id).autoHidden, true);
  S._testReport("hermes", s.native, { state: "running" });
  nowhere(s.id);
  // "Erledigt" is the same: put away, not stopped.
  const b = await start();
  await S.closeSession(b.id);
  assert.deepEqual([rec(b.id).state, !!rec(b.id).ghostEnded, stops.length], ["running", true, 0]);
});

test("a second one replaces the first; writing to one that was put away opens it again", async () => {
  const a = await start();
  const b = await start();
  assert.deepEqual(open(), [b.id]);
  assert.equal(rec(a.id).autoHidden, true);
  await S.sendAsAlex(a.id, "Und mit Speck?");
  assert.deepEqual(open(), [a.id]);
  nowhere(a.id);
  nowhere(b.id);
});

test("Behalten: an ordinary session, sorted by its first real message, and it never goes away by itself", async () => {
  const s = await start();
  answer(s.id);
  const btw = await S.branchSession(s.id, { side: true, prompt: "Und dazu?" });
  assert.ok(rec(btw.id).archived, "its side question stands in no list either");
  assert.deepEqual(open(), [s.id], "a side question is not the open chat");
  asked = 0;
  S.keepGhost(s.id);
  assert.deepEqual([rec(s.id).ghost, rec(s.id).archived, rec(s.id).areaPending], [undefined, false, true]);
  for (let i = 0; rec(s.id).areaPending && i < 100; i++) await tick(10);
  assert.deepEqual([rec(s.id).area, rec(s.id).areaAuto, asked, !!rec(btw.id).archived], ["kunde", true, 2, false]);
  // The model finds it throwaway: he said "Behalten", so it stays. Older apps bring it back through the archive.
  says = "wegwerf";
  const t = await start();
  S.endGhost(t.id);
  S.archiveSession(t.id, false);
  for (let i = 0; rec(t.id).areaPending && i < 100; i++) await tick(10);
  assert.deepEqual([rec(t.id).ghost, rec(t.id).archived, !!rec(t.id).throwaway], [undefined, false, false]);
  // A Bereich picked by hand keeps it too.
  const m = await start();
  S.moveSession(m.id, "privat");
  assert.deepEqual([rec(m.id).ghost, rec(m.id).archived, rec(m.id).area], [undefined, false, "privat"]);
});

test("not ended: the day rule puts it away, but not while it runs, waits or has an unread answer", async () => {
  const s = await start();
  const later = Date.now() + 2 * S.THROWAWAY_MS;
  S.hideThrowaways(later);
  assert.deepEqual(open(), [s.id], "running");
  answer(s.id);
  S.hideThrowaways(later);
  assert.deepEqual(open(), [s.id], "not opened yet");
  await tick(5);
  S.markSeen(s.id);
  S.hideThrowaways(Date.now());
  assert.deepEqual(open(), [s.id], "too young");
  S.hideThrowaways(later);
  assert.deepEqual(open(), []);
  assert.equal(rec(s.id).autoHidden, true);
});

test("only a search finds it; it survives a reload of the registry", async (t) => {
  const s = await start({ title: "Marillenknödel" });
  const app = createServer(async (req, res) => { if (!(await dispatch(req, res))) res.writeHead(404).end(); });
  t.after(() => void (app.close(), app.closeAllConnections()));
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  agentRoutes();
  const token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const list = async (q: string) => ((await (await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/api/agent/sessions?caller=alt&${q}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as any).sessions.map((x: any) => x.id);
  S.endGhost(s.id);
  assert.deepEqual(await list("q=marillen"), [s.id]);
  for (const q of ["all=1", "archived=1", "state=running"]) assert.ok(!(await list(q)).includes(s.id), q);
  S._testFlush();
  const kept = JSON.parse(readFileSync(dataPath("sessions.json"), "utf8")).sessions[s.id];
  assert.deepEqual([kept.ghost, kept.archived, kept.autoHidden], [true, true, true]);
});
