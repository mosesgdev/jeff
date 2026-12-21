// Steering the whole app through the agent API (Alex, 20 Dec): projects, a session's project/Bereich/title/
// archive, close/reopen/stop/seen, status and search of any session. Names as spoken work as well as ids. There is
// no delete.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-ctl-"));
const vaults = join(root, "vaults");
const bereich = join(vaults, "mosesgdev", "projekte", "acme");
mkdirSync(join(bereich, "crm-app"), { recursive: true });
writeFileSync(join(bereich, "context.md"), "# Acme\n");
writeFileSync(join(bereich, "crm-app", "context.md"), "# CRM App\n");
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "acme", label: "Acme" }, { id: "other", label: "Other" }] }));
const ops = join(vaults, "mosesgdev");
const g = (...a: string[]) => execFileSync("git", ["-C", ops, ...a], { encoding: "utf8" });
g("init", "-q", "-b", "main");
g("config", "user.email", "t@t");
g("config", "user.name", "t");
g("add", "-A");
g("commit", "-q", "-m", "start");
process.env.JEFF_VAULTS = vaults;
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { _testSeed, sessionList } = await import("./index.ts");
const { agentRoutes } = await import("./agent.ts");
const { dispatch } = await import("../core/http.ts");
const { dataPath } = await import("../core/config.ts");

const stopped: string[] = [];
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "new1" }), send: async () => {}, stop: async (n: string) => void stopped.push(n), rename: async () => {} };
const app: Server = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
const get = (id: string) => sessionList().find((s) => s.id === id)!;
async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}

before(async () => {
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  agentRoutes();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const now = Date.now();
  const seed = (native: string, title: string, o: Record<string, unknown> = {}) => _testSeed(hermes as any, { id: `hermes~${native}`, harness: "hermes", native, area: "acme", title, state: "replied", createdAt: now, updatedAt: now, ...o } as any);
  seed("orch", "Orchestrator", { state: "running" });
  seed("s1", "Exposé Übersetzung");
  seed("s2", "Mailing Dezember", { state: "running", parent: "hermes~someone" });
  seed("s3", "Mailing Januar", { state: "waiting" });
});
after(() => app.close());

test("projects: create, list, close and reopen by spoken name", async () => {
  const c = await call("POST", "/api/agent/projects", { caller: "orch", area: "acme", name: "Exposé Pilot" });
  assert.equal(c.status, 200);
  assert.equal(c.body.id, "expose-pilot");
  assert.match(c.body.say, /angelegt/);
  const l = await call("GET", "/api/agent/projects?area=acme");
  assert.deepEqual(l.body.projects.map((p: any) => p.id).sort(), ["crm-app", "expose-pilot"]);
  const closed = await call("POST", "/api/agent/projects/close", { area: "acme", project: "crm" });
  assert.equal(closed.status, 200);
  assert.ok(closed.body.closed);
  assert.deepEqual((await call("GET", "/api/agent/projects?area=acme")).body.projects.map((p: any) => p.id), ["expose-pilot"]);
  assert.equal((await call("POST", "/api/agent/projects/reopen", { area: "acme", project: "CRM App" })).body.closed, null);
  assert.equal((await call("GET", "/api/agent/projects?area=nope")).status, 400);
});

test("a session goes into a project by title and project name; readback through status and the list", async () => {
  const r = await call("POST", `/api/agent/sessions/${encodeURIComponent("Exposé Übersetzung")}/update`, { caller: "orch", project: "expose pilot" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.project, "expose-pilot");
  assert.match(r.body.say, /Projekt „Exposé Pilot“/);
  assert.equal(get("hermes~s1").project, "expose-pilot");
  const st = await call("GET", "/api/agent/sessions/hermes~s1?caller=orch");
  assert.equal(st.body.projectName, "Exposé Pilot");
  const list = await call("GET", "/api/agent/sessions?caller=orch&area=acme&project=expose-pilot");
  assert.deepEqual(list.body.sessions.map((s: any) => s.id), ["hermes~s1"]);
  // "Ohne Projekt"
  assert.equal((await call("POST", "/api/agent/sessions/hermes~s1/update", { caller: "orch", project: "" })).body.project, null);
});

test("ambiguous names ask back (409), unknown 404", async () => {
  const r = await call("POST", `/api/agent/sessions/Mailing/update`, { caller: "orch", title: "x" });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Mehrere Sessions/);
  assert.equal((await call("POST", `/api/agent/sessions/hermes~s1/update`, { caller: "orch", project: "gibtsnicht" })).status, 404);
});

test("move to another Bereich drops the project; rename and archive", async () => {
  await call("POST", "/api/agent/sessions/hermes~s1/update", { caller: "orch", project: "crm-app" });
  const m = await call("POST", "/api/agent/sessions/hermes~s1/update", { caller: "orch", area: "other", title: "Exposé EN" });
  assert.equal(m.body.area, "other");
  assert.equal(m.body.project, null);
  assert.equal(m.body.title, "Exposé EN");
  assert.equal(get("hermes~s1").titleSource, "user");
  const a = await call("POST", "/api/agent/sessions/hermes~s1/update", { caller: "orch", archived: true });
  assert.equal(a.body.archived, true);
  assert.equal((await call("POST", "/api/agent/sessions/hermes~s1/update", { caller: "orch", archived: false })).body.archived, false);
});

test("actions on any session: seen, stop, close (409 while running unless force), reopen; no delete", async () => {
  assert.ok((await call("POST", "/api/agent/sessions/hermes~s3/action", { caller: "orch", action: "seen" })).body.id);
  assert.ok(get("hermes~s3").seenAt);
  assert.equal((await call("POST", "/api/agent/sessions/hermes~s2/action", { caller: "orch", action: "close" })).status, 409);
  const stop = await call("POST", "/api/agent/sessions/hermes~s2/action", { caller: "orch", action: "stop" });
  assert.equal(stop.status, 200);
  assert.deepEqual(stopped, ["s2"]);
  const c = await call("POST", "/api/agent/sessions/hermes~s2/action", { caller: "orch", action: "close", force: true, note: "fertig" });
  assert.equal(c.body.state, "done");
  assert.equal((await call("POST", "/api/agent/sessions/hermes~s2/action", { caller: "orch", action: "reopen" })).body.state, "replied");
  assert.equal((await call("POST", "/api/agent/sessions/hermes~s2/action", { caller: "orch", action: "delete" })).status, 400);
  assert.ok(get("hermes~s2"));
});

test("reminders on a message: set with in_minutes, list, clear", async () => {
  const s = await call("POST", "/api/agent/reminders", { source: "wa", chat: "123@s.whatsapp.net", msg: "m1", in_minutes: 30, where: "Max", who: "Max", text: "Ruf mich an" });
  assert.equal(s.status, 200);
  assert.match(s.body.say, /erinnere dich/);
  assert.equal((await call("GET", "/api/agent/reminders")).body.reminders.length, 1);
  await call("POST", "/api/agent/reminders", { source: "wa", chat: "123@s.whatsapp.net", msg: "m1", due: null });
  assert.equal((await call("GET", "/api/agent/reminders")).body.reminders.length, 0);
});
