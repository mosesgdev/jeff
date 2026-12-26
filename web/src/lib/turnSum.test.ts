// The folded line over a finished answer and what stands under it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstSentence, splitTurn, stepsLabel, turnSummary, workDur } from "./turnSum.ts";
import { toMsgs, type T3Item } from "./t3.ts";
import type { ChatMsg, Part } from "./hermes.ts";

const text = (t: string, at?: number): Part => ({ t: "text", text: t, ...(at ? { at } : {}) }) as Part;
const tool = (o: object = {}): Part => ({ t: "tool", id: "1", name: "terminal", done: true, ...o }) as Part;
const msg = (...parts: Part[]) => ({ role: "assistant", text: "", parts }) as ChatMsg;

test("the line: time, Zwischenstände, singular, nothing made up", () => {
  assert.equal(turnSummary({ took: 160, updates: 5 }), "2:40 gearbeitet · 5 Zwischenstände");
  assert.equal(turnSummary({ took: 40, updates: 1 }), "40 s gearbeitet · 1 Zwischenstand");
  assert.equal(turnSummary({ took: 160, updates: 0 }), "2:40 gearbeitet");
  assert.equal(turnSummary({ updates: 0 }), "Gearbeitet");
  assert.equal(turnSummary({ updates: 2 }), "Gearbeitet · 2 Zwischenstände");
  assert.equal(turnSummary({ took: 99, updates: 12, cut: true }), "Gearbeitet · letzte 12 Zwischenstände");
  assert.equal(turnSummary({ updates: 1, cut: true }), "Gearbeitet · letzter Zwischenstand");
  assert.deepEqual([workDur(0.4), workDur(59.6), workDur(3599.7), workDur(7100), workDur(3900)], ["1 s", "1:00", "1 h 00 min", "1 h 58 min", "1 h 05 min"]);
});

test("Zwischenstände are the texts between the steps, the answer the text after the last", () => {
  const s = splitTurn(msg(text("Ich sehe nach."), tool(), text("Gefunden."), tool(), text("Fertig.")), false);
  assert.deepEqual([s.updates.map((x) => x.text), s.answer, s.steps.length], [["Ich sehe nach.", "Gefunden."], "Fertig.", 2]);
  const q = splitTurn(msg(text("Ich sehe nach."), tool(), text("Welcher Weg?"), tool()), false);
  assert.deepEqual([q.updates.map((x) => x.text), q.answer], [["Ich sehe nach."], "Welcher Weg?"], "its last words stand once");
  assert.equal(splitTurn(msg(text("Nur eine Antwort.")), false).way.length, 0);
});

test("one level down: tools and thoughts", () => {
  assert.equal(stepsLabel([tool(), tool(), { t: "think", text: "x", start: 1, end: 40_001 } as Part]), "2 Tools · 40 s nachgedacht");
  assert.equal(stepsLabel([tool()]), "1 Tool");
  assert.equal(stepsLabel([{ t: "think", text: "x" } as Part]), "Nachgedacht");
});

test("the first sentence, without Markdown; dates and abbreviations do not end it", () => {
  assert.equal(firstSentence("**Gefunden:** Der Fehler liegt in `Turn.tsx`. Ich behebe ihn."), "Gefunden: Der Fehler liegt in Turn.tsx.");
  assert.equal(firstSentence("Am 26. Dezember geht es z. B. Punkt für Punkt weiter. Danach Schluss."), "Am 26. Dezember geht es z. B. Punkt für Punkt weiter.");
  assert.equal(firstSentence("## Stand\n\nAlles grün."), "Stand");
  assert.equal(firstSentence("```\ncode\n```\nDanach."), "Danach.");
  assert.equal(firstSentence("Version 3.2 läuft"), "Version 3.2 läuft");
});

test("T3: the turn's time from its items, none when its start is not loaded, no long breaks", () => {
  const u = { kind: "user", id: "u", at: 10_000, text: "Los" } as T3Item;
  const a = (at: number, t = "Stand") => ({ kind: "assistant", id: `a${at}`, at, text: t }) as T3Item;
  const c = (at: number, status = "completed") => ({ kind: "tool", id: `t${at}`, at, name: "Befehl", input: "", status }) as unknown as T3Item;
  const full = toMsgs([u, a(20_000), c(30_000), a(50_000, "Fertig")])[1];
  assert.deepEqual([full.took, full.cut, splitTurn(full, false).updates[0].at], [40, undefined, 20_000]);
  const cut = toMsgs([a(20_000), c(30_000), a(50_000)])[0];
  assert.deepEqual([cut.took, cut.cut], [undefined, true]);
  const pause = toMsgs([u, a(20_000), c(20_000 + 3600_000), a(30_000 + 3600_000)])[1];
  assert.equal(pause.took, 20, "the hour it waited is no work");
  assert.equal(splitTurn(toMsgs([u, c(20_000, "failed"), a(30_000)])[1], false).steps.some((x) => x.t === "tool" && x.failed), true);
});
