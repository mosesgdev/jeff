// Steuern on an Eingang card (DESIGN.md "Steuern"): the @Jeff token, Esc never loses text, a new draft replaces
// the old one with undo, an answer without a draft stays a comment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { closed, keyFor, readSteer, steer, undoFrom, when, type Change } from "./steer.ts";

test("token: prefilled, Backspace at the start removes it as a whole, typing never touches it", () => {
  let s = steer(closed, { t: "open" });
  assert.equal(s.open, true);
  assert.equal(s.token, true);
  assert.equal(keyFor({ key: "Backspace", atStart: true, token: s.token }), "untoken");
  // in the middle of the text, Backspace is the field's own
  assert.equal(keyFor({ key: "Backspace", atStart: false, token: s.token }), null);
  s = steer(s, { t: "untoken" });
  assert.equal(s.token, false);
  // without the token Backspace at the start does nothing of ours
  assert.equal(keyFor({ key: "Backspace", atStart: true, token: s.token }), null);
  // a new round brings the token back
  s = steer(steer(s, { t: "sent" }), { t: "open" });
  assert.equal(s.token, true);
});

test("keys: Enter sends, Shift+Enter is a new line, Esc closes, IME composition is left alone", () => {
  assert.equal(keyFor({ key: "Enter", token: true }), "send");
  assert.equal(keyFor({ key: "Enter", shift: true, token: true }), null);
  assert.equal(keyFor({ key: "Enter", composing: true, token: true }), null);
  assert.equal(keyFor({ key: "Escape", token: true }), "close");
});

test("Esc and a click outside close without losing the text; only a send empties the field", () => {
  let s = steer(steer(closed, { t: "open" }), { t: "type", text: "make more detailed" });
  s = steer(s, { t: "close" });
  assert.equal(s.open, false);
  assert.equal(s.text, "make more detailed");
  s = steer(s, { t: "open" });
  assert.equal(s.text, "make more detailed");
  s = steer(s, { t: "sent" });
  assert.deepEqual([s.open, s.text], [false, ""]);
});

test("Jeff's answer with a new draft replaces the draft; the rest is his note", () => {
  const r = readSteer("Ich habe die Zahlen ergänzt.\n<entwurf>Hallo Maya,\n\nUmsatz und Burn sind fertig.</entwurf>", true);
  assert.equal(r.draft, "Hallo Maya,\n\nUmsatz und Burn sind fertig.");
  assert.equal(r.note, "Ich habe die Zahlen ergänzt.");
  // only the draft: the note says what happened
  assert.equal(readSteer("<ENTWURF>Neu</ENTWURF>", true).note, "Entwurf angepasst.");
});

test("Jeff's answer without a draft stays a comment, the draft stays", () => {
  const r = readSteer("Maya hat am Donnerstag Geburtstag, willst du das erwähnen?", true);
  assert.equal(r.draft, null);
  assert.equal(r.note, "Maya hat am Donnerstag Geburtstag, willst du das erwähnen?");
  // an item without a draft never gets one through a steer
  assert.equal(readSteer("<entwurf>x</entwurf>", false).draft, null);
  assert.equal(readSteer("   ", true).note, "Dazu habe ich nichts weiter.");
});

test("undo: a replaced draft comes back, later changes are undone with it, undone ones stay put", () => {
  const ch: Change[] = [
    { label: "Entwurf", before: null, after: "<b>zwei</b>" },
    { label: "Entwurf", before: "<b>zwei</b>", after: "drei" },
  ];
  const one = undoFrom(ch, 1, { text: "drei" });
  assert.equal(one.text, "<b>zwei</b>");
  assert.deepEqual(one.ch.map((c) => !!c.undone), [false, true]);
  assert.equal(ch[1].undone, undefined, "the input is not changed");
  const all = undoFrom(ch, 0, { text: "drei" });
  // back to what Jeff prepared (no edit kept)
  assert.equal(all.text, undefined);
  assert.deepEqual(all.ch.map((c) => !!c.undone), [true, true]);
  // fields and the chosen option come back too
  const f = undoFrom([{ label: "Felder", rows: [["Status", "Offen", "Erledigt"]] }, { label: "Opt", opt: [null, 1] }], 0, { rows: { Status: "Erledigt" }, opt: 1 });
  assert.deepEqual(f.rows, { Status: "Offen" });
  assert.equal(f.opt, null);
});

test("comment time: jetzt, then minutes, then the clock", () => {
  const now = new Date(2026, 11, 17, 18, 30).getTime();
  assert.equal(when(now - 20_000, now), "jetzt");
  assert.equal(when(now - 5 * 60_000, now), "vor 5 Min.");
  assert.equal(when(now - 3 * 3600_000, now), "15:30");
  assert.equal(when(undefined, now), "");
});
