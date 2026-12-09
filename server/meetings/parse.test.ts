// The meeting parser (ported from legacy-app): front matter, transcript lines, the note's own summary, Hermes' JSON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, dedupePeople, emailOf, idOf, isMe, mine, nameOf, parseFrontmatter, parseSummary, parseTranscript, parseVaultSummary, promiseOf, scrub, seriesOf, setMe } from "./parse.ts";

setMe(["Alex", "Alexander"]);

const NOTE = `---
title: "Weekly Meeting"
date: "2026-12-07T08:00:00Z"
end: "2026-12-07T09:00:00Z"
category: team
participants:
  - "Ben (ben@example.at)"
  - "Alexander (me@example.at)"
---

# Weekly Meeting

## Meeting

- **Teilnehmer:** Ben (ben@example.at), Alexander (me@example.at)

## Transkript

**[00:01] Ben:** Guten Morgen, schreib mir an ben@example.at
**[00:05] Alexander:** Morgen. Ich schick das Angebot bis Freitag.
und noch eine Zeile dazu

**[01:12] Ben:** Passt.
`;

test("front matter: values and lists, quotes stripped", () => {
  const fm = parseFrontmatter(NOTE);
  assert.equal(fm.title, "Weekly Meeting");
  assert.equal(fm.category, "team");
  assert.deepEqual(fm.participants, ["Ben (ben@example.at)", "Alexander (me@example.at)"]);
});

test("transcript: time, speaker, text; continuation lines join; addresses never leave", () => {
  const l = parseTranscript(NOTE);
  assert.equal(l.length, 3);
  assert.deepEqual(l[0], { ts: "00:01", who: "Ben", text: "Guten Morgen, schreib mir an [E-Mail]" });
  assert.equal(l[1].text, "Morgen. Ich schick das Angebot bis Freitag. und noch eine Zeile dazu");
  assert.equal(l[2].ts, "01:12");
});

test("transcript: Close style without time stamps; a paragraph after a speaker stays theirs; free text alone", () => {
  const l = parseTranscript("## Transcript\nSprecher 0: Hallo\nSprecher 1: Hi zurück\n\nweiter von ihm\n## Ende\nnicht mehr");
  assert.deepEqual(l.map((x) => [x.who, x.text]), [["Sprecher 0", "Hallo"], ["Sprecher 1", "Hi zurück weiter von ihm"]]);
  assert.deepEqual(parseTranscript("## Transkript\nEin freier Absatz\nder weitergeht").map((x) => [x.who, x.text]), [["", "Ein freier Absatz der weitergeht"]]);
});

test("no transcript heading: no lines", () => assert.deepEqual(parseTranscript("# Nur ein Titel\nText"), []));

test("the note's own summary sections", () => {
  const s = parseVaultSummary("---\na: b\n---\n# T\n## Zusammenfassung\n- Punkt eins\n  geht weiter\n- Punkt zwei\n## Nächste Schritte\n- [ ] Anna, Ben: Demo vorbereiten bis 12.12.\n- [x] [Alexander] Vertrag: prüfen\n## Offene Fragen\nWer zahlt?\n## Transkript\n**[00:01] A:** x", "2026-12-01T00:00:00Z")!;
  assert.deepEqual(s.kernpunkte, ["Punkt eins geht weiter", "Punkt zwei"]);
  assert.deepEqual(s.zusagen[0], { wer: "Anna, Ben", text: "Demo vorbereiten bis 12.12.", bis: "12.12.", ts: null });
  assert.equal(s.zusagen[1].wer, "Alexander");
  assert.equal(s.zusagen[1].text, "Vertrag: prüfen");
  assert.deepEqual(s.fragen, [{ text: "Wer zahlt?", ts: null }]);
  assert.equal(s.origin, "vault");
  assert.equal(parseVaultSummary(NOTE, "x"), null);
});

test("promises: owner forms and deadlines", () => {
  assert.deepEqual(promiseOf("Ben Bauer: Zugang anlegen bis morgen"), { wer: "Ben Bauer", text: "Zugang anlegen bis morgen", bis: "morgen", ts: null });
  assert.equal(promiseOf("zugang anlegen").wer, "");
  assert.equal(mine(promiseOf("[Alexander] Angebot schicken")), true);
  assert.equal(mine(promiseOf("Anna: Angebot schicken")), false);
});

test("Hermes' JSON: wrapped in text, empty values dropped, addresses scrubbed", () => {
  const s = parseSummary('Hier: {"kernpunkte":["A","  "],"entscheidungen":[],"zusagen":[{"wer":"Alex","text":"an x@y.de schreiben","bis":"null","ts":"03:10"},{"wer":"B"}],"fragen":[{"text":"F?","ts":null}],"momente":[{"ts":"01:00","text":"M"},{"text":"ohne ts"}]} ok', new Date("2026-12-09T10:00:00Z"));
  assert.deepEqual(s.kernpunkte, ["A"]);
  assert.deepEqual(s.zusagen, [{ wer: "Alex", text: "an [E-Mail] schreiben", bis: null, ts: "03:10" }]);
  assert.deepEqual(s.momente, [{ ts: "01:00", text: "M" }]);
  assert.equal(s.origin, "hermes");
  assert.throws(() => parseSummary("keine Ahnung"), /keine Zusammenfassung/);
});

test("names: participants, handles, mailboxes, Alex", () => {
  assert.equal(nameOf('"Ben Bauer (bot@x.ch)"'), "Ben Bauer");
  assert.equal(nameOf("a.example@x.at"), "A Example");
  assert.equal(nameOf("info@firma.at"), "");
  assert.equal(cleanName("Kap6"), "Kap");
  assert.equal(cleanName("Sprecher 2"), "");
  assert.equal(emailOf("Bot (Bot@X.ch)"), "bot@x.ch");
  assert.deepEqual(dedupePeople(["Klara", "klara", "Klara Doe", "Ben"]), ["Klara Doe", "Ben"]);
  assert.equal(isMe("alexander"), true);
  assert.equal(isMe("Anna"), false);
});

test("series: dates and counters go, generic titles have none, template titles split per guest", () => {
  assert.equal(seriesOf("Weekly Meeting 12.10."), "weekly meeting");
  assert.equal(seriesOf("Weekly Meeting #4"), "weekly meeting");
  assert.equal(seriesOf("Manueller Meeting-Call"), "");
  assert.equal(seriesOf("Go Live acme", ["Alexander", "Max Muster"]), "go live acme :: max muster");
});

test("ids and scrubbing", () => {
  assert.equal(idOf("team/2026-12-07_Weekly-Meeting--01f74a6f.md"), "01f74a6f");
  assert.equal(scrub("see https://bucket.s3.amazonaws.com/x?X-Amz-Signature=1 and a@b.co"), "see [Link] and [E-Mail]");
});
