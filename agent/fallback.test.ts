// Rate-limit fallback (agent/fallback.ts): detection, the 5-h expiry, the one resume per thread, and the
// simulated case end to end over a fake T3 adapter.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Fallback, FALLBACK_MAX_AGE, isRateLimit, MOVED_TEXT, parseReset, PROBE_EVERY, RESUME_TEXT, withFallback, type Failure, type Probe } from "./fallback.ts";
import type { SessionAdapter, SessionEvent, SessionSummary } from "./types.ts";

const T3_429 = { error: "Claude API rate limit reached. Try again later.", cls: "usage_limit", code: "api_error_429" };

function setup(probe?: Probe) {
  const dir = mkdtempSync(join(tmpdir(), "jeff-fallback-"));
  const lines: string[] = [];
  const fb = new Fallback({ flag: join(dir, "flag"), state: join(dir, "state.json"), probe, log: (...a) => lines.push(a.join(" ")) });
  return { dir, flag: join(dir, "flag"), state: join(dir, "state.json"), fb, lines };
}
const fail = (o: Partial<Failure> = {}): Failure => ({ ...T3_429, run: "r1", runStartedAt: Date.now() - 60_000, at: Date.now(), provider: "claude-team-immo", ...o });

test("isRateLimit: T3's class, code or text; other failures are not", () => {
  assert.ok(isRateLimit(T3_429));
  assert.ok(isRateLimit({ error: "Claude API rate limit reached. Try again later." }));
  assert.ok(isRateLimit({ cls: "usage_limit" }));
  assert.ok(isRateLimit({ code: "api_error_429" }));
  assert.ok(isRateLimit({ error: "You've hit your 5-hour limit · resets 3pm (Europe/Vienna)" }));
  assert.ok(isRateLimit({ error: "Claude AI usage limit reached|1766336400" }));
  assert.ok(!isRateLimit({ error: "Claude could not authenticate.", cls: "auth" }));
  assert.ok(!isRateLimit({ error: "API Error: Can't reach the API server (ENOTFOUND)" }));
  assert.ok(!isRateLimit(null));
});

test("a Jeff thread on team-immo's limit: switch, then never a second automatic resume", () => {
  const { fb, flag, state } = setup();
  fb.markStarted("a");
  assert.equal(fb.decide("a", fail()).act, "switch");
  fb.switchOn();
  fb.markRetried("a");
  assert.equal(readFileSync(flag, "utf8").trim(), "team-make");
  // Fails again (a later run, after the switch): team-make is at the limit too; honest, no loop.
  assert.deepEqual(fb.decide("a", fail({ run: "r2", runStartedAt: Date.now() + 1000 })), { act: "none", why: "team-make ebenfalls am Limit", both: true });
  // Even a run that started before the switch: one automatic resume per limit event.
  assert.equal(fb.decide("a", fail({ run: "r2", runStartedAt: Date.now() - 3600_000 })).act, "none");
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
  assert.deepEqual(fb.decide("new", fail({ runStartedAt: Date.now() + 1000 })), { act: "none", why: "team-make ebenfalls am Limit", both: true });
});

test("a switch set to anything else (by hand) is left alone: never max20 from here", () => {
  const { fb, flag } = setup();
  writeFileSync(flag, "max20\n");
  fb.markStarted("a");
  assert.equal(fb.decide("a", fail()).act, "none");
  assert.equal(readFileSync(flag, "utf8").trim(), "max20");
});

test("parseReset: epoch, time of day (next one), date, relative; nothing without one", () => {
  const now = new Date(2026, 11, 21, 13, 10).getTime();
  assert.equal(parseReset("Claude AI usage limit reached|1766336400", now), 1766336400_000);
  assert.equal(parseReset("You've hit your 5-hour limit · resets 3pm (Europe/Vienna)", now), new Date(2026, 11, 21, 15, 0).getTime());
  assert.equal(parseReset("5-hour limit reached ∙ resets at 5:30 PM", now), new Date(2026, 11, 21, 17, 30).getTime());
  assert.equal(parseReset("limit reached, resets 9am", now), new Date(2026, 11, 22, 9, 0).getTime());
  assert.equal(parseReset("weekly limit · resets Dec 24, 8am", now), new Date(2026, 11, 24, 8, 0).getTime());
  assert.equal(parseReset("rate limited, try again in 2 hours", now), now + 2 * 3600_000);
  assert.equal(parseReset("Claude API rate limit reached. Try again later.", now), null);
  assert.equal(parseReset(undefined, now), null);
});

test("back to team-immo at the reset time from the message", () => {
  let now = new Date(2026, 11, 21, 13, 10).getTime();
  const { flag, state } = setup();
  const fb = new Fallback({ flag, state, now: () => now });
  fb.switchOn("You've hit your 5-hour limit · resets 3pm (Europe/Vienna)");
  assert.equal(fb.resetAt, new Date(2026, 11, 21, 15, 0).getTime());
  assert.equal(fb.expire(), false);
  now = new Date(2026, 11, 21, 14, 59).getTime();
  assert.equal(fb.expire(), false);
  assert.ok(existsSync(flag));
  now = new Date(2026, 11, 21, 15, 0).getTime();
  assert.equal(fb.expire(), true);
  assert.ok(!existsSync(flag));
  assert.equal(fb.resetAt, null);
});

