import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRESH, merge, newest, parseAccountProcs, parseLimitHeaders, parseLimitLine, PROBE_EVERY, usageReader } from "./usage.ts";

const S = "11111111-2222-3333-4444-555555555555";
const line = (at: string, windows: unknown, session = S) =>
  `[${at}] NTIVE: ${JSON.stringify({ provider: "claudeAgent", event: { payload: { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: windows }, session_id: session } } })}`;

test("a limit event: shares become percent, epoch seconds become ms", () => {
  const r = parseLimitLine(line("2026-12-23T07:47:08.554Z", { five_hour: { utilization: 0.37, resetsAt: 1798021800 }, seven_day: { utilization: 1, resetsAt: 1798322400 } }))!;
  assert.equal(r.at, Date.parse("2026-12-23T07:47:08.554Z"));
  assert.deepEqual(r.session, { used: 37, resetsAt: 1798021800_000 });
  assert.equal(r.week!.used, 100, "a share of 1 is 100 %, not 1 %");
  assert.equal(parseLimitLine(line("2026-12-23T07:47:08Z", { five_hour: { utilization: 0 } }))!.session!.used, 0);
});

test("a missing window stays missing, a cut or other line is nothing", () => {
  const r = parseLimitLine(line("2026-12-23T07:47:08Z", { seven_day: { utilization: 0.5, resetsAt: 1798322400 } }))!;
  assert.equal(r.session, null);
  assert.equal(parseLimitLine(line("2026-12-23T07:47:08Z", {})), null);
  assert.equal(parseLimitLine(line("2026-12-23T07:47:08Z", undefined)), null);
  assert.equal(parseLimitLine(line("2026-12-23T07:47:08Z", { five_hour: { utilization: 0.5 } }).slice(60)), null);
  assert.equal(parseLimitLine("[2026-12-23T07:47:08Z] NTIVE: {}"), null);
});

test("the account is the running process's token, only for events since its start", () => {
  const hashes = new Map([[createHash("sha256").update("tok-a").digest("hex"), "team-immo"], [createHash("sha256").update("tok-b").digest("hex"), "team-make"]]);
  const other = S.replace("1111", "9999");
  const ps = [
    `Wed Dec 23 09:24:03 2026     claude --verbose --resume=${S} CLAUDE_CODE_OAUTH_TOKEN=tok-b HOME=/x`,
    `Wed Dec  2 09:24:03 2026     claude --session-id=${other} CLAUDE_CODE_OAUTH_TOKEN=tok-unknown`,
    `Wed Dec 23 09:24:03 2026     /bin/sh -c claude --resume=${S} CLAUDE_CODE_OAUTH_TOKEN=tok-a`,
  ].join("\n");
  const procs = parseAccountProcs(ps, hashes);
  assert.deepEqual(procs.map((p) => [p.session, p.account]), [[S, "team-make"]]);
  const start = procs[0].started;
  const e = (at: number, used: number, id = S) => ({ id, at, session: { used, resetsAt: null }, week: null });
  // before the switch to team-make the same session ran on team-immo: not attributed
  assert.deepEqual(newest([e(start - 1000, 99)], procs), {});
  assert.equal(newest([e(start + 1000, 10), e(start + 5000, 12), e(start + 2000, 11), e(start + 9000, 50, other)], procs)["team-make"].session!.used, 12);
});

// ---- asking an account itself, with answers made up here: nothing goes out ----
const T0 = Date.parse("2026-12-23T09:00:00Z");
const TOKENS: Record<string, string> = { "team-immo": "tok-secret-immo", "team-make": "tok-secret-make", max20: "tok-secret-max20", archisell: "tok-secret-archisell" };
const limits = (five: string, week: string, reset = T0 + 3 * 3600_000) => ({
  "anthropic-ratelimit-unified-5h-utilization": five,
  "anthropic-ratelimit-unified-5h-reset": String(reset / 1000),
  "anthropic-ratelimit-unified-7d-utilization": week,
  "anthropic-ratelimit-unified-7d-reset": String((T0 + 72 * 3600_000) / 1000),
});
const answer = (status: number, headers: Record<string, string> = {}) => async () => new Response("{}", { status, headers });

