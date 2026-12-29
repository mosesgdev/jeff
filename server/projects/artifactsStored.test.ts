// A Hermes session that was compacted (29 Dec: a session with an artifact in an old answer had an empty list): what Jeff
// said before the compaction still counts, taken-back answers, tool output, Alex's words and the summary do not; an
// entry kept from before is read once more although the session did not change. A made-up state.db.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-art-db-"));
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
process.env.JEFF_VAULTS = join(root, "vaults");
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");
process.env.HERMES_ROOT = join(root, "hermes");
mkdirSync(process.env.HERMES_ROOT);
mkdirSync(process.env.JEFF_DATA);
const now = Date.now();
// kept before this rule: read through the gateway, nothing found, the session unchanged since
writeFileSync(join(root, "data", "project-artifacts.json"), JSON.stringify({ bySession: { "hermes~lang": { stamp: now, found: [], via: "full" } } }));
const db = new DatabaseSync(join(process.env.HERMES_ROOT, "state.db"));
db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL, display_kind TEXT, _compressed_summary INTEGER DEFAULT 0, message_uid TEXT, active INTEGER DEFAULT 1, compacted INTEGER DEFAULT 0)");
const row = (id: string, role: string, content: string, o: { active?: number; compacted?: number; summary?: number } = {}) => db.prepare("INSERT INTO messages (session_id, role, content, timestamp, active, compacted, _compressed_summary) VALUES (?,?,?,?,?,?,?)").run(id, role, content, now / 1000, o.active ?? 1, o.compacted ?? 0, o.summary ?? 0);

const { projectArtifacts, sessionArtifacts, _reads } = await import("./artifacts.ts");
const { _testSeed } = await import("../sessions/index.ts");
const A = (id: string) => `https://claude.ai/artifact/${id}`;
const old = { active: 0, compacted: 1 };
const HEAD = "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted into the summary below.\n## Active Task\n";
const END = "--- END OF CONTEXT SUMMARY — respond to the message below, not the summary above ---";
row("lang", "user", A("vonalexalt"), old);
row("lang", "assistant", `Fertig.\n::artifact{url="${A("altaltalt1")}" title="Entwurf" kind="document"}`, old);
row("lang", "tool", A("werkzeug11"), old);
row("lang", "assistant", A("zurueckgenommen"), { active: 0 });
row("lang", "assistant", `${HEAD}${A("zusammenf1")}`, { summary: 1 });
row("lang", "assistant", `${HEAD}${A("zusammenf2")}\n\n${END}\n\nWeiter geht es:\n${A("dahinter11")}`);
row("lang", "assistant", A("neuneuneu1"));
let asked = 0;
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, messages: async () => (asked++, [{ role: "assistant", text: A("ausgateway") }]) };
const seed = (id: string) => _testSeed(hermes as any, { id: `hermes~${id}`, harness: "hermes", native: id, area: "muster", project: "shop", title: id, state: "replied", stateAt: now, updatedAt: now, createdAt: now } as any);
seed("lang");

test("answers from before a compaction count, in the session's list and the project's; the old empty entry is read once more", async () => {
  const list = await sessionArtifacts("hermes~lang");
  assert.deepEqual(list.map((a) => a.id), ["neuneuneu1", "dahinter11", "altaltalt1"]);
  assert.equal(list[2].title, "Entwurf");
  assert.deepEqual((await projectArtifacts("muster", "shop")).map((a) => a.id), ["neuneuneu1", "dahinter11", "altaltalt1"]);
  assert.equal(_reads(), 1, "once, then kept");
  assert.equal(asked, 0, "Hermes itself is not asked");
});

test("a session state.db does not know is read through Hermes, and not again on every open", async () => {
  seed("fremd");
  assert.deepEqual((await sessionArtifacts("hermes~fremd")).map((a) => a.id), ["ausgateway"]);
  await sessionArtifacts("hermes~fremd");
  assert.equal(asked, 1);
});
