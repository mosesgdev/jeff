import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNTS, parseCodex, parseReading, resetPassed, STALE_MS, view } from "./model.ts";

const NOW = Date.parse("2026-12-23T09:00:00Z");
const H = 3600_000;
const read = (s: number | null, w: number | null, at = NOW - 60_000, reset = NOW + H) => ({ at, session: s == null ? null : { used: s, resetsAt: reset }, week: w == null ? null : { used: w, resetsAt: NOW + 48 * H } });
const win = (r: ReturnType<typeof read> | undefined, now = NOW) => view({ "team-immo": r }, now)[0].windows;

test("three accounts, Codex with the week only, no max20", () => {
  assert.deepEqual(view({}, NOW).map((a) => [a.label, a.windows.map((w) => w.kind).join()]), [["team-immo", "session,week"], ["team-make", "session,week"], ["Codex", "week"]]);
  assert.ok(!JSON.stringify(ACCOUNTS).includes("max20"));
});

test("0 % and 100 % are numbers, missing is null", () => {
  assert.deepEqual(win(read(0, 100)).map((w) => w.used), [0, 100]);
  assert.deepEqual(win(read(null, 61)).map((w) => w.used), [null, 61]);
  assert.deepEqual(win(undefined).map((w) => [w.used, w.fetchedAt]), [[null, null], [null, null]]);
});

test("too old: not available, never the old number", () => {
  assert.equal(win(read(42, 61, NOW - STALE_MS + 1))[0].used, 42);
  assert.deepEqual(win(read(42, 61, NOW - STALE_MS)).map((w) => w.used), [null, null]);
});

test("a passed reset drops that window only and asks again", () => {
  const r = read(86, 61, NOW - 60_000, NOW - 1);
  assert.deepEqual(win(r).map((w) => w.used), [null, 61]);
  assert.equal(resetPassed(r, NOW), true);
  assert.equal(resetPassed(read(86, 61), NOW), false);
  assert.equal(win(read(86, 61, NOW, NOW + 1000))[0].validUntil, NOW + 1000, "valid until the reset at most");
});

test("Codex: used percent as Hermes gives it", () => {
  const d = { fetched_at: "2026-12-23T08:26:46.108302+00:00", windows: [{ label: "Weekly", used_percent: 28.0, resets_at: "2026-12-26T23:00:49+00:00" }], unavailable_reason: null };
  assert.deepEqual(parseCodex(d), { at: Date.parse("2026-12-23T08:26:46.108Z"), session: null, week: { used: 28, resetsAt: Date.parse("2026-12-26T23:00:49Z") } });
  assert.equal(parseCodex({ ...d, windows: [{ label: "Weekly", used_percent: 0.5 }] })!.week!.used, 0.5, "half a percent stays half a percent");
  assert.equal(parseCodex({ ...d, unavailable_reason: "expired" }), null);
  assert.equal(parseCodex({ ...d, windows: [] }), null);
  assert.equal(parseCodex({ ...d, windows: [{ label: "Weekly", used_percent: null }] }), null);
  assert.equal(parseCodex(null), null);
});

test("the T3 agent's reading is checked", () => {
  assert.deepEqual(parseReading({ at: 1, session: { used: 37, resetsAt: 5 }, week: { used: 300 } }), { at: 1, session: { used: 37, resetsAt: 5 }, week: null });
  assert.equal(parseReading({ session: { used: 3 } }), null);
  assert.equal(parseReading(undefined), null);
});

test("a window said earlier than the reading ages by its own time", () => {
  const r = parseReading({ at: NOW, session: { used: 10, resetsAt: null, at: NOW - STALE_MS }, week: { used: 20, resetsAt: null } })!;
  const [s, w] = win(r as any);
  assert.deepEqual([s.used, w.used, w.validUntil], [null, 20, NOW + STALE_MS]);
});

test("an open launcher: one failed question does not blank the strip", () => {
  // asked every 5 minutes, the agent asks the account after 10 to 15, and 10 to 15 after a failure
  assert.ok(STALE_MS >= 2 * 15 * 60_000);
});
