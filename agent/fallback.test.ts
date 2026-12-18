// Rate-limit fallback (agent/fallback.ts): detection, the 5-h expiry, the one resume per thread, and the
// simulated case end to end over a fake T3 adapter.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Fallback, FALLBACK_MAX_AGE, isRateLimit, RESUME_TEXT, withFallback, type Failure } from "./fallback.ts";
import type { SessionAdapter, SessionSummary } from "./types.ts";

const T3_429 = { error: "Claude API rate limit reached. Try again later.", cls: "usage_limit", code: "api_error_429" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "jeff-fallback-"));
  const lines: string[] = [];
  const fb = new Fallback({ flag: join(dir, "flag"), state: join(dir, "state.json"), log: (...a) => lines.push(a.join(" ")) });
  return { dir, flag: join(dir, "flag"), state: join(dir, "state.json"), fb, lines };
}
const fail = (o: Partial<Failure> = {}): Failure => ({ ...T3_429, run: "r1", runStartedAt: Date.now() - 60_000, at: Date.now(), provider: "claude-team-immo", ...o });

test("isRateLimit: T3's class, code or text; other failures are not", () => {
  assert.ok(isRateLimit(T3_429));
  assert.ok(isRateLimit({ error: "Claude API rate limit reached. Try again later." }));
  assert.ok(isRateLimit({ cls: "usage_limit" }));
  assert.ok(isRateLimit({ code: "api_error_429" }));
  assert.ok(!isRateLimit({ error: "Claude could not authenticate.", cls: "auth" }));
  assert.ok(!isRateLimit({ error: "API Error: Can't reach the API server (ENOTFOUND)" }));
  assert.ok(!isRateLimit(null));
});

test("a Jeff thread on team-immo's limit: switch, then never a second automatic resume", () => {
  const { fb, flag, state } = setup();
  fb.markStarted("a");
  assert.equal(fb.decide("a", fail()).act, "switch");
  fb.markRetried("a");
  fb.switchOn();
  assert.equal(readFileSync(flag, "utf8").trim(), "team-make");
  // Fails again (a later run, after the switch): honest, no loop.
  assert.deepEqual(fb.decide("a", fail({ run: "r2", runStartedAt: Date.now() })), { act: "none", why: "schon einmal automatisch fortgesetzt" });
  // The guard survives a restart of the agent.
  const again = new Fallback({ flag, state });
  assert.equal(again.decide("a", fail({ run: "r3" })).act, "none");
});

test("not resumed: threads Jeff did not start, other failures, other providers, old failures", () => {
  const { fb } = setup();
  assert.equal(fb.decide("x", fail()).act, "none");
  fb.markStarted("a");
  assert.equal(fb.decide("a", fail({ error: "boom", cls: "other", code: "x" })).act, "none");
  assert.equal(fb.decide("a", fail({ provider: "claude-max20" })).act, "none");
  assert.equal(fb.decide("a", fail({ at: Date.now() - 60 * 60_000 })).act, "none");
});

test("switch already on team-make: a run started before it resumes; one started after is team-make's own limit", () => {
  const { fb } = setup();
  fb.switchOn();
  fb.markStarted("old");
  fb.markStarted("new");
  assert.equal(fb.decide("old", fail({ runStartedAt: Date.now() - 3600_000 })).act, "resume");
  assert.deepEqual(fb.decide("new", fail({ runStartedAt: Date.now() + 1000 })), { act: "none", why: "team-make ebenfalls am Limit" });
});

test("a switch set to anything else (by hand) is left alone: never max20 from here", () => {
  const { fb, flag } = setup();
  writeFileSync(flag, "max20\n");
  fb.markStarted("a");
  assert.equal(fb.decide("a", fail()).act, "none");
  assert.equal(readFileSync(flag, "utf8").trim(), "max20");
});

test("after 5 h the switch goes (back to team-immo); before, it stays", () => {
  const { fb, flag, lines } = setup();
  fb.switchOn();
  assert.equal(fb.expire(), false);
  const t = (Date.now() - FALLBACK_MAX_AGE + 60_000) / 1000;
  utimesSync(flag, t, t);
  assert.equal(fb.expire(), false);
  const old = (Date.now() - FALLBACK_MAX_AGE - 1000) / 1000;
  utimesSync(flag, old, old);
  assert.equal(fb.expire(), true);
  assert.ok(!existsSync(flag));
  assert.match(lines.join("\n"), /zurück auf team-immo/);
  // decide() expires too: a new limit after the expiry switches again.
  fb.switchOn();
  utimesSync(flag, old, old);
  fb.markStarted("b");
  assert.equal(fb.decide("b", fail()).act, "switch");
});

// ---- the simulated case, end to end over a fake T3 ----
function fakeT3(rows: SessionSummary[]) {
  const listeners = new Set<() => void>();
  const sent: { native: string; text: string }[] = [];
  const t3 = {
    id: "t3",
    harness: "t3",
    live: () => true,
    list: async () => rows.map((r) => ({ ...r })),
    watch: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    send: async (native: string, text: string) => void sent.push({ native, text }),
  } as unknown as SessionAdapter;
  return { t3, sent, fire: () => listeners.forEach((f) => f()) };
}
const row = (o: Partial<SessionSummary>): SessionSummary => ({ id: "t3~th1", harness: "t3", host: "MacBook", title: "Onboarding", state: "running", project: null, cwd: null, branch: null, updatedAt: Date.now(), ...o });
const tick = () => new Promise((r) => setTimeout(r, 10));

test("simulated rate limit: switched to team-make, resumed once, the parent gets the note; a second limit is honest", async () => {
  const { fb, flag, lines } = setup();
  fb.markStarted("th1");
  const rows = [row({ state: "failed", failure: fail() })];
  const { t3, sent, fire } = fakeT3(rows);
  const { adapter } = withFallback(t3, fb, (...a) => lines.push(a.join(" ")));
  fire();
  await tick();
  assert.equal(readFileSync(flag, "utf8").trim(), "team-make");
  assert.deepEqual(sent, [{ native: "th1", text: RESUME_TEXT }]);
  assert.match(RESUME_TEXT, /git status/);
  // While still failed in the same run, and once running: the note for the parent, not "hängt fest".
  assert.match((await adapter.list())[0].fallback!.text, /auf team-make umgestellt/);
  rows[0] = row({ state: "running" });
  assert.ok((await adapter.list())[0].fallback);
  // More list changes: no second resume.
  fire();
  fire();
  await tick();
  assert.equal(sent.length, 1);
  // team-make at the limit too (a later run): no resume, no note, so Jeff reports it as stuck.
  rows[0] = row({ state: "failed", failure: fail({ run: "r2", runStartedAt: Date.now() + 1000 }) });
  fire();
  await tick();
  assert.equal(sent.length, 1);
  assert.equal((await adapter.list())[0].fallback, undefined);
  const log = lines.join("\n");
  assert.match(log, /team-immo → team-make th1/);
  assert.match(log, /kein automatischer Neustart th1 .* schon einmal automatisch fortgesetzt/);
  assert.doesNotMatch(log, /sk-ant|token/i);
});
