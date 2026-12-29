// When Alex's words go to Jeff in a call (callTurn.ts), on a made-up clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CallTurn, dangling, type HandOff } from "./callTurn.ts";

function call() {
  const went: (HandOff & { at: number })[] = [];
  const same: string[] = [];
  const c = {
    went, same, now: 1_000_000, mic: false,
    t: null as unknown as CallTurn,
    run(ms: number) {
      for (const end = c.now + ms; c.now < end; ) (c.now += 100), c.t.tick(c.now, c.mic);
    },
    /** Spoken word by word, as the transcript comes. */
    say(text: string) {
      for (const w of text.split(/(?<= )/)) c.t.heard(w, c.now), c.run(100);
    },
  };
  c.t = new CallTurn({ go: (h) => went.push({ ...h, at: c.now }), same: (id) => same.push(id) });
  return c;
}

test("the sentence of 29 Dec, 09:47: a pause to think, two delegations, one order", () => {
  const c = call();
  c.say("Prüf mal bitte, was bei dir, also starte deine neue Session");
  c.t.delegated("d1", c.now);
  c.run(900);
  assert.equal(c.went.length, 0);
  c.say(",was bei dir falsch läuft, dass du sowas nicht mitbekommst");
  assert.equal(c.t.delegated("d2", c.now), false);
  c.run(3000);
  assert.deepEqual(c.went.map((h) => [h.id, h.text, h.more]), [["d2", "Prüf mal bitte, was bei dir, also starte deine neue Session,was bei dir falsch läuft, dass du sowas nicht mitbekommst", false]]);
});

test("what waiting costs: nothing much after a finished sentence, longest where it cannot end", () => {
  const cost = (text: string, before = 0) => {
    const c = call();
    c.say(text);
    c.run(before);
    const t = c.now;
    c.t.delegated("d", t);
    c.run(6000);
    assert.equal(c.went.length, 1);
    return c.went[0].at - t;
  };
  assert.equal(cost("Was steht heute an?"), 400);
  assert.equal(cost("Was steht heute an?", 800), 400, "never at once: late words");
  assert.equal(cost("Mach das bitte fertig"), 1100);
  assert.equal(cost("Mach das bitte fertig", 800), 400, "the voice model's own pause counts");
  assert.equal(cost("Starte die Session und"), 2400);
});

test("he still makes a sound though no words come yet: it waits; noise does not hold it for ever", () => {
  const c = call();
  c.say("Mach das bitte fertig");
  c.t.delegated("d", c.now);
  c.mic = true;
  c.run(3000);
  assert.equal(c.went.length, 0);
  c.run(3000);
  assert.equal(c.went.length, 1);
});

test("an addition while Jeff works goes at once as one; without a delegation of the model too; never twice", () => {
  const c = call();
  c.say("Starte eine neue Session");
  c.t.delegated("d1", c.now);
  c.run(1500);
  assert.equal(c.went.length, 1);
  c.say(",aber nur für das iPhone.");
  c.t.delegated("d2", c.now);
  c.run(1000);
  assert.deepEqual([c.went[1].text, c.went[1].more, c.went[1].id], ["aber nur für das iPhone.", true, "d2"]);
  c.say("und auf Deutsch");
  c.run(4000);
  assert.deepEqual([c.went[2].text, c.went[2].more, c.went[2].id], ["und auf Deutsch", true, null]);
  c.t.delegated("d3", c.now);
  c.run(3000);
  assert.equal(c.went.length, 3, "the model delegates the same words later");
  assert.deepEqual(c.same, ["d3"]);
});

test("two orders in a row: together while the first waits, else each its own; talk with the voice is not sent on", () => {
  const a = call();
  a.say("Starte die Session.");
  a.t.delegated("d1", a.now);
  a.say("Schreib Daniel.");
  a.t.delegated("d2", a.now);
  a.run(3000);
  assert.deepEqual(a.went.map((h) => h.text), ["Starte die Session.Schreib Daniel."]);
  const b = call();
  b.say("Starte die Session.");
  b.t.delegated("d1", b.now);
  b.run(5000);
  b.say("Schreib Daniel.");
  b.t.delegated("d2", b.now);
  b.run(3000);
  assert.deepEqual(b.went.map((h) => [h.id, h.text, h.more]), [["d1", "Starte die Session.", false], ["d2", "Schreib Daniel.", false]]);
  b.run(5000);
  b.say("Danke dir");
  b.t.spoke(b.now + 1);
  b.run(10_000);
  assert.equal(b.went.length, 2);
});

test("one run, one answer: the same words are said once; own answers each", () => {
  const c = call();
  c.say("Eins.");
  c.t.delegated("d1", c.now);
  c.run(1000);
  c.say("Und zwei.");
  c.t.delegated("d2", c.now);
  c.run(1000);
  assert.equal(c.t.answered(c.went[0].key, "Eins ist fertig.\n\nZwei auch.", c.now), true);
  assert.equal(c.t.answered(c.went[1].key, "Zwei auch.", c.now), false);
  c.run(1000);
  c.say("Drei.");
  c.t.delegated("d3", c.now);
  c.run(1000);
  assert.equal(c.t.answered(c.went[2].key, "Zwei auch.", c.now), true, "asked again later: a new answer");
});

test("hanging up: a finished order still goes, half a sentence never", () => {
  for (const [text, quiet, n] of [["Mach das fertig.", 0, 1], ["Mach das bitte fertig", 600, 1], ["Mach das bitte fertig", 0, 0], ["Starte eine Session und", 1000, 0]] as const) {
    const c = call();
    c.say(text);
    c.t.delegated("d", c.now);
    c.run(quiet ? Math.min(quiet, 1000) : 0);
    c.t.close(c.now);
    c.run(5000);
    assert.equal(c.went.length, n, `${text} ${quiet}`);
  }
});

test("a delegation that never gets words sends nothing: not the last order again", () => {
  const c = call();
  c.say("Schreib Daniel.");
  c.t.delegated("d1", c.now);
  c.run(1000);
  c.t.answered(c.went[0].key, "Ist raus.", c.now);
  c.t.delegated("d2", c.now);
  c.run(5000);
  assert.equal(c.went.length, 1);
  assert.deepEqual(c.same, ["d2"]);
  assert.equal(c.t.busy, false);
});

test("a delegation without words: the late ones are waited for", () => {
  const c = call();
  c.t.delegated("d", c.now);
  c.run(1000);
  c.say("Was läuft gerade?");
  c.run(1000);
  assert.equal(c.went[0].text, "Was läuft gerade?");
  for (const t of ["also,", "schau mal bei", "ähm"]) assert.ok(dangling(t), t);
  for (const t of ["neue Session", "fertig.", "was ist das?"]) assert.ok(!dangling(t), t);
});
