// Session titles: a placeholder from the prompt is replaced by a model's short title; a title Alex chose
// (or an agent chose on purpose) is never replaced. Hermes names its own sessions when Jeff sends no title.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testReport, _testNamer, backfillTitles, nameSession, renameSession, sessionList, startSession } = await import("./index.ts");
const { cleanTitle, isPlaceholder, titleSourceOf } = await import("./titles.ts");
const { gatewayClient } = await import("../hermes/client.ts");
const { HermesHarness } = await import("./hermes.ts");

const renamed: { native: string; title: string }[] = [];
const h = { id: "fake", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, rename: async (native: string, title: string) => void renamed.push({ native, title }) };
const get = (id: string) => sessionList().find((s) => s.id === id)!;
const seed = (native: string, title: string, titleSource?: "derived" | "llm" | "user") =>
  _testSeed(h as any, { id: `fake~${native}`, harness: "fake", native, area: null, title, ...(titleSource ? { titleSource } : {}), state: "running", stateAt: 1, createdAt: 0, updatedAt: 1 });

test("the prompt's first words are a placeholder; a title of its own is not", () => {
  assert.equal(isPlaceholder("Bitte schau dir den Login-Bug", "Bitte schau dir den Login-Bug auf iOS an, er tritt seit gestern auf."), true);
  assert.equal(isPlaceholder("Bitte schau dir den …", "Bitte schau dir den Login-Bug an"), true);
  assert.equal(isPlaceholder("Gespräch mit Jeff", "Wie wird das Wetter?"), true);
  assert.equal(isPlaceholder("Side chat", "egal"), true);
  assert.equal(isPlaceholder("Login-Bug auf iOS", "Bitte schau dir den Login-Bug auf iOS an"), false);
  assert.equal(titleSourceOf("Onboarding Müller GmbH", "Richte die Org für Müller ein"), "user");
  assert.equal(titleSourceOf("Richte die Org", "Richte die Org für Müller ein"), "derived");
  assert.equal(titleSourceOf("Richte die Org", "Richte die Org für Müller ein", "user"), "user");
});

test("a model reply becomes a clean title, an answer does not", () => {
  assert.equal(cleanTitle('{"title": "Login-Bug auf iOS beheben"}'), "Login-Bug auf iOS beheben");
  assert.equal(cleanTitle('```json\n{"title": "PR-Review für IM-412."}\n```'), "PR-Review für IM-412");
  assert.equal(cleanTitle('Title: "Wetter in Wien"'), "Wetter in Wien");
  assert.equal(cleanTitle(""), null);
  assert.equal(cleanTitle("Das liegt daran, dass der Login-Button auf iOS keinen Touch-Handler hat und deshalb nichts passiert"), null);
});

test("a model title replaces a placeholder, never a title Alex set", () => {
  seed("p1", "Bitte schau dir den", "derived");
  _testReport("fake", "p1", { title: "Login-Bug auf iOS", titleSource: "llm" });
  assert.equal(get("fake~p1").title, "Login-Bug auf iOS");
  assert.equal(get("fake~p1").titleSource, "llm");
  // A later placeholder (a harness re-reporting first words) does not take it back.
  _testReport("fake", "p1", { title: "Bitte schau dir den" });
  assert.equal(get("fake~p1").title, "Login-Bug auf iOS");

  seed("u1", "Onboarding Müller", "user");
  _testReport("fake", "u1", { title: "Org für Müller einrichten", titleSource: "llm" });
  assert.equal(get("fake~u1").title, "Onboarding Müller");
  assert.equal(get("fake~u1").titleSource, "user");

  // Records from before titles had a source count as placeholders.
  seed("old", "Alte Session");
  _testReport("fake", "old", { title: "Neuer Name", titleSource: "llm" });
  assert.equal(get("fake~old").title, "Neuer Name");
});

test("a rename by Alex sticks, reaches the harness, and outlives the model", async () => {
  seed("r1", "Bitte schau", "derived");
  _testNamer(async () => "Modell-Titel");
  await renameSession("fake~r1", "  Mein   Titel ");
  assert.equal(get("fake~r1").title, "Mein Titel");
  assert.equal(get("fake~r1").titleSource, "user");
  assert.deepEqual(renamed.at(-1), { native: "r1", title: "Mein Titel" });
  await nameSession("fake~r1", "Bitte schau dir das an");
  assert.equal(get("fake~r1").title, "Mein Titel");
});

test("naming a session with the model, once; a failed call keeps the placeholder", async () => {
  seed("n1", "Bitte schau", "derived");
  let calls = 0;
  _testNamer(async () => (calls++, null));
  await nameSession("fake~n1", "Bitte schau dir das an");
  assert.equal(get("fake~n1").title, "Bitte schau");
  _testNamer(async (t) => (calls++, t.includes("Login") ? "Login-Bug prüfen" : null));
  await nameSession("fake~n1", "Bitte schau dir den Login an");
  assert.equal(get("fake~n1").title, "Login-Bug prüfen");
  assert.equal(calls, 2);
});

