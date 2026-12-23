import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { newest, parseAccountProcs, parseLimitLine } from "./usage.ts";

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
