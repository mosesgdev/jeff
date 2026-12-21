// server/plan: focus blocks written to Google (a fake here), only Jeff's own events changed, Google as the truth,
// and the reminder when a block starts.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "jeff-plan-"));
process.env.JEFF_DATA = dir;
process.env.JEFF_CONFIG = join(dir, "jeff.json");
writeFileSync(process.env.JEFF_CONFIG, JSON.stringify({ user: { name: "A" }, agent: { name: "Jeff" }, areas: [{ id: "immo", label: "Immo" }], calendar: { calendars: [{ id: "primary", area: "immo" }] } }));

const model = await import("./model.ts");
const plan = await import("./index.ts");
const { notifier, eventHolds } = await import("../notify/index.ts");

// A fake Google calendar: events by id, and every call it saw.
const events = new Map<string, any>();
const calls: string[] = [];
let n = 0;
plan.setGoogle({
  get: async (_c, id) => {
    calls.push(`get ${id}`);
    const ev = events.get(id);
    if (!ev) throw Object.assign(new Error("Not Found"), { code: 404 });
    return ev;
  },
  insert: async (_c, body: any) => {
    calls.push("insert");
    const id = `ev${++n}`;
    events.set(id, { ...body, id, htmlLink: `https://calendar.example/${id}` });
    return events.get(id);
  },
  patch: async (_c, id, body: any) => {
    calls.push(`patch ${id} ${Object.keys(body).sort().join(",")}`);
    events.set(id, { ...events.get(id), ...body });
    return events.get(id);
  },
  remove: async (_c, id) => {
    calls.push(`delete ${id}`);
    events.delete(id);
  },
});

const H = 3_600_000;
const t0 = Date.UTC(2026, 11, 22, 8); // Di 22.12., 09:00 Berlin

test("the Google event: no guests, no Meet, popup at the start, marked as Jeff's", () => {
  const b = model.eventBody({ title: "ManyChat", area: "immo", kind: "project", ref: "immo/manychat", s: t0, e: t0 + 1.5 * H, remind: true });
  assert.equal(b.summary, "ManyChat");
  assert.equal((b as any).attendees, undefined);
  assert.equal((b as any).conferenceData, undefined);
  assert.deepEqual(b.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] });
  assert.deepEqual(b.extendedProperties.private, { jeff: "1", area: "immo", kind: "project", ref: "immo/manychat" });
  assert.equal(model.isJeffEvent(b), true);
  assert.equal(model.isJeffEvent({ extendedProperties: { private: { other: "1" } } }), false);
  assert.equal(model.isJeffEvent({}), false);
});

test("spans: at least 15 minutes, at most 12 hours", () => {
  assert.equal(typeof model.checkSpan(t0, t0 + 10 * 60_000), "string");
  assert.equal(typeof model.checkSpan(t0, t0 + 13 * H), "string");
  assert.equal(typeof model.checkSpan(undefined, t0), "string");
  assert.deepEqual(model.checkSpan(t0, t0 + H), { s: t0, e: t0 + H });
});

test("create, move, change the reminder, delete: every step goes to Google", async () => {
  const b = await plan.createBlock({ title: "Fix spacing", area: "immo", kind: "session", ref: "hermes~1", s: t0, e: t0 + 45 * 60_000, remind: true });
  assert.equal(b.id, "ev1");
  assert.equal(events.get("ev1").extendedProperties.private.jeff, "1");
  const moved = await plan.changeBlock("ev1", { s: t0 + H, e: t0 + 2 * H });
  assert.equal(moved.s, t0 + H);
  assert.equal(events.get("ev1").start.dateTime, new Date(t0 + H).toISOString());
  await plan.changeBlock("ev1", { remind: false });
  assert.deepEqual(events.get("ev1").reminders.overrides, []);
  await plan.deleteBlock("ev1");
  assert.equal(events.has("ev1"), false);
  assert.deepEqual(calls, ["insert", "get ev1", "patch ev1 end,start", "get ev1", "patch ev1 reminders", "get ev1", "delete ev1"]);
});

