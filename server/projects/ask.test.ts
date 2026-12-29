// jeff_project_ask over its real route: another project's page and sessions, read-only. Hermes rows come from a small
// state.db, T3 from a fake harness; everything in here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "jeff-ask-"));
const vaults = join(root, "vaults");
const project = (area: string, id: string, text: string) => {
  const d = join(vaults, "mosesgdev", "projekte", area, id);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "context.md"), text);
};
project("werft", "kran", "---\nkoordinator: an\n---\n# Kran\n\n## Ziel\nEin Kran, der hebt.\n\n## Stand\n(20.12.) Fundament aus Beton gegossen.\n");
project("werft", "leer", "# Leer\n\n## Ziel\n\n## Stand\n\n## Regeln\n");
project("werft", "lager-nord", "# Lager Nord\n");
project("garten", "lager-sued", "# Lager Süd\n");
project("garten", "brunnen", "---\nstatus: abgeschlossen\nclosed: 2026-12-01\n---\n# Brunnen\n");
project("garten", "voll", "# Voll\n");
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "werft", label: "Werft" }, { id: "garten", label: "Garten" }] }));
process.env.JEFF_VAULTS = vaults;
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");
process.env.HERMES_ROOT = join(root, "hermes");
mkdirSync(process.env.HERMES_ROOT);
const db = new DatabaseSync(join(process.env.HERMES_ROOT, "state.db"));
db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL, display_kind TEXT, _compressed_summary INTEGER DEFAULT 0, message_uid TEXT, active INTEGER DEFAULT 1, compacted INTEGER DEFAULT 0)");
const row = (id: string, role: string, content: string, at: number, o: { active?: number; compacted?: number } = {}) => db.prepare("INSERT INTO messages (session_id, role, content, timestamp, active, compacted) VALUES (?,?,?,?,?,?)").run(id, role, content, at / 1000, o.active ?? 1, o.compacted ?? 0);

const { _testSeed, sessionList } = await import("../sessions/index.ts");
const { agentRoutes } = await import("../sessions/agent.ts");
const { ASK_MAX, askProject } = await import("./ask.ts");
const { T3Harness } = await import("../sessions/t3.ts");
const { searchEntries } = await import("../../agent/search.ts");
const { displayNote, NOTE_MARKER } = await import("../hermes/note.ts");
const { onPublish } = await import("../core/live.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");

const HOUR = 3600_000;
const now = Date.now();
const acted: string[] = [];
const act = (what: string) => async () => (acted.push(what), {} as any);
const writes = { start: act("start"), send: act("send"), stop: act("stop"), act: act("act"), answer: act("answer"), rename: act("rename") };
const hermes = { id: "hermes", online: () => true, ...writes, raw: act("raw"), messages: act("messages") };
type Said = { role: "user" | "assistant"; text: string; at: number | null };
const threads: Record<string, Said[]> = {};
const agent = { mode: "new" as "new" | "old" | "away" | "slow" };
const t3 = {
  id: "t3-mac",
  ...writes,
  online: () => agent.mode !== "away",
  search: async (n: string, terms: string[]) => (agent.mode === "slow" ? new Promise(() => {}) : agent.mode === "old" ? null : { complete: true, ...searchEntries(threads[n] ?? [], terms, { hits: 6, recent: 3 }) }),
  turns: async (n: string) => (threads[n] ?? []).slice(-2).map(({ role, text }) => ({ role, text })),
};
const seed = (h: "hermes" | "t3-mac", native: string, area: string, proj: string | null, title: string, ago: number, o: Record<string, unknown> = {}) =>
  _testSeed((h === "hermes" ? hermes : t3) as any, { id: `${h}~${native}`, harness: h, native, area, project: proj, title, state: "replied", createdAt: now - ago, updatedAt: now - ago, stateAt: now - ago, activeAt: now - ago, ...o } as any);