test("Hermes: no placeholder title on session.create, Hermes' own title comes back with its source", async () => {
  const gw = gatewayClient("titletest") as any;
  const calls: { method: string; params: any }[] = [];
  let listener: (e: any) => void = () => {};
  gw.connect = async () => {};
  gw.onEvent = (fn: any) => ((listener = fn), () => {});
  gw.onReconnect = () => () => {};
  gw.submit = async () => {};
  gw.rpc = async (method: string, params: any) => {
    calls.push({ method, params });
    if (method === "session.create") return { session_id: `rt-${calls.length}`, stored_session_id: `st-${calls.length}` };
    if (method === "session.title") return { title: "Login-Bug auf iOS beheben" };
    return {};
  };
  const hermes = new HermesHarness("titletest");
  hermes.bind((n, p) => _testReport("hermes", n, p));
  _testSeed(hermes, { id: "hermes~none", harness: "hermes", native: "none", area: null, title: "-", state: "done", createdAt: 0, updatedAt: 0 });

  // From the composer: the first words, a placeholder. Hermes gets no title and names the session itself.
  const s = await startSession({ area: null, title: "Bitte schau dir den Login-Bug", titleSource: "derived", prompt: "Bitte schau dir den Login-Bug auf iOS an" });
  assert.equal("title" in calls[0].params, false);
  assert.equal(get(s.id).titleSource, "derived");
  listener({ type: "session.title", session_id: "rt-1", payload: { title: "Bitte schau dir den Login-Bug auf iOS an" } });
  assert.equal(get(s.id).titleSource, "derived");
  listener({ type: "session.title", session_id: "rt-1", payload: { title: "Login-Bug auf iOS beheben" } });
  assert.equal(get(s.id).title, "Login-Bug auf iOS beheben");
  assert.equal(get(s.id).titleSource, "llm");

  // Newer Hermes carries the title in session.info (sent often; other fields alone change nothing).
  const s2 = await startSession({ area: null, title: "Wie viele Tage hat der", titleSource: "derived", prompt: "Wie viele Tage hat der Februar 2028?" });
  const rt2 = `rt-${calls.findLastIndex((c) => c.method === "session.create") + 1}`;
  listener({ type: "session.info", session_id: rt2, payload: { model: "x" } });
  listener({ type: "session.info", session_id: rt2, payload: { title: "Wie viele Tage hat der…" } });
  assert.equal(get(s2.id).titleSource, "derived");
  listener({ type: "session.info", session_id: rt2, payload: { title: "Tage im Februar 2028" } });
  assert.equal(get(s2.id).title, "Tage im Februar 2028");
  assert.equal(get(s2.id).titleSource, "llm");

  // From the Fokus dialog: Alex's title goes to Hermes as his and stays.
  const f = await startSession({ area: null, title: "Onboarding Müller", titleSource: "user", prompt: "Aus dem Eingang: Org für Müller" });
  const create = calls.filter((c) => c.method === "session.create").at(-1)!;
  assert.equal(create.params.title, "Onboarding Müller");
  const rt = `rt-${calls.indexOf(create) + 1}`;
  listener({ type: "session.title", session_id: rt, payload: { title: "Org für Müller einrichten" } });
  listener({ type: "message.complete", session_id: rt, payload: { text: "Fertig." } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(get(f.id).title, "Onboarding Müller");
  assert.equal(get(f.id).titleSource, "user");
});

test("backfill: only a placeholder that is still there is replaced, and a second run changes nothing", () => {
  seed("b1", "Bitte schau dir den");
  seed("b2", "Onboarding Müller", "user");
  seed("b3", "Bitte prüf", "derived");
  _testReport("fake", "b3", { title: "Inzwischen umbenannt", titleSource: "user" });
  const plan = [
    { id: "fake~b1", old: "Bitte schau dir den", title: "Login-Bug auf iOS" },
    { id: "fake~b2", old: "Onboarding Müller", title: "Org für Müller" },
    { id: "fake~b3", old: "Bitte prüf", title: "PR prüfen" },
    { id: "fake~gone", old: "x", title: "y" },
  ];
  assert.deepEqual(backfillTitles(plan), { "fake~b1": "set", "fake~b2": "changed", "fake~b3": "changed", "fake~gone": "missing" });
  assert.equal(get("fake~b1").title, "Login-Bug auf iOS");
  assert.equal(get("fake~b1").titleSource, "llm");
  assert.equal(get("fake~b2").title, "Onboarding Müller");
  assert.equal(get("fake~b3").title, "Inzwischen umbenannt");
  assert.deepEqual(backfillTitles(plan.slice(0, 1)), { "fake~b1": "done" });
});
