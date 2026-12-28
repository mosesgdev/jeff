// "Jeff fragen" chats: they outlive a reload and a restart, a question about another message is its own chat, search
// and jeff_sessions find them, automatic drafts stay out, and no list or push knows them before Alex opens one.
// Hermes is played here (gatewayClient's own methods are replaced); every name and text is invented.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-asks-"));
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X_NONE" }, areas: [{ id: "acme", label: "Acme" }] }));
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");
process.env.JEFF_AGENT_LOGS = join(root, "logs");
process.env.JEFF_USERS_CONFIRM_MS = "5";

const { gatewayClient } = await import("../hermes/client.ts");
const { displayNote } = await import("../hermes/note.ts");
const { askJeff } = await import("../hermes/ask.ts");
const { askRoutes } = await import("./index.ts");
const { _testSeed, sessionList } = await import("../sessions/index.ts");
const { agentRoutes } = await import("../sessions/agent.ts");
const { activityRoutes } = await import("../activity/index.ts");
const { onPublish } = await import("../core/live.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");

// ---- Hermes, played
const stored = new Map<string, any[]>();
const listeners = new Set<(e: any) => void>();
let n = 0;
let say = "Kurz: nichts zu tun.";
let hold: Promise<void> | null = null;
const gw = gatewayClient() as any;
gw.rpc = async (method: string, p: any) => {
  if (method === "session.create") return stored.set(`c${++n}`, []), { stored_session_id: `c${n}`, session_id: `c${n}` };
  if (method === "session.resume") {
    if (!stored.has(p.session_id)) throw new Error("session not found");
    return { session_id: p.session_id, messages: stored.get(p.session_id), running: false };
  }
  throw new Error("unexpected " + method);
};
gw.submit = async (rt: string, text: string) => {
  if (!stored.has(rt)) throw new Error("session not found");
  stored.get(rt)!.push({ role: "user", content: `${text}\n\n[Jeff · App]\n${displayNote()}`, timestamp: Date.now() / 1000 });
  const a = say;
  void (async () => {
    await (hold ?? new Promise((r) => setTimeout(r, 2)));
    stored.get(rt)!.push({ role: "assistant", content: a, timestamp: Date.now() / 1000 });
    for (const f of listeners) f({ type: "message.complete", session_id: rt, payload: { text: a } });
  })();
};
gw.onEvent = (f: any) => (listeners.add(f), () => listeners.delete(f));

const lastTurn = async (id: string) => {
  const l = stored.get(id);
  if (!l) throw new Error("not_found");
  const m = l.at(-1);
  return m && { role: m.role, text: m.content, users: l.filter((x) => x.role === "user").length };
};
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, lastTurn };
const events: any[] = [];
const app: Server = createServer(async (req, res) => void ((await dispatch(req, res)) || res.writeHead(404).end("{}")));
let base = "";
let token = "";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const PLACE = "demo|dm-1|";
const ask = (text: string, o: Record<string, unknown> = {}) => call("POST", "/api/ask", { text, title: "Buzz · Rhea", where: "Rhea", place: PLACE, context: "Buzz, Rhea.\nVerlauf: Zitronenkuchen", ...o });
const chats = async (place = PLACE) => (await call("GET", `/api/ask/chats?place=${encodeURIComponent(place)}`)).body.chats as any[];
const history = async (chat: string) => (await call("GET", `/api/ask/chats/${chat}`)).body;
const agent = async (q: string) => (await call("GET", `/api/agent/sessions?caller=orch&q=${encodeURIComponent(q)}`)).body.sessions as any[];

before(async () => {
  mkdirSync(join(root, "logs"));
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  askRoutes();
  agentRoutes();
  activityRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const now = Date.now();
  _testSeed(hermes as any, { id: "hermes~orch", harness: "hermes", native: "orch", area: null, title: "Orchestrator", state: "running", createdAt: now, updatedAt: now } as any);
  onPublish((e) => void events.push(e));
});
after(() => app.close());

