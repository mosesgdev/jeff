// server/calendar against a fake Composio CLI (fake-composio.mjs, an in-memory Google Calendar): reading a range, create /
// change / move / delete with etag checks and readback, the guest rule, no invitations, Meet only when asked, suggestions,
// project links, and Hermes routines with their switch (a fake Hermes home). Nothing reaches Google or Hermes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "jeff-cal-"));
process.env.JEFF_DATA = dir;
process.env.JEFF_CONFIG = join(dir, "jeff.json");
process.env.COMPOSIO_BIN = join(import.meta.dirname, "fake-composio.mjs");
chmodSync(process.env.COMPOSIO_BIN, 0o755);
process.env.CAL_FAKE_STATE = join(dir, "google.json");
process.env.CAL_FAKE_LOG = join(dir, "writes.log");
process.env.HERMES_ROOT = join(dir, "hermes");
process.env.JEFF_VAULTS = join(dir, "vaults");
writeFileSync(process.env.JEFF_CONFIG, JSON.stringify({ user: { name: "A" }, agent: { name: "Jeff" }, mail: {}, areas: [{ id: "immo", label: "Immo" }], calendar: { calendars: [{ id: "primary", area: "immo" }, { id: "feiertage@group", area: null }] } }));

const day = new Date();
day.setHours(0, 0, 0, 0);
const at = (h: number, d = 0) => day.getTime() + d * 864e5 + h * 3_600_000;
const g = (ms: number) => ({ dateTime: new Date(ms).toISOString() });
const me = { email: "alex@example.com", self: true, organizer: true, responseStatus: "accepted" };
const ev = (id: string, summary: string, s: number, e: number, extra: any = {}) => ({ id, summary, status: "confirmed", etag: `"e-${id}-1"`, updated: new Date().toISOString(), organizer: { email: me.email, self: true }, creator: { email: me.email, self: true }, start: g(s), end: g(e), ...extra });
writeFileSync(
  process.env.CAL_FAKE_STATE,
  JSON.stringify({
    seq: 1,
    calendars: [
      { id: "alex@example.com", summary: "alex@example.com", primary: true, accessRole: "owner", backgroundColor: "#5f8f6b" },
      { id: "feiertage@group", summary: "Feiertage", accessRole: "reader", backgroundColor: "#999" },
    ],
    events: {
      "alex@example.com": [
        ev("solo000001", "Deep Work", at(8), at(10)),
        ev("team000001", "Weekly", at(11), at(12), { attendees: [me, { email: "n@example.com", responseStatus: "accepted" }] }),
        ev("invite0001", "Fremde Einladung", at(15), at(16), { organizer: { email: "x@example.com" }, creator: { email: "x@example.com" }, attendees: [{ ...me, organizer: false }, { email: "x@example.com", organizer: true }] }),
        ev("declined01", "Abgesagt", at(17), at(18), { attendees: [{ ...me, responseStatus: "declined" }] }),
      ],
      "feiertage@group": [{ ...ev("holiday001", "Feiertag", 0, 0), start: { date: new Date(at(12)).toLocaleDateString("sv") }, end: { date: new Date(at(36)).toLocaleDateString("sv") } }],
    },
  }),
);
// a fake Hermes home with one job per profile
const job = (id: string, name: string, expr: string, enabled: boolean) => ({ id, name, enabled, state: enabled ? "scheduled" : "paused", schedule: { kind: "cron", expr }, schedule_display: expr, next_run_at: enabled ? new Date(at(30)).toISOString() : null, last_run_at: null, last_status: null });
mkdirSync(join(dir, "hermes", "cron"), { recursive: true });
mkdirSync(join(dir, "hermes", "profiles", "immo", "cron"), { recursive: true });
writeFileSync(join(dir, "hermes", "cron", "jobs.json"), JSON.stringify({ jobs: [job("brief01", "Daily Brief", "30 7 * * *", true)] }));
writeFileSync(join(dir, "hermes", "profiles", "immo", "cron", "jobs.json"), JSON.stringify({ jobs: [job("leads01", "Leads", "0 9 * * 1-5", false)] }));
mkdirSync(join(dir, "vaults", "mosesgdev", "projekte", "immo", "manychat"), { recursive: true });
writeFileSync(join(dir, "vaults", "mosesgdev", "projekte", "immo", "manychat", "context.md"), "# ManyChat Clone\n");

const cal = await import("./index.ts");
const routines = await import("./routines.ts");
const map = await import("./map.ts");
const writes = () => (existsSync(process.env.CAL_FAKE_LOG!) ? readFileSync(process.env.CAL_FAKE_LOG!, "utf8").trim().split("\n").filter(Boolean) : []);

