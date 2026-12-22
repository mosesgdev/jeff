// Done Eingang marks stay done while the item's id is the same (lib/eingangDone.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyStatePatch, doneOld, DONE_SHOW_MS, settleDone, type Mark } from "./eingangDone.ts";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const snap = { id: "mail:box:t1", title: "Frage zum Angebot", body: { k: "mail" } };
const full = (at: number): Mark => ({ done: { kind: "done", at: "09:12" }, doneAt: at, snap, text: "Entwurf", lines: ["a"], opt: 1, thumb: "up", fx: { msgs: [], ch: [] } });

/** What the page shows for a source item, given its mark: the rule of web/src/ui/index.tsx and Eingang.tsx. */
const shown = (m: Mark | undefined, now = NOW) => (doneOld(m, now) ? "hidden" : m?.done ? "erledigt" : "offen");

test("done three days ago and the source still delivers the id: stays away, also after loading again", () => {
  const items = { "mail:box:t1": full(NOW - 3 * DAY) };
  const once = settleDone(items, NOW);
  assert.deepEqual(once.changed, ["mail:box:t1"]);
  assert.equal(shown(once.items["mail:box:t1"]), "hidden");
  // the next page start: nothing more to do, still away
  const twice = settleDone(once.items, NOW + DAY);
  assert.deepEqual(twice.changed, []);
  assert.equal(shown(twice.items["mail:box:t1"], NOW + DAY), "hidden");
  assert.ok("mail:box:t1" in twice.items);
});

test("the tombstone keeps done, doneAt and lastSession, nothing else (no snap)", () => {
  const { items } = settleDone({ a: { ...full(NOW - 3 * DAY), lastSession: "s1" } }, NOW);
  assert.deepEqual(items.a, { done: { kind: "done", at: "09:12" }, doneAt: NOW - 3 * DAY, lastSession: "s1" });
  assert.equal((items.a as Mark).snap, undefined);
});

test("a new message is a new id: it shows as open", () => {
  const { items } = settleDone({ "wa:chat:m1": full(NOW - 3 * DAY) }, NOW);
  assert.equal(shown(items["wa:chat:m2"]), "offen");
});

test("recently done: unchanged and listed under Erledigt", () => {
  const m = full(NOW - DAY);
  const { items, changed } = settleDone({ a: m }, NOW);
  assert.deepEqual(changed, []);
  assert.equal(items.a, m);
  assert.equal(shown(items.a), "erledigt");
});

test("Erledigt shows only the last two days", () => {
  assert.equal(shown(full(NOW - DONE_SHOW_MS + 1000)), "erledigt");
  assert.equal(shown(full(NOW - DONE_SHOW_MS - 1000)), "hidden");
});

test("reopen (done taken away) brings it back", () => {
  const { items } = settleDone({ a: full(NOW - 3 * DAY) }, NOW);
  const reopened = { ...items.a, done: undefined };
  assert.equal(shown(reopened), "offen");
});

test("undo (the earlier state, or nothing) brings it back", () => {
  assert.equal(shown({}), "offen");
  assert.equal(shown(undefined), "offen");
});

test("items with work stay untouched", () => {
  const m = { ...full(NOW - 5 * DAY), work: { session: "s2", title: "x", t0: 0 } };
  const { items, changed } = settleDone({ a: m }, NOW);
  assert.deepEqual(changed, []);
  assert.equal(items.a, m);
  assert.equal(shown(items.a), "erledigt");
});

test("old marks without doneAt are done, not open", () => {
  const m: Mark = { done: { kind: "done", at: "08:00" }, snap };
  assert.equal(shown(m), "hidden");
  const { items, changed } = settleDone({ "in:resend:x": m }, NOW);
  assert.deepEqual(changed, ["in:resend:x"]);
  assert.deepEqual(items["in:resend:x"], { done: { kind: "done", at: "08:00" } });
});

test("not done: untouched", () => {
  const m: Mark = { later: NOW - 3 * DAY, text: "x" };
  assert.equal(settleDone({ a: m }, NOW).items.a, m);
});

test("server: an old client's null for an old done mark keeps a tombstone for every device", () => {
  const items: Record<string, Mark> = { a: full(NOW - 3 * DAY), b: { done: { kind: "done", at: "1" } } };
  const out = applyStatePatch(items, { a: null, b: null }, NOW);
  assert.deepEqual(items.a, { done: { kind: "done", at: "09:12" }, doneAt: NOW - 3 * DAY });
  assert.deepEqual(items.b, { done: { kind: "done", at: "1" } });
  assert.deepEqual(out, { a: items.a, b: items.b });
});

test("server: undo and reopen still remove a recent mark with null", () => {
  const items: Record<string, Mark> = { a: full(NOW - 1000), c: { later: NOW + DAY } };
  const out = applyStatePatch(items, { a: null, c: null, d: null }, NOW);
  assert.deepEqual(items, {});
  assert.deepEqual(out, { a: null, c: null, d: null });
});

test("server: a value replaces the mark (reopen, a new done)", () => {
  const items: Record<string, Mark> = { a: { done: { kind: "done", at: "1" } } };
  applyStatePatch(items, { a: { opt: null } }, NOW);
  assert.deepEqual(items.a, { opt: null });
});
