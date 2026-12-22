// Gespräche mit Jeff: which sessions count, the transcript without tools and the app's note, the Bereich.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bereicheIn, carryDone, dropAppNote, dropViewRows, isTalk, isTalkId, maybeTalk, needsSummary, talkArea, talkId, talkLines, turnsFrom } from "./talk.ts";
import type { MeetingSummary } from "./parse.ts";

test("a conversation: switched on, or mostly spoken; a typed work session never", () => {
  assert.equal(isTalk({ harness: "hermes", conversation: true }, 10), true);
  assert.equal(isTalk({ harness: "hermes", conversation: false, voice: 9 }, 9), false);
  assert.equal(isTalk({ harness: "hermes", voice: 3 }, 6), true);
  assert.equal(isTalk({ harness: "hermes", voice: 2 }, 6), false);
  assert.equal(isTalk({ harness: "hermes" }, 4), false);
  assert.equal(isTalk({ harness: "t3-mac", voice: 5 }, 5), false);
  assert.equal(isTalk({ harness: "hermes", voice: 5, side: true }, 5), false);
  assert.equal(maybeTalk({ harness: "hermes", voice: 1 }), true);
  assert.equal(maybeTalk({ harness: "hermes" }), false);
  assert.equal(maybeTalk({ harness: "t3-mac", conversation: true }), true);
});

test("ids are stable and recognisable", () => {
  const id = talkId("hermes~local-abc");
  assert.equal(id, talkId("hermes~local-abc"));
  assert.match(id, /^gs-[0-9a-f]{16}$/);
  assert.ok(isTalkId(id));
  assert.ok(!isTalkId("3f2a91bc"));
});

test("turns: Alex and Jeff only, no tools, no thoughts, no app note, Jeff's pieces joined", () => {
  const raw = [
    { role: "user", content: "Yo, sortier mal meine Gedanken\n\n[Jeff · App]\nDu bist Jeff in der Jeff-App …", timestamp: 1797699234.4 },
    { role: "assistant", content: "", tool_calls: "[…]", timestamp: 1797699240 },
    { role: "tool", content: "{\"output\": \"secret tool output\"}", timestamp: 1797699241 },
    { role: "assistant", content: "Ich lese gerade die Session.", timestamp: 1797699242 },
    { role: "assistant", content: "Hier der Stand.\n::view{name=\"buzz\" channel=\"x\" text=\"y\"}\nMEDIA:/Users/x/bild.jpg", timestamp: 1797699250 },
    { role: "user", content: "model switched", display_kind: "model_switch", timestamp: 1797699260 },
    { role: "user", content: [{ type: "text", text: "Danke" }], timestamp: "2026-12-19T17:30:00Z" },
  ];
  const t = turnsFrom(raw, { user: dropAppNote, jeff: (x) => dropViewRows(dropAppNote(x)) });
  assert.deepEqual(
    t.map((x) => [x.role, x.text]),
    [
      ["user", "Yo, sortier mal meine Gedanken"],
      ["assistant", "Ich lese gerade die Session.\n\nHier der Stand."],
      ["user", "Danke"],
    ],
  );
  assert.equal(t[0].at, 1797699234400);
  assert.equal(t[2].at, Date.parse("2026-12-19T17:30:00Z"));
  const lines = talkLines(t, "Alex", "Jeff");
  assert.deepEqual(lines.map((l) => l.who), ["Alex", "Jeff", "Alex"]);
  assert.match(lines[0].ts, /^\d{2}:\d{2}$/);
  assert.ok(!JSON.stringify(lines).includes("secret tool output"));
  assert.ok(!JSON.stringify(lines).includes("[Jeff · App]"));
});

test("Bereich: Alex's correction, the one Bereich it is about, several → Persönlich, else the session's", () => {
  assert.deepEqual(talkArea({ manual: { area: "immo", project: "x" }, bereiche: ["jeff"], session: null, personal: "personal" }), { area: "immo", project: "x", by: "manuell" });
  assert.deepEqual(talkArea({ bereiche: ["jeff"], session: null, personal: "personal" }), { area: "jeff", project: null, by: "inhalt" });
  assert.deepEqual(talkArea({ bereiche: ["jeff", "personal"], session: "jeff", personal: "personal" }), { area: "personal", project: null, by: "inhalt" });
  assert.deepEqual(talkArea({ bereiche: [], session: "immo", personal: "personal" }), { area: "immo", project: null, by: "bereich" });
  assert.deepEqual(talkArea({ session: null, personal: "personal" }), { area: "personal", project: null, by: "bereich" });
});

test("bereiche from Hermes' answer: known ids only, once", () => {
  assert.deepEqual(bereicheIn('Hier: {"kernpunkte":[],"bereiche":["jeff","personal","jeff","mars"]}', ["immo", "jeff", "personal"]), ["jeff", "personal"]);
  assert.deepEqual(bereicheIn("kein json", ["jeff"]), []);
});

const sum = (texts: string[], turns = 4): MeetingSummary => ({ kernpunkte: [], entscheidungen: [], zusagen: texts.map((text) => ({ wer: "Alex", text, bis: null, ts: null })), fragen: [], momente: [], generatedAt: "", turns });

test("a new summary keeps the ticks on promises it still lists", () => {
  assert.deepEqual(carryDone(sum(["A", "B", "C"]), sum(["C", "D", "A"]), [0, 2]), [0, 2]);
  assert.deepEqual(carryDone(null, sum(["A"]), [0]), []);
});

test("summarize: the first time when quiet, again once it grew and has been quiet ten minutes", () => {
  const now = 10_000_000;
  assert.equal(needsSummary({ summary: null, turns: 4, running: false, lastAt: now, now }), true);
  assert.equal(needsSummary({ summary: null, turns: 4, running: true, lastAt: now, now }), false);
  assert.equal(needsSummary({ summary: null, turns: 4, running: false, lastAt: now, now, tried: 4 }), false);
  assert.equal(needsSummary({ summary: sum([], 4), turns: 6, running: false, lastAt: now - 60_000, now }), false);
  assert.equal(needsSummary({ summary: sum([], 4), turns: 6, running: false, lastAt: now - 11 * 60_000, now }), true);
  assert.equal(needsSummary({ summary: sum([], 6), turns: 6, running: false, lastAt: 0, now }), false);
});

test("meeting text: an artifact is its link, widgets and other directives are gone, code stays code", () => {
  const A = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c";
  const t = dropViewRows(`Steht.\n::artifact{url="${A}" title="Fragen"}\n::preview{file="/Users/x/a.html"}\n::chart{title="x"}\n\`\`\`\n::preview{file="/Users/x/b.html"}\n\`\`\``);
  assert.equal(t, `Steht.\n[Fragen](${A})\n\`\`\`\n::preview{file="/Users/x/b.html"}\n\`\`\``);
});
