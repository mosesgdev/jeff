// A session Jeff adopted without a title must not stay "Hermes-Session" (two looked alike on Jeff's page, Alex
// 15 Dec): its first user line, else its first child, else its failure in short with the start date.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const { _testSeed, _testNamer, fillTitle, sessionList } = await import("./index.ts");

const msgs: Record<string, { role: string; text: string }[]> = { a: [{ role: "user", text: "Bitte den Hotfix für den Zahlungslink nach main bringen\nmehr Text" }] };
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async () => {}, stop: async () => {}, messages: async (n: string) => msgs[n] ?? [] };
const now = Date.UTC(2026, 11, 14, 10);
const base = { harness: "hermes", area: "immo", title: "Hermes-Session", state: "failed" as const, preview: "Nach einem Neustart nicht wieder aufgenommen", stateAt: now, createdAt: now, updatedAt: now };
_testNamer(async () => null);
_testSeed(hermes as any, { ...base, id: "hermes~a", native: "a" });
_testSeed(hermes as any, { ...base, id: "hermes~b", native: "b" });
_testSeed(hermes as any, { ...base, id: "hermes~c", native: "c", createdAt: Date.UTC(2026, 11, 11, 10) });
_testSeed(hermes as any, { id: "t3-mac~k", harness: "t3-mac", native: "k", area: "immo", title: "IM-1767 Hotfix nach main", state: "replied", parent: "hermes~b", stateAt: now, createdAt: now, updatedAt: now });
_testSeed(hermes as any, { ...base, id: "hermes~d", native: "d", title: "Mein Titel", titleSource: "user" });
_testSeed(hermes as any, { ...base, id: "hermes~e", native: "e", state: "done", closedAt: now, createdAt: Date.UTC(2026, 11, 9, 10) });
const title = (id: string) => sessionList().find((s) => s.id === id)!.title;

test("first user line, else the child, else the failure with its date; never Alex's own title", async () => {
  for (const id of ["hermes~a", "hermes~b", "hermes~c", "hermes~d", "hermes~e"]) await fillTitle(id);
  assert.equal(title("hermes~a"), "Bitte den Hotfix für den Zahlungslink nach main bringen");
  assert.equal(title("hermes~b"), "zu „IM-1767 Hotfix nach main“");
  assert.equal(title("hermes~c"), "Nach Neustart abgebrochen · 11.12.");
  assert.equal(title("hermes~d"), "Mein Titel");
  // closed meanwhile: still named
  assert.equal(title("hermes~e"), "Nach Neustart abgebrochen · 09.12.");
});
