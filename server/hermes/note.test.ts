// The hidden app note names every directive the app renders, each with one short line (generative UI).
import { test } from "node:test";
import assert from "node:assert/strict";
import { displayNote } from "./note.ts";

test("the note names ::artifact for published Claude artifacts and ::preview for widgets in the chat", () => {
  const n = displayNote();
  const art = n.split("\n").filter((l) => l.includes("::artifact{"));
  const pre = n.split("\n").filter((l) => l.includes("::preview{"));
  assert.equal(art.length, 1);
  assert.equal(pre.length, 1);
  assert.match(art[0], /::artifact\{url="https:\/\/claude\.ai\/artifact\/…" title="[^"]+"\}/);
  assert.match(pre[0], /::preview\{file="\/[^"]*\.html"\}/);
  assert.match(pre[0], /\.hermes\/cache\/widgets\//, "a lasting folder, not scratch (cleaned after a day)");
  assert.ok(art[0].length < 200 && pre[0].length < 260, "one short line each");
});

test("the note says in one short sentence that Jeff mockups and screenshots show the navbar on top", () => {
  const lines = displayNote().split("\n").filter((l) => l.includes("jeff.nav=top"));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Navbar oben/);
  assert.match(lines[0], /nie die linke Leiste/);
  assert.ok(lines[0].length <= 200, `höchstens 200 Zeichen (${lines[0].length})`);
});
