// Writing into /ops (Alex, 23 Dec: "Das Umstellen funktioniert nicht"): a project setting answers as soon as it is
// committed here; the push follows inside the same writer lock, and a push that fails leaves the commit for
// scripts/ops-sync. Every other writer still waits for its push. Fixture repo with a local bare remote whose
// pre-receive hook can be made slow or refusing.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-opswrite-"));
const vaults = join(root, "vaults");
const ops = join(vaults, "mosesgdev");
const remote = join(root, "remote.git");
const proj = join(ops, "projekte", "muster", "website");
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, "context.md"), "---\ntitle: Website\n---\n# Website\n\n## Ziel\nNeue Website.\n");
writeFileSync(join(ops, "notiz.md"), "eins\n");
const g = (...a: string[]) => execFileSync("git", ["-C", ops, ...a], { encoding: "utf8" });
execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
g("init", "-q", "-b", "main");
g("config", "user.email", "t@t");
g("config", "user.name", "t");
g("add", "-A");
g("commit", "-q", "-m", "start");
g("remote", "add", "origin", remote);
g("push", "-q", "origin", "main");
// The remote's mood: "ok", "slow" (2 s per push) or "no" (refuses every push).
const mood = join(root, "mood");
const remoteMood = (m: "ok" | "slow" | "no") => writeFileSync(mood, m);
remoteMood("ok");
writeFileSync(join(remote, "hooks", "pre-receive"), `#!/bin/sh\nm=$(cat '${mood}')\n[ "$m" = slow ] && sleep 2\n[ "$m" = no ] && exit 1\nexit 0\n`);
chmodSync(join(remote, "hooks", "pre-receive"), 0o755);
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
process.env.JEFF_VAULTS = vaults;
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { editInOps } = await import("./index.ts");
const { setSettings, projectsOf } = await import("../projects/index.ts");

const remoteHead = () => execFileSync("git", ["-C", remote, "rev-parse", "main"], { encoding: "utf8" }).trim();
const head = () => g("rev-parse", "HEAD").trim();
const lock = join(ops, ".git", "ops-write.lock.d");
const midRebase = () => existsSync(join(ops, ".git", "rebase-merge")) || existsSync(join(ops, ".git", "rebase-apply"));
const timed = async (p: Promise<unknown>) => {
  const t = Date.now();
  await p;
  return Date.now() - t;
};

test("pushLater answers once committed here; the push follows inside the lock", async () => {
  remoteMood("slow");
  const ms = await timed(editInOps("notiz.md", (t) => t + "zwei\n", "notiz: zwei", "test", { pushLater: true }));
  assert.ok(ms < 1500, `answered after ${ms} ms`);
  assert.match(g("log", "-1", "--format=%s"), /^notiz: zwei\n$/);
  assert.notEqual(remoteHead(), head(), "not pushed yet");
  assert.ok(existsSync(lock), "the push still holds the writer lock");
  // The next writer (no pushLater) waits for that push and for its own: the remote ends with both commits.
  remoteMood("ok");
  await editInOps("notiz.md", (t) => t + "drei\n", "notiz: drei", "test");
  assert.equal(remoteHead(), head());
  assert.equal(g("log", "-2", "--format=%s", "origin/main"), "notiz: drei\nnotiz: zwei\n");
  assert.ok(!existsSync(lock));
});

test("without pushLater a write still waits for its push (other writers unchanged)", async () => {
  remoteMood("slow");
  const ms = await timed(editInOps("notiz.md", (t) => t + "vier\n", "notiz: vier", "test"));
  assert.ok(ms >= 1900, `answered after ${ms} ms`);
  assert.equal(remoteHead(), head());
  remoteMood("ok");
});

test("push fails: the answer is still ok, the commit stays here, the lock is free, no rebase left open; the next round pushes it", async () => {
  remoteMood("no");
  await editInOps("notiz.md", (t) => t + "fünf\n", "notiz: fünf", "test", { pushLater: true });
  const mine = head();
  for (let i = 0; i < 100 && existsSync(lock); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!existsSync(lock), "lock released after the failed push");
  assert.ok(!midRebase());
  assert.notEqual(remoteHead(), mine);
  assert.match(g("status", "--porcelain"), /^$/);
  // What scripts/ops-sync does on its next round, here by hand.
  remoteMood("ok");
  g("push", "-q", "origin", "main");
  assert.equal(remoteHead(), mine);
});

test("save fails (commit refused): rejected, the file is back as before, nothing staged", async () => {
  const hook = join(ops, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n");
  chmodSync(hook, 0o755);
  const before = readFileSync(join(ops, "notiz.md"), "utf8");
  const h = head();
  await assert.rejects(editInOps("notiz.md", (t) => t + "sechs\n", "notiz: sechs", "test", { pushLater: true }));
  assert.equal(readFileSync(join(ops, "notiz.md"), "utf8"), before);
  assert.equal(head(), h);
  assert.equal(g("status", "--porcelain"), "");
  writeFileSync(hook, "#!/bin/sh\nexit 0\n");
});

test("save takes long (ops-sync holds the lock): waits for it, then answers right after the commit", async () => {
  mkdirSync(lock);
  setTimeout(() => rmdirSync(lock), 1200);
  remoteMood("slow");
  const ms = await timed(editInOps("notiz.md", (t) => t + "sieben\n", "notiz: sieben", "test", { pushLater: true }));
  assert.ok(ms >= 1000 && ms < 2500, `answered after ${ms} ms`);
  await editInOps("notiz.md", (t) => t, "nichts", "test"); // waits until the slow push is through
  remoteMood("ok");
});

test("setSettings answers before the push and the list already holds the new value", async () => {
  remoteMood("slow");
  const t = Date.now();
  const p = await setSettings("muster", "website", { coordinator: true });
  assert.ok(Date.now() - t < 1500, `answered after ${Date.now() - t} ms`);
  assert.equal(p.coordinator, true);
  assert.equal(projectsOf("muster").find((x) => x.id === "website")!.coordinator, true);
  assert.match(readFileSync(join(proj, "context.md"), "utf8"), /^koordinator: an$/m);
  await editInOps("notiz.md", (t) => t, "nichts", "test");
  assert.equal(remoteHead(), head());
  remoteMood("ok");
});