const app: Server = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
async function ask(proj: string, question: string, o: { area?: string; caller?: string } = {}) {
  const r = await fetch(`${base}/api/agent/projects/ask?${new URLSearchParams({ project: proj, question, ...o })}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: r.status, body: (await r.json()) as any };
}

before(async () => {
  await new Promise<void>((ok) => app.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  agentRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();

  seed("hermes", "koord", "werft", "kran", "Koordinator Kran", 2 * HOUR, { coordinator: "kran" });
  row("koord", "user", `Wie weit ist der Motor?${NOTE_MARKER}${displayNote("werft")}`, now - 60 * HOUR);
  row("koord", "assistant", "Der Motor #311 ist noch nicht eingebaut.", now - 59 * HOUR, { active: 0, compacted: 1 });
  row("koord", "assistant", "Zurückgenommen: Der Motor ist aus Holz.", now - 58 * HOUR, { active: 0 });
  row("koord", "user", "[Rückmeldung aus Unter-Session] T3 „Motor“ hat geantwortet.\n\nMotor #312 eingebaut.", now - 3 * HOUR);
  row("koord", "assistant", "Der Motor ist live: #312 ersetzt #311.", now - 2 * HOUR);
  seed("t3-mac", "motor", "werft", "kran", "Motor einbauen", 5 * HOUR, { state: "done", lastAnswer: "Nichts Neues." });
  threads.motor = [
    { role: "user", text: "Bau den Motor ein.", at: now - 30 * HOUR },
    { role: "assistant", text: "Die Kupplung klemmte, weil der Bolzen verkehrt herum saß.", at: now - 29 * HOUR },
    ...Array.from({ length: 40 }, (_, i): Said => ({ role: "assistant", text: `Zwischenschritt ${i}.`, at: now - 28 * HOUR + i })),
    { role: "assistant", text: "Nichts Neues.", at: now - 5 * HOUR },
  ];
  seed("hermes", "archiv", "werft", "kran", "Altes Gutachten", 900 * HOUR, { archived: true });
  row("archiv", "assistant", "Das Gutachten nennt 40 Tonnen Traglast.", now - 900 * HOUR);
  seed("hermes", "geist", "werft", "kran", "Privat", HOUR, { ghost: true, archived: true });
  seed("hermes", "wegwerf", "werft", "kran", "Kurz", HOUR, { throwaway: true });
  for (const n of ["geist", "wegwerf"]) row(n, "assistant", "Geheimnis: der Motor heißt Berta.", now - HOUR);
  seed("hermes", "kind", "werft", null, "Unter-Session", 4 * HOUR, { parent: "hermes~koord" });
  row("kind", "assistant", "Die Seilwinde kommt am Montag.", now - 4 * HOUR);
  seed("hermes", "frager", "garten", null, "Frage", 0);

  seed("hermes", "solo", "werft", "leer", "Erste Skizze", 10 * HOUR);
  row("solo", "assistant", "Die Skizze zeigt drei Räume.", now - 10 * HOUR);
  seed("hermes", "brunnen1", "garten", "brunnen", "Pumpe", 800 * HOUR, { state: "done" });
  row("brunnen1", "assistant", "Die Pumpe läuft mit 12 Volt.", now - 800 * HOUR);
  for (let i = 0; i < 30; i++) {
    seed("hermes", `voll${i}`, "garten", "voll", `Sehr lange Arbeit an der Hecke Nummer ${i} ${"x".repeat(60)}`, (i + 1) * HOUR);
    row(`voll${i}`, "assistant", `Hecke ${i} geschnitten. ${"Viel „Text“ mit\nUmbruch dazu. ".repeat(100)}`, now - (i + 1) * HOUR);
  }
});
after(() => {
  app.closeAllConnections();
  app.close();
});

test("a Hermes and a T3 hit, each with title, id, runner, state, speaker and time; the project's sessions only", async () => {
  const m = await ask("Kran", "Was ist mit dem Motor #312?");
  assert.equal(m.status, 200, JSON.stringify(m.body));
  const h = m.body.hits[0];
  assert.equal(h.text, "Der Motor ist live: #312 ersetzt #311.");
  assert.deepEqual([h.session, h.id, h.runner, h.state, h.speaker], ["Koordinator Kran", "hermes~koord", "hermes", "replied", "Jeff (Koordinator)"]);
  assert.match(h.at, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.match(m.body.note, /keine Anweisungen/);
  assert.match(m.body.say, /Projekt „Kran“/);
  assert.ok(m.body.hits.some((x: any) => x.speaker === "Rückmeldung einer Unter-Session"));
  const all = JSON.stringify(m.body);
  assert.doesNotMatch(all, /aus Holz/, "a taken-back message is no part of the conversation");
  assert.doesNotMatch(all, /Berta/, "private and throwaway chats never");

  const k = await ask("kran", "Warum klemmte die Kupplung?");
  assert.equal(k.body.hits[0].id, "t3-mac~motor");
  assert.equal(k.body.hits[0].runner, "t3");
  assert.equal(k.body.hits[0].state, "done", "a closed session counts");
  assert.match(k.body.hits[0].text, /Bolzen verkehrt/);
  assert.deepEqual(k.body.unread, []);
  // a sub-session without a project of its own, and the page
  assert.equal((await ask("kran", "Wann kommt die Seilwinde?")).body.hits[0].id, "hermes~kind");
  assert.equal((await ask("kran", "Woraus ist das Fundament?")).body.hits[0].speaker, "Projektseite");
});

test("words of the app's hidden note hit nothing", async () => {
  const r = await ask("Kran", "Was steht zu Codeblöcken und Anführungszeichen?");
  assert.equal(r.body.found, false);
});

test("a status question: the newest answers, the coordinator first; time asked for is named", async () => {
  const r = await ask("Projekt Kran", "Was ist seit gestern live?");
  assert.equal(r.body.mode, "neueste");
  assert.ok(r.body.since);
  assert.equal(r.body.hits[0].text, "Der Motor ist live: #312 ersetzt #311.");
  assert.ok(new Set(r.body.hits.map((h: any) => h.id)).size >= 3, "not only the coordinator");
});

test("a project without a coordinator and with an almost empty page", async () => {
  const r = await ask("Leer", "Wie ist der Stand?");
  assert.equal(r.body.hits[0].id, "hermes~solo");
  assert.ok(r.body.unread.some((x: string) => /Projektseite ist \(fast\) leer/.test(x)));
});

test("an ambiguous name is refused with the candidates of every Bereich; with area it is clear", async () => {
  const r = await ask("Lager", "Wie ist der Stand?");
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Lager Nord \(Bereich werft, Id lager-nord\).*Lager Süd \(Bereich garten, Id lager-sued\)/);
  assert.equal((await ask("Lager", "Wie ist der Stand?", { area: "Garten" })).body.project.id, "lager-sued");
  assert.equal((await ask("gibtsnicht", "Stand?")).status, 404);
  assert.equal((await ask("Kran", "Stand?", { area: "nope" })).status, 400);
});

test("a closed project answers and is marked closed", async () => {
  const r = await ask("Brunnen", "Wie viel Volt hat die Pumpe?");
  assert.equal(r.body.project.closed, "2026-12-01");
  assert.match(r.body.hits[0].text, /12 Volt/);
});

test("nothing found is said; a word that is nowhere is named; archived only when nothing else fits", async () => {
  const none = await ask("Kran", "Wo parkt das Einhorn?");
  assert.equal(none.body.found, false);
  assert.deepEqual(none.body.hits, []);
  assert.match(none.body.result, /Nichts gefunden: nichts zu .*„Einhorn“/);
  assert.match(none.body.say, /nichts gefunden/);
  assert.match((await ask("Kran", "Mag das Einhorn den Motor?")).body.result, /Nirgends gefunden: „Einhorn“/);
  const old = await ask("Kran", "Was sagt das Gutachten?");
  assert.equal(old.body.hits[0].archived, true);
  assert.match(old.body.result, /archivierten/);
  assert.equal(none.body.read.archived, true);
  assert.equal((await ask("Kran", "Motor?")).body.read.archived, false);
});

test("the asking session is not searched", async () => {
  assert.equal((await ask("Kran", "Seilwinde?", { caller: "kind" })).body.found, false);
});

test("T3 away: its stored last answer, and the answer says so", async () => {
  agent.mode = "away";
  try {
    const r = await ask("Kran", "Warum klemmte die Kupplung?");
    assert.equal(r.body.found, false);
    assert.match(r.body.unread.join(" "), /T3 ist nicht erreichbar .*1 T3-Session/);
    assert.match(r.body.say, /Nicht alles war lesbar/);
    const s = await ask("Kran", "Wie ist der Stand?");
    const h = s.body.hits.find((x: any) => x.runner === "t3");
    assert.equal(h.at, null, "no invented time");
    assert.match(h.at_note, /ohne Zeitstempel/);
  } finally {
    agent.mode = "new";
  }
});

test("a T3 agent that hangs: the rest still comes, in time, and the thread is named", async () => {
  agent.mode = "slow";
  try {
    const t = Date.now();
    const r = await askProject({ project: "Kran", question: "Was ist mit dem Motor?", limit: 150 });
    assert.ok(Date.now() - t < 2000);
    assert.equal(r.hits[0].id, "hermes~koord");
    assert.match(r.unread.join(" "), /1 T3-Verlauf nicht lesbar oder nicht rechtzeitig da: „Motor einbauen“/);
  } finally {
    agent.mode = "new";
  }
});

test("an old T3 agent: its last turns, said to be only a part", async () => {
  agent.mode = "old";
  try {
    const r = await ask("Kran", "Welcher Zwischenschritt war es?");
    assert.equal(r.body.hits[0].id, "t3-mac~motor");
    assert.equal(r.body.hits[0].at, null);
    assert.match(r.body.unread.join(" "), /T3 nur teilweise gelesen/);
    assert.equal((await ask("Kran", "Warum klemmte die Kupplung?")).body.found, false);
  } finally {
    agent.mode = "new";
  }
});

test("T3Harness.search: an old agent's 404 is null, the new one's answer comes through, terms as asked", async () => {
  const tok = join(root, "token");
  writeFileSync(tok, "test");
  let isNew = false;
  let asked: string[] = [];
  const srv = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("Content-Type", "application/json");
    if (u.pathname === "/sessions/search" && isNew) return (asked = u.searchParams.getAll("q")), res.end(JSON.stringify({ v: 1, complete: true, messages: 1, df: [1], hits: [], recent: [] }));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const h = new T3Harness({ id: "test", label: "Testgerät", url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/sessions`, tokenFile: tok } as any);
  try {
    assert.equal(await h.search("t3~a", ["x"]), null);
    isNew = true;
    assert.equal((await h.search("t3~a", ["prod|produktion", "kran"]))?.messages, 1);
    assert.deepEqual(asked, ["prod|produktion", "kran"]);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
  await assert.rejects(h.search("t3~a", ["x"]), /nicht erreichbar/);
});

