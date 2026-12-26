// A session record without its Hermes profile finds it by where Hermes stores the session. Made-up stores.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = (process.env.HERMES_ROOT = mkdtempSync(join(tmpdir(), "jeff-profile-")));
const store = (dir: string, id: string) => {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec("CREATE TABLE sessions (id TEXT)");
  db.prepare("INSERT INTO sessions VALUES (?)").run(id);
  db.close();
};
store(root, "a");
store(join(root, "profiles", "bot"), "b");
mkdirSync(join(root, "profiles", "leer"));
const { profileOf } = await import("./runtime.ts");

test("profileOf: the default store, a profile's store, or none", () => {
  assert.equal(profileOf("a"), "default");
  assert.equal(profileOf("b"), "bot");
  assert.equal(profileOf("c"), undefined);
});
