// Projekte are folders with a context.md inside a Bereich's vault folder; a session carries one, a child inherits
// its parent's, and moving a session to another Bereich drops it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-proj-"));
const vaults = join(root, "vaults");
const bereich = join(vaults, "mosesgdev", "projekte", "acme");
for (const d of ["onboarding", "crm-app", "memory", "archive", "leer"]) mkdirSync(join(bereich, d), { recursive: true });
writeFileSync(join(bereich, "context.md"), "# Acme\n");
writeFileSync(join(bereich, "onboarding", "context.md"), "---\ntitle: Onboarding Kunde X\naliases: [Kunde X, KX-Start]\nteilnehmer: Max Muster, max@x.at\n---\n# egal\n");
writeFileSync(join(bereich, "onboarding", "vertrag.pdf"), "pdf");
writeFileSync(join(bereich, "onboarding", "notiz.md"), "md");
writeFileSync(join(bereich, "crm-app", "context.md"), "# CRM App\n");
writeFileSync(join(bereich, "memory", "context.md"), "# not a project\n");
writeFileSync(join(bereich, "plan.xlsx"), "x");
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "acme", label: "Acme" }, { id: "other", label: "Other" }] }));
// /ops is a Git repo (no remote here: pull and push fail quietly, the commit stays local).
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

const { projectsOf, documentsOf, folderOf, listOf, setClosed, withClosed } = await import("./index.ts");
const { place } = await import("../meetings/assign.ts");
const { _testSeed, startSession, setSessionProject, moveSession, sessionList } = await import("../sessions/index.ts");

test("a project is a folder with a context.md; memory, archive and empty folders are not", () => {
  const p = projectsOf("acme");
  assert.deepEqual(p.map((x) => [x.id, x.name]), [["crm-app", "CRM App"], ["onboarding", "Onboarding Kunde X"]]);
  const o = p.find((x) => x.id === "onboarding")!;
  assert.deepEqual(o.aliases, ["Kunde X", "KX-Start"]);
  assert.deepEqual(o.people, ["Max Muster", "max@x.at"]);
  assert.equal(o.path, "mosesgdev/projekte/acme/onboarding");
  assert.deepEqual(projectsOf("other"), []);
});

test("closing writes status and day into the front matter (one commit); reopening takes both out again", async () => {
  const ctx = join(bereich, "onboarding", "context.md");
  const before = readFileSync(ctx, "utf8");
  assert.equal(projectsOf("acme").find((x) => x.id === "onboarding")!.closed, null);
  const p = await setClosed("acme", "onboarding", true);
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(p.closed, Date.parse(day));
  assert.match(readFileSync(ctx, "utf8"), new RegExp(`^---\ntitle: Onboarding Kunde X\n[\\s\\S]*status: abgeschlossen\nclosed: ${day}\n---\n# egal\n$`));
  assert.match(g("log", "-1", "--format=%s"), /^acme: Projekt Onboarding Kunde X abgeschlossen/);
  assert.equal(projectsOf("acme").find((x) => x.id === "onboarding")!.closed, Date.parse(day));
  assert.equal((await setClosed("acme", "onboarding", false)).closed, null);
  assert.equal(readFileSync(ctx, "utf8"), before);
  assert.match(g("log", "-1", "--format=%s"), /wieder geöffnet/);
  await assert.rejects(setClosed("acme", "gibts-nicht", true), /gibt es in dem Bereich nicht/);
});

test("front matter: added when missing, removed again when it only held the closing", () => {
  const c = withClosed("# CRM App\n", "2026-12-10");
  assert.equal(c, "---\nstatus: abgeschlossen\nclosed: 2026-12-10\n---\n\n# CRM App\n");
  assert.equal(withClosed(c, null), "# CRM App\n");
  assert.equal(withClosed("---\nstatus: aktiv\ntitle: X\n---\nText", "2026-12-10"), "---\ntitle: X\nstatus: abgeschlossen\nclosed: 2026-12-10\n---\nText");
  assert.equal(withClosed("---\ntitle: X\nstatus: aktiv\n---\nText", null), "---\ntitle: X\nstatus: aktiv\n---\nText");
});

test("meetings: a closed project takes none on its own; Alex's own choice still holds", () => {
  const ps = [
    { id: "onboarding", area: "acme", name: "Onboarding Kunde X", aliases: ["Kunde X"], people: ["Max Muster"], closed: Date.now() },
    { id: "crm-app", area: "acme", name: "CRM App" },
  ];
  assert.equal(place({ title: "Kunde X Abstimmung", people: ["Max Muster"] }, ps), null);
  assert.equal(place({ title: "CRM App Review", people: [] }, ps)?.project, "crm-app");
  assert.equal(place({ title: "Kunde X", people: [] }, ps.map((p) => ({ ...p, closed: null })))?.project, "onboarding");
  assert.equal(place({ title: "x", people: [] }, ps, { manual: { area: "acme", project: "onboarding" } })?.project, "onboarding");
});

test("documents: files that are not notes, in the Bereich or one project", () => {
  assert.deepEqual(documentsOf("acme").map((d) => [d.name, d.project]).sort(), [["plan.xlsx", null], ["vertrag.pdf", "onboarding"]]);
  assert.deepEqual(documentsOf("acme", "onboarding").map((d) => d.name), ["vertrag.pdf"]);
});

test("folder names and lists", () => {
  assert.equal(folderOf("Onboarding Huber & Söhne"), "onboarding-huber-soehne");
  assert.deepEqual(listOf("[a, 'b' , c]"), ["a", "b", "c"]);
  assert.deepEqual(listOf(undefined), []);
});

const fake = { id: "hermes", online: () => true, start: async () => ({ native: `n${Math.random().toString(36).slice(2, 8)}` }), send: async () => {}, stop: async () => {}, rename: async () => {} };
const now = Date.now();
_testSeed(fake as any, { id: "hermes~p", harness: "hermes", native: "p", area: "acme", title: "Eltern", state: "replied", project: "onboarding", createdAt: now, updatedAt: now });

test("a session starts in a project; an unknown project is refused", async () => {
  const s = await startSession({ area: "acme", title: "Vertrag prüfen", titleSource: "user", prompt: "x", project: "crm-app", meeting: "01f74a6f" });
  assert.equal(s.project, "crm-app");
  assert.equal(s.meeting, "01f74a6f");
  await assert.rejects(startSession({ area: "acme", title: "y", titleSource: "user", prompt: "y", project: "gibts-nicht" }), /gibt es in dem Bereich nicht/);
});

test("a child works in its parent's project unless it names its own", async () => {
  const k = await startSession({ area: "acme", title: "Kind", titleSource: "user", prompt: "x", parent: "hermes~p" });
  assert.equal(k.project, "onboarding");
  const k2 = await startSession({ area: "acme", title: "Kind 2", titleSource: "user", prompt: "x", parent: "hermes~p", project: null });
  assert.equal(k2.project, null);
});

test("the project changes later; moving to another Bereich drops it", () => {
  assert.equal(setSessionProject("hermes~p", "crm-app").project, "crm-app");
  assert.equal(setSessionProject("hermes~p", null).project, null);
  assert.throws(() => setSessionProject("hermes~p", "nope"), /gibt es in dem Bereich nicht/);
  setSessionProject("hermes~p", "onboarding");
  assert.equal(moveSession("hermes~p", "acme").project, "onboarding");
  assert.equal(moveSession("hermes~p", "other").project, null);
  assert.equal(sessionList().find((x) => x.id === "hermes~p")!.area, "other");
});
