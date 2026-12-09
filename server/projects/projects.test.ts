// Projekte are folders with a context.md inside a Bereich's vault folder; a session carries one, a child inherits
// its parent's, and moving a session to another Bereich drops it.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
process.env.JEFF_VAULTS = vaults;
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { projectsOf, documentsOf, folderOf, listOf } = await import("./index.ts");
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