// The routes through a tiny in-process call (the handlers only need method, path, query and body).
const { dispatch } = await import("../core/http.ts");
cal.calendarRoutes();
async function call(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const { PassThrough } = await import("node:stream");
  const req = Object.assign(new PassThrough(), { method, url: path, headers: {} }) as any;
  let status = 0, text = "";
  const res = { headersSent: false, req, writeHead(s: number) { status = s; this.headersSent = true; }, setHeader() {}, end(t?: string) { text = t ?? ""; }, destroyed: false } as any;
  const done = dispatch(req, res);
  req.end(body === undefined ? "" : JSON.stringify(body));
  await done;
  await new Promise((r) => setTimeout(r, 5));
  return { status, data: text ? JSON.parse(text) : null };
}
const range = `from=${at(0)}&to=${at(48)}`;
const find = async (title: string) => (await call("GET", `/api/calendar/events?${range}`)).data.events.find((e: any) => e.title === title);

test("a range: calendars with role and Bereich, events mapped, declined left out, routines from every profile", async () => {
  const { status, data } = await call("GET", `/api/calendar/events?${range}`);
  assert.equal(status, 200);
  assert.deepEqual(data.calendars.map((c: any) => [c.id, c.role, c.area, c.name]), [["primary", "owner", "immo", "alex@example.com"], ["feiertage@group", "reader", null, "Feiertage"]]);
  const titles = data.events.map((e: any) => e.title);
  assert.ok(titles.includes("Deep Work") && titles.includes("Feiertag") && !titles.includes("Abgesagt"));
  const inv = data.events.find((e: any) => e.title === "Fremde Einladung");
  assert.equal(inv.canEdit, false);
  assert.equal(inv.readOnlyReason, "guest");
  assert.equal(data.events.find((e: any) => e.title === "Feiertag").readOnlyReason, "calendar");
  assert.equal(data.events.find((e: any) => e.title === "Deep Work").area, "immo");
  assert.deepEqual(data.routineJobs.map((j: any) => [j.key, j.state]).sort(), [["default/brief01", "ok"], ["immo/leads01", "paused"]]);
  assert.ok(data.routines.some((r: any) => r.routineKey === "default/brief01"));
  assert.equal(writes().length, 0, "reading writes nothing");
});

test("create: a fixed id, sendUpdates none, no guests, no Meet unasked, read back", async () => {
  const input = { title: "Steuer", start: at(13), end: at(14), location: "Büro" };
  const a = await call("POST", "/api/calendar/events", { clientId: "client-0001", calendarId: "primary", input });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.event.title, "Steuer");
  assert.equal(a.data.readback, "ok");
  const w = writes();
  assert.equal(w.length, 1);
  assert.match(w[0], /^POST .*sendUpdates=none/);
  assert.ok(!/"conferenceData"|"attendees"/.test(w[0]), "no Meet, no guests");
  // the same request again (a retry): no second event
  const b = await call("POST", "/api/calendar/events", { clientId: "client-0001", calendarId: "primary", input });
  assert.equal(b.data.event.key, a.data.event.key);
  assert.equal(writes().length, 1);
  // guests are refused outright
  const c = await call("POST", "/api/calendar/events", { clientId: "client-0002", calendarId: "primary", input: { ...input, attendees: ["x@example.com"] } });
  assert.equal(c.status, 400);
  // Meet only when ticked
  const d = await call("POST", "/api/calendar/events", { clientId: "client-0003", calendarId: "primary", input: { ...input, title: "Call", meet: true } });
  assert.ok(d.data.event.meetLink);
  // a read-only calendar is refused
  const e = await call("POST", "/api/calendar/events", { clientId: "client-0004", calendarId: "feiertage@group", input });
  assert.equal(e.status, 403);
});

test("change and move: etag checked (409 with Google's version), times only for a move, read back", async () => {
  const e = await find("Deep Work");
  const moved = await call("PATCH", "/api/calendar/events", { key: e.key, baseEtag: e.etag, input: { start: at(9), end: at(11) } });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.event.start, at(9));
  const last = writes().at(-1)!;
  assert.match(last, /^PATCH .*sendUpdates=none/);
  assert.ok(/"start"/.test(last) && !/summary/.test(last), "a move sends the times only");
  // the old etag is stale now: conflict with the current version
  const stale = await call("PATCH", "/api/calendar/events", { key: e.key, baseEtag: e.etag, input: { title: "X" } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.current.start, at(9));
  const n = writes().length;
  // an invitation from someone else stays read-only
  const inv = await find("Fremde Einladung");
  assert.equal((await call("PATCH", "/api/calendar/events", { key: inv.key, baseEtag: inv.etag, input: { title: "X" } })).status, 403);
  assert.equal(writes().length, n);
});