let first = "";
test("after a reload the place has its chat again, without anything the app put behind the question", async () => {
  say = 'Der Export ist fertig.\n::view{name="buzz" channel="x"}';
  const r = await ask("Ist der Export fertig?");
  assert.equal(r.body.text, "Der Export ist fertig.");
  first = r.body.chat;
  const list = await chats();
  assert.deepEqual(list.map((c) => [c.chat, c.title, c.focus]), [[first, "Rhea: Ist der Export fertig?", null]]);
  const h = await history(first);
  assert.deepEqual(h, { turns: [{ q: "Ist der Export fertig?", a: "Der Export ist fertig." }], busy: false });
  assert.doesNotMatch(JSON.stringify([list, h]), /\[Jeff ·|::view|Zitronenkuchen/);
});

test("a follow-up runs in the same Hermes session", async () => {
  say = "Seit gestern.";
  assert.equal((await ask("Seit wann?", { chat: first, context: "" })).body.chat, first);
  assert.deepEqual((await history(first)).turns.map((t: any) => t.q), ["Ist der Export fertig?", "Seit wann?"]);
  assert.equal((await chats()).length, 1);
});

test("a server restart keeps the chats and their places; the conversation itself is not stored a second time", async () => {
  const again = (await import("./store.ts?restart" as string)) as typeof import("./store.ts");
  assert.deepEqual(again.asksAt(PLACE).map((c) => c.chat), [first]);
  assert.doesNotMatch(readFileSync(dataPath("asks.json"), "utf8"), /Seit gestern|Zitronenkuchen/);
});

test("a question about another message is its own chat, the old one stays", async () => {
  const r = await ask("Was meint sie?", { focus: { id: "m1", root: null, from: "Rhea", text: "Kommst du?" } });
  assert.notEqual(r.body.chat, first);
  assert.deepEqual((await chats()).map((c) => [c.chat, c.focus?.id ?? null]), [[r.body.chat, "m1"], [first, null]]);
  assert.equal((await history(first)).turns.length, 2);
  assert.deepEqual(await chats("demo|dm-1|root9"), [], "a thread is another place");
});

test("reloaded while Jeff still answers: the question stands there and is busy, a second one is refused", async () => {
  let go = () => {};
  hold = new Promise((r) => (go = r));
  const p = ask("Dauert das?", { place: "demo|dm-2|" });
  for (let i = 0; i < 100 && !(await chats("demo|dm-2|"))?.length; i++) await new Promise((r) => setTimeout(r, 5));
  const { chat } = (await chats("demo|dm-2|"))[0];
  assert.deepEqual(await history(chat), { turns: [{ q: "Dauert das?" }], busy: true });
  assert.equal((await ask("Und?", { chat })).status, 409);
  go();
  hold = null;
  await p;
  assert.equal((await history(chat)).busy, false);
});

test("jeff_sessions(query) finds it by person and by what Alex asked, also in a follow-up; its state has the answer", async () => {
  for (const q of ["rhea", "Export fertig", "seit wann"]) assert.ok((await agent(q)).some((s) => s.id === `hermes~${first}` && s.title === "Rhea: Ist der Export fertig?"), q);
  assert.deepEqual(await agent("Zitronenkuchen"), [], "the Buzz text behind the question is no hit");
  const st = await call("GET", `/api/agent/sessions/hermes~${first}?caller=orch`);
  assert.equal(st.body.answer, "Seit gestern.");
  const s = await call("POST", `/api/agent/sessions/hermes~${first}/send`, { caller: "orch", text: "x" });
  assert.equal(s.status, 409);
  assert.match(s.body.error, /noch keine Session/);
});

test("no list, no push: neither a session nor any session event before Alex opens it", async () => {
  assert.deepEqual(sessionList().map((s) => s.id), ["hermes~orch"]);
  assert.deepEqual(events.filter((e) => String(e.t).startsWith("session.")), []);
  assert.deepEqual((await call("GET", "/api/agent/sessions?caller=orch&all=1")).body.sessions, []);
});

test("automatic drafts stay out of the places, jeff_sessions, the app's search and 'Zuletzt getan'", async () => {
  const d = await askJeff({ text: "Schreib die Antwort", title: "Entwurf · Buzz · Rhea", context: "x", marker: "\n\n[Der Verlauf]\n" });
  assert.ok(!(await agent("rhea")).some((s) => s.id.includes(d.chat)));
  assert.ok(!(await call("GET", "/api/ask/chats")).body.chats.some((c: any) => c.id.includes(d.chat)));
  const db = new DatabaseSync(join(root, "logs", "mini1.db"));
  db.exec("CREATE TABLE sessions (key TEXT PRIMARY KEY, machine TEXT, harness TEXT, sid TEXT, source TEXT, parent TEXT, cwd TEXT, bereich TEXT, title TEXT, first TEXT, started REAL, ended REAL, msgs INTEGER, tools INTEGER); CREATE TABLE msgs (id INTEGER PRIMARY KEY, key TEXT, role TEXT, ts REAL, text TEXT); CREATE VIRTUAL TABLE msgs_fts USING fts5(text, content='msgs', content_rowid='id'); CREATE TRIGGER ai AFTER INSERT ON msgs BEGIN INSERT INTO msgs_fts(rowid, text) VALUES (new.id, new.text); END;");
  const at = Date.now();
  const put = (id: string, title: string, text: string) => (db.prepare("INSERT INTO sessions VALUES (?,'mini1','hermes','','local','','','',?,?,?,?,2,0)").run(`default/${id}`, title, text, at, at), db.prepare("INSERT INTO msgs(key,role,ts,text) VALUES (?,'user',?,?)").run(`default/${id}`, at, text));
  put(d.chat, "Jeff · Entwurf · Buzz · Rhea · 2026-12-28T11:42 · ab12", "Export Export Export");
  put("mail", "Jeff · Mail · Export · 2026-12-28T11:42 · ab12", "Export der Mail");
  put(first, "Jeff · Buzz · Rhea · 2026-12-28T11:42 · e662", "Ist der Export fertig?\n\n[Jeff · Ding im Eingang]\nBuzz, Rhea. Zitronenkuchen");
  put("normal", "Export bauen", "Bau den Export");
  db.close();
  const hits = async (q: string) => (await call("GET", `/api/search?q=${encodeURIComponent(q)}`)).body.hits.map((h: any) => [h.title, h.ask ?? null]);
  assert.deepEqual(await hits("export"), [["Rhea: Ist der Export fertig?", first], ["Export bauen", null]]);
  assert.ok((await hits("rhea")).some((h: any) => h[1] === first), "found by the person");
  assert.deepEqual(await hits("Zitronenkuchen"), []);
  assert.deepEqual((await call("GET", "/api/activity")).body.sessions.map((s: any) => s.title), ["Export bauen"]);
});

test("a chat from the Eingang (web or iPhone) is found again too, with no place", async () => {
  await call("POST", "/api/ask", { text: "Kürzer bitte", title: "Angebot Nordstern", context: "Eingang-Ding" });
  assert.equal((await agent("nordstern"))[0].title, "Angebot Nordstern: Kürzer bitte");
});

test("opened as a session: in the list once, read and seen, under its readable title; the panel goes on in it, quietly", async () => {
  const r = await call("POST", `/api/ask/chats/${first}/open`, {});
  assert.deepEqual([r.body.id, r.body.title, r.body.titleSource, r.body.state, r.body.answer], [`hermes~${first}`, "Rhea: Ist der Export fertig?", "user", "replied", "Seit gestern."]);
  assert.ok(r.body.seenAt >= r.body.stateAt && r.body.readStateAt === r.body.stateAt, "nothing new for the Eingang or a push");
  await call("POST", `/api/ask/chats/${first}/open`, {});
  assert.equal(sessionList().filter((s) => s.id === `hermes~${first}`).length, 1);
  assert.equal((await agent("seit wann")).length, 1, "found once, as the session it is now");
  say = "Ja, alles.";
  await ask("Wirklich alles?", { chat: first, context: "" });
  for (let i = 0; i < 50 && sessionList().find((s) => s.id === `hermes~${first}`)!.state === "running"; i++) await new Promise((r) => setTimeout(r, 5));
  const s = sessionList().find((x) => x.id === `hermes~${first}`)!;
  assert.deepEqual([s.state, s.answer, s.readStateAt === s.stateAt], ["replied", "Ja, alles.", true]);
});

test("Hermes no longer has the chat: a clear message, a new chat works", async () => {
  const { chat } = (await chats("demo|dm-2|"))[0];
  stored.delete(chat);
  const h = await history(chat);
  assert.deepEqual(h.turns, []);
  assert.match(h.gone, /Hermes hat diesen Chat nicht mehr/);
  const r = await ask("Noch da?", { chat, place: "demo|dm-2|" });
  assert.equal(r.status, 410);
  assert.match(r.body.error, /„Neu“/);
  assert.equal((await call("POST", `/api/ask/chats/${chat}/open`, {})).status, 410);
  assert.equal((await ask("Neuer Anlauf", { place: "demo|dm-2|" })).status, 200);
});

test("the backfill's write step adds a chat once and never changes a known one", async () => {
  const c = { chat: "old1", place: null, focus: null, where: "Mara", area: null, title: "Mara: Was ist offen?", asked: ["Was ist offen?"], at: 1, updatedAt: 2 };
  assert.deepEqual((await call("POST", "/api/ask/chats/backfill", { chats: [c, { ...c, chat: first, title: "falsch" }] })).body, { added: 1, known: 2 });
  assert.deepEqual((await call("POST", "/api/ask/chats/backfill", { chats: [c] })).body, { added: 0, known: 1 });
  assert.equal((await agent("mara"))[0].title, "Mara: Was ist offen?");
});

test("backfill: Alex's own old chats are read with title, questions and place; drafts and mail summaries are not", async () => {
  const { askFrom } = await import("../../scripts/backfill-asks.ts");
  const u = (content: string) => ({ role: "user", content: content + "\n\n[Jeff · App]\n" + displayNote(), timestamp: 5 });
  const a = { role: "assistant", content: "Ja.", timestamp: 6 };
  const chans = [{ community: "demo", id: "dm-1", name: "Rhea", dm: true, area: "acme" }];
  const row = (title: string) => ({ id: "h1", title, started_at: 4 });
  const c = askFrom(row("Jeff · Buzz · Rhea · 2026-12-28T11:42 · e662"), [u("Fertig?\n\n[Jeff · Ding im Eingang]\nBuzz, Rhea (Demo).\n\nVerlauf"), a, u("Sicher?"), a], chans)!;
  assert.deepEqual([c.title, c.place, c.asked, c.at, c.updatedAt], ["Rhea: Fertig?", "demo|dm-1|", ["Fertig?", "Sicher?"], 4000, 6000]);
  const one = askFrom(row("Jeff · Buzz · Rhea · 2026-12-28T11:42 · e663"), [u("Und?\n\n[Jeff · Ding im Eingang]\nBuzz, Rhea.\n\nDie Nachricht, um die es Alex geht:\nx"), a], chans)!;
  assert.equal(one.place, null);
  assert.equal(askFrom(row("Jeff · Entwurf · Buzz · Rhea · 2026-12-28T11:42 · ab12"), [u("Schreib\n\n[Der Verlauf, neueste Nachricht zuletzt]\nx"), a], chans), null);
  assert.equal(askFrom(row("Jeff · Mail · X · 2026-12-28T11:42 · ab12"), [u("Fass zusammen\n\n[Der Mail-Thread]\nx"), a], chans), null);
});
