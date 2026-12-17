// server/notify/index.ts: the first Eingang report only learns, old items are not news, presence and badge.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-notify-"));
const { onItems, setPresence, openInFront, badgeCount, onSession, notifier } = await import("./index.ts");

test("items: first report is a baseline, then new and fresh ones are queued once", () => {
  const now = Date.now();
  assert.equal(onItems([{ id: "mail:a", title: "A", since: now }], now), 0);
  assert.equal(onItems([{ id: "mail:a", title: "A", since: now }, { id: "mail:b", title: "B", since: now }], now), 1);
  assert.equal(onItems([{ id: "mail:b", title: "B", since: now }], now), 0);
  // An item that is already an hour old when Jeff first sees it is not news.
  assert.equal(onItems([{ id: "mail:old", title: "Old", since: now - 3_600_000 }], now), 0);
  notifier.flush();
});

test("presence: a session open in front is not notified; the newest reported count is the badge", () => {
  const now = Date.now();
  setPresence("mac", { fg: true, session: "hermes~x", need: 4 }, now);
  assert.equal(openInFront("hermes~x", now), true);
  assert.equal(openInFront("hermes~y", now), false);
  assert.equal(openInFront("hermes~x", now + 4 * 60_000), false, "stale presence");
  assert.equal(badgeCount(now), 4);
  setPresence("iphone", { fg: false, session: null, need: 2 }, now + 1);
  assert.equal(badgeCount(now + 2), 2);
  assert.equal(openInFront("hermes~x", now), true, "the Mac still has it open");
});

test("a session state from long ago is remembered, not told", () => {
  const now = Date.now();
  const s = { id: "hermes~old", harness: "hermes", native: "old", area: null, title: "Alt", state: "waiting" as const, stateAt: now - 3_600_000, createdAt: 0, updatedAt: now };
  onSession(s, now);
  assert.equal(notifier.offer({ id: `need:hermes~old:${now - 3_600_000}`, kind: "need", title: "", body: "", target: { session: "hermes~old" }, at: 0 }), "dup");
});