test("back to team-immo by the hourly probe when no reset time is known; a still-limited probe may name one", async () => {
  let answer: true | string = "Claude API rate limit reached. Try again later.";
  let calls = 0;
  const { fb, flag, lines } = setup(async () => (calls++, answer));
  fb.switchOn("Claude API rate limit reached. Try again later.");
  assert.equal(fb.resetAt, null);
  // Not yet an hour: no probe.
  assert.equal(await fb.probe(), false);
  assert.equal(calls, 0);
  const t = (Date.now() - PROBE_EVERY - 1000) / 1000;
  utimesSync(flag, t, t);
  assert.equal(await fb.probe(), false);
  assert.equal(calls, 1);
  assert.ok(existsSync(flag));
  // The next probe only after another hour.
  assert.equal(await fb.probe(), false);
  assert.equal(calls, 1);
  // A switch set by hand an hour ago with team-immo free again: the probe removes it.
  const { fb: fb2, flag: flag2, lines: lines2 } = setup(async () => (calls++, true));
  writeFileSync(flag2, "team-make\n");
  utimesSync(flag2, t, t);
  assert.equal(await fb2.probe(), true);
  assert.ok(!existsSync(flag2));
  assert.match(lines2.join("\n"), /zurück auf team-immo \(Probe auf team-immo ok\)/);
  assert.match(lines.join("\n"), /team-immo noch am Limit/);
  void answer;
});

test("a probe answering with a reset time keeps it; the switch then goes at that time without more probes", async () => {
  let now = new Date(2026, 11, 21, 13, 10).getTime();
  let calls = 0;
  const { flag, state } = setup();
  const fb = new Fallback({ flag, state, now: () => now, probe: async () => (calls++, "You've hit your 5-hour limit · resets 4pm") });
  fb.switchOn();
  const t = (now - PROBE_EVERY - 1000) / 1000;
  utimesSync(flag, t, t);
  await fb.probe();
  assert.equal(fb.resetAt, new Date(2026, 11, 21, 16, 0).getTime());
  now += 2 * PROBE_EVERY;
  assert.equal(await fb.probe(), false);
  assert.equal(calls, 1);
  now = new Date(2026, 11, 21, 16, 1).getTime();
  assert.equal(await fb.probe(), true);
  assert.ok(!existsSync(flag));
});

test("a new limit event after switching back allows one more automatic resume", () => {
  const { fb, flag } = setup();
  fb.markStarted("b");
  fb.switchOn();
  fb.markRetried("b");
  const old = (Date.now() - FALLBACK_MAX_AGE - 1000) / 1000;
  utimesSync(flag, old, old);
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
    follow: (_: string, on: (e: SessionEvent) => void) => (on({ type: "snapshot", session: null, items: [{ id: "u1", kind: "user", text: "Auftrag", at: 1 }], live: true }), () => {}),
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
  assert.equal((await adapter.list())[0].fallback!.text, MOVED_TEXT);
  // The session shows the line, on web and iOS (a notice item in its transcript).
  const seen: SessionEvent[] = [];
  const off = adapter.follow("th1", (e) => seen.push(e));
  off();
  const snap = seen[0] as Extract<SessionEvent, { type: "snapshot" }>;
  assert.deepEqual(snap.items.map((x) => (x.kind === "notice" ? x.text : x.kind)), ["user", "Rate-Limit team-immo → auf team-make weiter"]);
  rows[0] = row({ state: "running" });
  assert.ok((await adapter.list())[0].fallback);
  // More list changes: no second resume.
  fire();
  fire();
  await tick();
  assert.equal(sent.length, 1);
  // team-make at the limit too (a later run): no resume, failed with a clear message, so Jeff reports it as stuck.
  rows[0] = row({ state: "failed", failure: fail({ error: "You've hit your 5-hour limit · resets 6pm", run: "r2", runStartedAt: Date.now() + 1000 }) });
  fire();
  await tick();
  assert.equal(sent.length, 1);
  const stuck = (await adapter.list())[0];
  assert.equal(stuck.fallback, undefined);
  assert.equal(stuck.state, "failed");
  assert.match(stuck.failure!.error!, /^beide Konten am Limit, Reset 18:00$/);
  assert.match(stuck.preview!, /beide Konten am Limit/);
  const log = lines.join("\n");
  assert.match(log, /team-immo → team-make th1/);
  assert.match(log, /kein automatischer Neustart th1 .* team-make ebenfalls am Limit beide Konten am Limit/);
  assert.doesNotMatch(log, /sk-ant|token/i);
});