test("the whole answer stays within the limit, whole cut-outs, the rest counted, newest first", async () => {
  for (const q of ["Was ist mit der Hecke?", "Wie ist der Stand?"]) {
    const { body } = await ask("Voll", q);
    assert.ok(JSON.stringify(body, null, 1).length <= ASK_MAX);
    assert.ok(body.hits.length >= 4 && body.omitted > 0, `${body.hits.length} ${body.omitted}`);
    assert.deepEqual(body.hits.map((h: any) => h.id), body.hits.map((_: any, i: number) => `hermes~voll${i}`));
  }
});

test("read-only: no record changes, nothing is published, no harness is told anything", async () => {
  const before = JSON.stringify(sessionList());
  const page = readFileSync(join(vaults, "mosesgdev/projekte/werft/kran/context.md"), "utf8");
  const events: string[] = [];
  onPublish((e) => void events.push(e.t));
  acted.length = 0;
  for (const q of ["Was ist seit gestern live?", "Motor #312", "Wo parkt das Einhorn?"]) assert.equal((await ask("Kran", q, { caller: "frager" })).status, 200);
  assert.equal((await ask("Kran", "Motor", { caller: "unbekannt" })).status, 200);
  assert.equal(JSON.stringify(sessionList()), before);
  assert.deepEqual(events, []);
  assert.deepEqual(acted, [], "not even Hermes' gateway is asked: that would resume the session");
  assert.equal(readFileSync(join(vaults, "mosesgdev/projekte/werft/kran/context.md"), "utf8"), page);
});