function setup(t: { after(f: () => void): void }, reply: (init: RequestInit) => Promise<Response>) {
  const home = mkdtempSync(join(tmpdir(), "jeff-usage-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".config/claude-tokens"), { recursive: true });
  mkdirSync(join(home, ".t3/userdata/logs/provider"), { recursive: true });
  for (const [a, tok] of Object.entries(TOKENS)) writeFileSync(join(home, ".config/claude-tokens", a), tok + "\n");
  const x = { home, now: T0, asked: [] as string[], bodies: [] as any[], logs: [] as string[], argv: [] as string[], ps: "", reply, read: null as unknown as ReturnType<typeof usageReader> };
  x.read = usageReader({
    home,
    now: () => x.now,
    timeout: 50,
    log: (...a) => x.logs.push(a.map(String).join(" ")),
    run: async (bin, args) => (x.argv.push([bin, ...args].join(" ")), x.ps),
    fetch: (async (url: string, init: RequestInit) => {
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      const tok = new Headers(init.headers).get("authorization")!.replace("Bearer ", "");
      x.asked.push(Object.keys(TOKENS).find((a) => TOKENS[a] === tok) ?? "?");
      x.bodies.push(JSON.parse(String(init.body)));
      return x.reply(init);
    }) as typeof fetch,
  });
  return x;
}

test("200: both windows from the headers, only the two accounts, the smallest request", async (t) => {
  const x = setup(t, answer(200, limits("0.14", "0.12")));
  const r = await x.read();
  assert.deepEqual(r["team-make"], { at: T0, session: { used: 14.000000000000002, resetsAt: T0 + 3 * 3600_000 }, week: { used: 12, resetsAt: T0 + 72 * 3600_000 } });
  assert.deepEqual(x.asked.sort(), ["team-immo", "team-make"], "never max20 or archisell");
  assert.deepEqual(x.bodies[0], { model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "hi" }] });
});

test("429 at the limit still says the numbers; without headers it says nothing", async (t) => {
  const x = setup(t, answer(429, limits("1.02", "0.9")));
  const r = await x.read();
  assert.equal(r["team-make"].session!.used, 100);
  assert.equal(r["team-make"].week!.used, 90);
  assert.deepEqual(await setup(t, answer(429)).read(), {});
});

test("missing or empty headers are missing, 0 is a number", () => {
  assert.equal(parseLimitHeaders(new Headers(), T0), null);
  assert.equal(parseLimitHeaders(new Headers(limits("", " ")), T0), null);
  assert.equal(parseLimitHeaders(new Headers(limits("x", "-1")), T0), null);
  const r = parseLimitHeaders(new Headers({ "anthropic-ratelimit-unified-5h-utilization": "0" }), T0)!;
  assert.deepEqual(r, { at: T0, session: { used: 0, resetsAt: null }, week: null });
});

const failures: Record<string, (init: RequestInit) => Promise<Response>> = {
  "200 without headers": answer(200),
  "401": answer(401, limits("0.5", "0.5")),
  "403": answer(403, limits("0.5", "0.5")),
  "network error": async () => { throw new TypeError(`fetch failed: Bearer ${TOKENS["team-make"]}`); },
  timeout: (init) => new Promise((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason))),
};
for (const [name, reply] of Object.entries(failures))
  test(`${name}: no number, and not asked again for 10 minutes`, async (t) => {
    const alive = setInterval(() => {}, 20); // AbortSignal.timeout alone does not keep the process up
    t.after(() => clearInterval(alive));
    const x = setup(t, reply);
    assert.deepEqual(await x.read(), {});
    assert.equal(x.asked.length, 2);
    x.now += PROBE_EVERY - 1;
    await x.read();
    assert.equal(x.asked.length, 2);
    x.now += 1;
    x.reply = answer(200, limits("0.2", "0.3"));
    assert.equal((await x.read())["team-make"].session!.used, 20);
    assert.equal(x.asked.length, 4);
  });

