// Voice from a session: the call's compact context of the session it was started from (lib/voiceOrigin.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_MARK, cleanTurn, originContext, withOrigin, type OriginInfo } from "./voiceOrigin.ts";

const base: OriginInfo = { id: "t3-mac~abc", title: "CannGo-Bot: Cannaflow-Fix", area: "CannGo", project: "Bot", harness: "T3 Code", state: "replied", turns: [] };

test("the context names the session, its Bereich, project, state and last turns", () => {
  const c = originContext({ ...base, note: "PR #12 · offen", turns: [{ role: "user", text: "Daniel schreibt, der Bot hängt bei Cannaflow" }, { role: "assistant", text: "Ich habe den **Cannaflow**-Abruf repariert, PR #12 ist offen." }] });
  assert.match(c, /„CannGo-Bot: Cannaflow-Fix“ \(T3 Code, Id t3-mac~abc\)/);
  assert.match(c, /Bereich: CannGo · Projekt: Bot/);
  assert.match(c, /Stand: hat geantwortet.* · PR #12 · offen/);
  assert.match(c, /Alex: Daniel schreibt, der Bot hängt bei Cannaflow\nAgent: Ich habe den Cannaflow-Abruf repariert/);
  assert.doesNotMatch(c, /\*\*/);
});

test("an open question or approval is named with its choices", () => {
  const q = originContext({ ...base, state: "waiting", waiting: { kind: "question", text: "Soll ich mergen?", options: ["Ja", "Nein"] } });
  assert.match(q, /Offen: Frage an Alex: Soll ich mergen\? \(Optionen: Ja, Nein\)/);
  const a = originContext({ ...base, harness: "Hermes", state: "waiting", waiting: { kind: "approval", text: "rm -rf build" } });
  assert.match(a, /Offen: Freigabe an Alex: rm -rf build/);
  assert.doesNotMatch(originContext(base), /Offen:/);
});

test("Jeff's hidden app note and attached context never get into a turn", () => {
  const t = cleanTurn("Schau mal\n\n[Jeff · App]\nDu bist Jeff …", 500);
  assert.equal(t, "Schau mal");
  assert.equal(cleanTurn("Frage\n\n--- Attached Context ---\nalter Kontext", 500), "Frage");
  assert.equal(cleanTurn("Hier:\n```ts\nconst x = 1\n```\nfertig", 500), "Hier: [Code] fertig");
});

test("only the last turns, each shortened, and the whole block size-capped (newest kept)", () => {
  const turns = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `Zug ${i} ` + "wort ".repeat(400) }));
  const c = originContext({ ...base, turns });
  assert.ok(c.length <= 6000, `${c.length} > 6000`);
  assert.match(c, /Agent: Zug 39 /);
  assert.doesNotMatch(c, /Zug 25 /); // older than the last 14 turns
  for (const l of c.split("\n").filter((l) => /^(Alex|Agent): /.test(l))) assert.ok(l.length <= 900 + 10, `line too long: ${l.length}`);
  const small = originContext({ ...base, turns }, { turns: 14, user: 500, assistant: 900, total: 2000 });
  assert.ok(small.length <= 2000);
  assert.match(small, /Zug 39 /);
  assert.match(small, /Session: „CannGo-Bot/);
});

test("no turns says so; Jeff's own page has no Bereich", () => {
  const c = originContext({ ...base, area: null, project: null, harness: "Hermes" });
  assert.match(c, /Noch keine Nachrichten/);
  assert.match(c, /Bereich: Jeffs eigene Seite/);
});

test("Jeff's first message carries the context behind the mark the transcripts cut at", () => {
  const m = withOrigin("worum geht es hier?", "Session: „X“");
  assert.equal(m, `worum geht es hier?${CONTEXT_MARK}Session: „X“`);
  assert.equal(m.split(/\n+--- Attached Context ---/)[0], "worum geht es hier?");
  assert.equal(withOrigin("hallo", null), "hallo");
});
