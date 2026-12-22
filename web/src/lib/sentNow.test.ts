import { test } from "node:test";
import assert from "node:assert/strict";
import { SENT_WAIT, stillSending } from "./sentNow.ts";

const NOW = 1_800_000_000_000;
const sent = (p: object = {}) => ({ msg: { role: "user" }, text: "Kannst du das prüfen?", at: NOW - 1000, users: 3, ...p });

test("missing from the stored history: kept (by the count)", () => {
  assert.equal(stillSending(sent(), { users: 3, texts: ["a", "b", "c"] }, NOW), true);
});

test("stored: not kept, so it never shows twice", () => {
  assert.equal(stillSending(sent(), { users: 4, texts: ["a", "b", "c", "Kannst du das prüfen?"] }, NOW), false);
});

test("with attachments the stored text differs: the count decides, the words alone do not double it", () => {
  const s = sent({ text: "Schau dir das Bild an" });
  assert.equal(stillSending(s, { users: 4, texts: ["a", "![bild](/x.png)\n\nSchau dir das Bild an\n\n@file:/tmp/a.pdf"] }, NOW), false, "stored with the picture");
  assert.equal(stillSending(s, { users: 4, texts: ["a", "b", "c", "ein ganz anderer Text"] }, NOW), false, "count moved on");
  assert.equal(stillSending(s, { users: 3, texts: ["a", "b", "c"] }, NOW), true);
  assert.equal(stillSending(sent({ text: "", users: 3 }), { users: 4, texts: ["(Anhang)"] }, NOW), false, "attachment only, stored");
});

test("count unknown: by its words; past the wait never", () => {
  assert.equal(stillSending(sent({ users: undefined }), { users: 9, texts: ["x"] }, NOW), true);
  assert.equal(stillSending(sent({ users: undefined, text: "" }), { users: 9, texts: ["x"] }, NOW), false);
  assert.equal(stillSending(sent({ at: NOW - SENT_WAIT }), { users: 0, texts: [] }, NOW), false);
});