test("a foreign event is never changed or deleted", async () => {
  const b = await plan.createBlock({ title: "Block", area: null, kind: "task", ref: null, s: t0, e: t0 + H, remind: true });
  // Someone replaced the event with one that is not Jeff's (or the id points at a foreign event).
  events.set(b.id, { id: b.id, summary: "Kundentermin", status: "confirmed" });
  calls.length = 0;
  await assert.rejects(plan.changeBlock(b.id, { s: t0 + H, e: t0 + 2 * H }), /fremde/);
  await assert.rejects(plan.deleteBlock(b.id), /fremde/);
  assert.deepEqual(calls, [`get ${b.id}`, `get ${b.id}`], "no patch, no delete");
  events.delete(b.id);
  await assert.rejects(plan.changeBlock(b.id, { remind: false }), /gelöscht/); // gone in Google: the block goes too
});

test("Google is the truth: moved, deleted and unknown Jeff events follow", () => {
  const base = { cal: "primary", area: "immo", kind: "project" as const, ref: "immo/x", remind: true, html: null };
  const blocks = [
    { ...base, id: "a", title: "A", s: t0, e: t0 + H },
    { ...base, id: "b", title: "B", s: t0 + 2 * H, e: t0 + 3 * H },
    { ...base, id: "c", title: "C", s: t0 + 30 * 864e5, e: t0 + 30 * 864e5 + H }, // outside the range: untouched
  ];
  const jeff = { area: "immo", kind: "task", ref: null };
  const seen = [
    { id: "a", title: "A neu", start: new Date(t0 + H).toISOString(), end: new Date(t0 + 2 * H).toISOString(), allDay: false, html: null, jeff },
    { id: "z", title: "Von woanders", start: new Date(t0 + 4 * H).toISOString(), end: new Date(t0 + 5 * H).toISOString(), allDay: false, html: null, jeff },
    { id: "f", title: "Fremd", start: new Date(t0).toISOString(), end: null, allDay: false, html: null, jeff: null },
  ];
  const r = model.syncBlocks(blocks, seen, "primary", t0 - H, t0 + 864e5);
  assert.equal(r.changed, true);
  assert.deepEqual(r.blocks.map((b) => [b.id, b.title, b.s]), [["a", "A neu", t0 + H], ["c", "C", t0 + 30 * 864e5], ["z", "Von woanders", t0 + 4 * H]]);
  assert.equal(model.syncBlocks(r.blocks, seen, "primary", t0 - H, t0 + 864e5).changed, false);
});

test("reminder: once at the start, leading to the session or project", async () => {
  const b = await plan.createBlock({ title: "Fokus", area: "immo", kind: "session", ref: "hermes~9", s: Date.now() - 1000, e: Date.now() + H, remind: true });
  const offered: string[] = [];
  const offer = notifier.offer.bind(notifier);
  notifier.offer = (ev) => (offered.push(`${ev.kind} ${ev.id} ${JSON.stringify(ev.target)} ${ev.title}`), offer(ev));
  assert.equal(plan.remindNow(), 1);
  assert.equal(plan.remindNow(), 0, "told once");
  notifier.offer = offer;
  assert.deepEqual(offered, [`plan plan:${b.id}:${b.s} {"session":"hermes~9"} Fokus`]);
  assert.equal(eventHolds(`plan:${b.id}:${b.s}`), true, "holds while the block runs");
  assert.deepEqual(model.targetOf({ kind: "project", ref: "immo/manychat", area: "immo" }), { view: "bereich:immo/manychat" });
  assert.deepEqual(model.targetOf({ kind: "task", ref: null, area: null }), { view: "kalender" });
  assert.equal(model.dueReminders([{ ...b, remind: false }], Date.now()).length, 0, "switched off");
  assert.equal(model.dueReminders([{ ...b, told: undefined, s: Date.now() - 20 * 60_000 }], Date.now()).length, 0, "too late to tell");
  await plan.deleteBlock(b.id);
  assert.equal(eventHolds(`plan:${b.id}:${b.s}`), false, "deleted: the notice is over");
  notifier.flush();
});
