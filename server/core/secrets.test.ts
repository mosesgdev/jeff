// A key 1Password cannot give at startup (keychain or network not ready after a reboot) is retried in the
// background until it loads, and the caller hears about it; keys already in the env are never re-read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSecrets, opHome } from "./secrets.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("missing keys are retried until they load, and reported once loaded", async () => {
  delete process.env.T_A;
  delete process.env.T_B;
  let calls = 0;
  const read = async (ref: string) => (ref === "a" ? "va" : ++calls >= 3 ? "vb" : "");
  const seen: string[][] = [];
  await loadSecrets({ keys: { T_A: "a", T_B: "b" }, read, retryMs: [5, 5], onLoaded: (n) => seen.push(n) });
  assert.equal(process.env.T_A, "va");
  assert.equal(process.env.T_B, undefined);
  for (let i = 0; i < 100 && !process.env.T_B; i++) await wait(5);
  assert.equal(process.env.T_B, "vb");
  assert.deepEqual(seen, [["T_B"]]);
});

test("nothing is retried when every key loads on the first pass", async () => {
  delete process.env.T_C;
  process.env.T_D = "kept";
  const refs: string[] = [];
  const read = async (ref: string) => (refs.push(ref), "vc");
  let called = false;
  await loadSecrets({ keys: { T_C: "c", T_D: "d" }, read, retryMs: [5], onLoaded: () => (called = true) });
  await wait(30);
  assert.deepEqual(refs, ["c"]);
  assert.equal(process.env.T_D, "kept");
  assert.equal(called, false);
});

// op hangs under launchd when it opens the 1Password app's group container in ~/Library; its own HOME has none.
test("op gets its own HOME: agent-op's config linked, no Library", () => {
  const home = mkdtempSync(join(tmpdir(), "jeff-home-"));
  try {
    mkdirSync(join(home, ".config/agent-op"), { recursive: true });
    const dir = opHome(home, join(home, "op-home"));
    assert.equal(readlinkSync(join(dir, ".config/agent-op")), join(home, ".config/agent-op"));
    assert.equal(existsSync(join(dir, "Library")), false);
    assert.equal(opHome(home, join(home, "op-home")), dir); // idempotent
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