test("a failed question keeps the last number with its own time", async (t) => {
  const x = setup(t, answer(200, limits("0.2", "0.3")));
  await x.read();
  x.now += PROBE_EVERY;
  x.reply = answer(401);
  assert.equal((await x.read())["team-make"].at, T0);
});

test("a passed reset is no current number, but the 10 minutes hold", async (t) => {
  const x = setup(t, answer(200, limits("0.9", "0.3", T0 + 60_000)));
  await x.read();
  x.now += 2 * 60_000;
  await x.read();
  assert.equal(x.asked.length, 2);
});

test("calls at the same time share one question per account; reading alone never repeats", async (t) => {
  const x = setup(t, async () => (await new Promise((ok) => setTimeout(ok, 10)), answer(200, limits("0.2", "0.3"))()));
  const all = await Promise.all([x.read(), x.read(), x.read()]);
  assert.equal(x.asked.length, 2);
  assert.equal(all[2]["team-immo"].week!.used, 30);
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(x.asked.length, 2, "no timer of its own");
});

test("a session's number younger than 10 minutes: that account is not asked; the newer number wins", async (t) => {
  const x = setup(t, answer(200, limits("0.5", "0.6")));
  const log = (at: number, five: number) => writeFileSync(join(x.home, ".t3/userdata/logs/provider/events.a.log"), line(new Date(at).toISOString(), { five_hour: { utilization: five }, seven_day: { utilization: 0.4 } }));
  x.ps = `Wed Dec  2 09:24:03 2026     claude --resume=${S} CLAUDE_CODE_OAUTH_TOKEN=${TOKENS["team-make"]}`;
  log(T0 - FRESH + 1, 0.3);
  assert.equal((await x.read())["team-make"].session!.used, 30);
  assert.deepEqual(x.asked, ["team-immo"]);
  x.now += 1; // now it is 10 minutes old
  assert.equal((await x.read())["team-make"].session!.used, 50);
  assert.deepEqual(x.asked, ["team-immo", "team-make"]);
  log(x.now + 1000, 0.55);
  x.now += 2000;
  assert.equal(Math.round((await x.read())["team-make"].session!.used), 55, "the session spoke later than the answer");
});

test("sessions that cannot be read do not stop the question", async (t) => {
  const x = setup(t, answer(200, limits("0.2", "0.3")));
  rmSync(join(x.home, ".t3"), { recursive: true });
  assert.equal((await x.read())["team-make"].week!.used, 30);
});

test("per window the newer number wins; an answer without one window does not drop it", () => {
  const w = (used: number) => ({ used, resetsAt: null });
  const a = { at: 1, session: w(10), week: w(20) };
  const b = { at: 5, session: null, week: w(21) };
  const both = { at: 5, session: { ...w(10), at: 1 }, week: w(21) };
  assert.deepEqual(merge(a, b), both);
  assert.deepEqual(merge(b, a), both);
  assert.deepEqual(merge(both, { at: 3, session: w(12), week: w(1) }), { at: 5, session: { ...w(12), at: 3 }, week: w(21) });
});

test("the token appears in no log, result, argument or console output", async (t) => {
  const out: string[] = [];
  for (const k of ["log", "warn", "error", "info"] as const) t.mock.method(console, k, (...a: unknown[]) => out.push(a.map(String).join(" ")));
  for (const reply of [answer(200, limits("0.1", "0.1")), answer(429), ...Object.values(failures)]) {
    const x = setup(t, reply);
    const alive = setInterval(() => {}, 20);
    out.push(JSON.stringify(await x.read()), ...x.logs, ...x.argv, JSON.stringify(x.bodies));
    clearInterval(alive);
    assert.ok(x.logs.length >= 2);
  }
  assert.ok(!/tok-secret|Bearer/.test(out.join("\n")));
});