test("an event with guests changes only after Alex confirmed", async () => {
  const e = await find("Weekly");
  const first = await call("PATCH", "/api/calendar/events", { key: e.key, baseEtag: e.etag, input: { start: at(12), end: at(13) } });
  assert.equal(first.status, 428);
  assert.equal(first.data.needConfirm, "guests");
  assert.ok(!writes().some((w) => w.includes("team000001")), "nothing written before the confirmation");
  const ok = await call("PATCH", "/api/calendar/events", { key: e.key, baseEtag: e.etag, input: { start: at(12), end: at(13) }, confirmGuests: true });
  assert.equal(ok.status, 200);
  assert.match(writes().at(-1)!, /team000001\?sendUpdates=none/);
});

test("delete: etag checked, read back, gone is fine", async () => {
  const e = await find("Steuer");
  const r = await call("DELETE", "/api/calendar/events", { key: e.key, baseEtag: e.etag });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.alreadyGone, false);
  assert.match(writes().at(-1)!, /^DELETE .*sendUpdates=none/);
  assert.equal(await find("Steuer"), undefined);
  const again = await call("DELETE", "/api/calendar/events", { key: e.key, baseEtag: e.etag });
  assert.equal(again.data.alreadyGone, true);
  // the change feed carries the tombstone
  const ch = await call("GET", `/api/calendar/changes?since=${Date.now() - 60_000}&${range}`);
  assert.ok(ch.data.changes.some((c: any) => c.key === e.key && c.status === "cancelled"));
});

test("suggestions: stored, nothing written until approved; approve creates once", async () => {
  const n = writes().length;
  const p = await cal.propose({ agent: "Jeff", input: { title: "Vorschlag", start: at(30), end: at(31) }, reason: "Frist" });
  assert.equal(writes().length, n);
  assert.equal((await call("GET", `/api/calendar/events?${range}`)).data.proposals.length, 1);
  const r = await call("POST", "/api/calendar/proposals/decide", { id: p.id, decision: "approve" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(writes().length, n + 1);
  assert.equal((await call("POST", "/api/calendar/proposals/decide", { id: p.id, decision: "approve" })).status, 404);
  const q = await cal.propose({ agent: "Jeff", input: { title: "Nein", start: at(32), end: at(33) }, reason: "" });
  await call("POST", "/api/calendar/proposals/decide", { id: q.id, decision: "reject" });
  assert.equal(writes().length, n + 1);
});

test("project: assigned to the series of a recurring event, only existing projects", async () => {
  const e = await find("Deep Work");
  assert.equal((await call("POST", "/api/calendar/project", { key: e.key, project: "immo/nope" })).status, 404);
  assert.equal((await call("POST", "/api/calendar/project", { key: e.key, project: "immo/manychat" })).status, 200);
  assert.equal((await find("Deep Work")).project, "immo/manychat");
  await call("POST", "/api/calendar/project", { key: e.key, project: null });
  assert.equal((await find("Deep Work")).project, null);
});

test("routines: the switch goes through Hermes for that profile and is read back", async () => {
  const seen: string[] = [];
  routines.setRunCron(async (profile, verb, id) => {
    seen.push(`${profile} ${verb} ${id}`);
    const f = join(dir, "hermes", "profiles", profile, "cron", "jobs.json");
    const d = JSON.parse(readFileSync(f, "utf8"));
    d.jobs[0].enabled = verb === "resume";
    d.jobs[0].state = verb === "resume" ? "scheduled" : "paused";
    writeFileSync(f, JSON.stringify(d));
  });
  const r = await call("POST", "/api/calendar/routine", { key: "immo/leads01", enabled: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(seen, ["immo resume leads01"]);
  assert.equal(r.data.routine.enabled, true);
  assert.equal(r.data.readback, "ok");
  assert.equal((await call("POST", "/api/calendar/routine", { key: "immo/../x", enabled: true })).status, 400);
});

test("map: the Google body for an all-day event and Berlin times", () => {
  const b = map.toGoogleBody({ start: at(0), end: at(24), allDay: true }, null, "r") as any;
  assert.equal(b.start.date, new Date(at(0)).toLocaleDateString("sv"));
  assert.equal(b.end.date, new Date(at(24)).toLocaleDateString("sv"));
  assert.equal(map.validateInput({ title: "x", start: 2, end: 1 }, true), "Das Ende liegt vor dem Beginn.");
});
