import { test } from "node:test";
import assert from "node:assert/strict";
import { backfill, estimate, remapIndex, samePromise, setEffort, brief, byUrgency, cardTime, followMeetings, forMeeting, importFrom, isOverdue, noticeTime, parseDue, progressOf, sayLine, setDue, setStatus, type SourceMeeting, type Store, type Zusage } from "./model.ts";

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h, 0).getTime();
const ymd = (t: number | null) => (t === null ? null : new Date(t).toLocaleDateString("sv-SE"));
const empty = (): Store => ({ list: [], seen: [], since: null, told: {} });

test("parseDue reads the deadlines meetings actually contain", () => {
  const call = at(2026, 12, 14); // a Monday
  assert.equal(ymd(parseDue("07.12.", at(2026, 12, 7))), "2026-12-07");
  assert.equal(ymd(parseDue("vor der Entscheidung, ca. 15.12. früh", call)), "2026-12-15");
  assert.equal(ymd(parseDue("diese Woche", call)), "2026-12-20");
  assert.equal(ymd(parseDue("Ende Dezember", call)), "2026-12-31");
  assert.equal(ymd(parseDue("Jahresende", call)), "2026-12-31");
  assert.equal(ymd(parseDue("bis 05.01.", call)), "2027-01-05");
  assert.equal(ymd(parseDue("morgen", call)), "2026-12-15");
  assert.equal(ymd(parseDue("Freitag", call)), "2026-12-18");
  assert.equal(ymd(parseDue("nächste Woche", call)), "2026-12-27");
  assert.equal(parseDue("nächstes Gespräch", call), null);
  assert.equal(parseDue(null, call), null);
});

const meeting = (over: Partial<SourceMeeting> = {}): SourceMeeting => ({
  id: "36c18c6b",
  title: "Manueller Meeting-Call",
  start: new Date(at(2026, 12, 14)).toISOString(),
  category: "team",
  series: "",
  area: "immo",
  people: ["Niklas Kietaibl", "Rafael Kietaibl"],
  zusagen: [
    { index: 0, wer: "Rafael", text: "Zahlungslink erstellen", bis: "Ende Dezember", mine: false },
    { index: 1, wer: "Alexander", text: "Energieausweis-Feld umsetzen", bis: "diese Woche", mine: true },
    { index: 2, wer: "Alexander", text: "Slideshow-Stand aktualisieren", bis: "ca. 15.12.", mine: true },
    { index: 3, wer: "Alexander", text: "ImmoScout-Link als Custom-Feld einrichten (im Call erledigt)", bis: null, mine: true },
  ],
  done: [],
  ...over,
});

test("importFrom takes only Alex's promises, once, from the last 14 days", () => {
  const now = at(2026, 12, 21);
  const old = meeting({ id: "old", start: new Date(at(2026, 11, 30)).toISOString() });
  const { store, added } = importFrom(empty(), [meeting(), old], now);
  assert.equal(added.length, 3);
  assert.deepEqual(added.map((z) => z.status), ["offen", "offen", "erledigt"]);
  assert.equal(added[2].text, "ImmoScout-Link als Custom-Feld einrichten");
  assert.deepEqual(added[0].to, ["Niklas Kietaibl", "Rafael Kietaibl"]);
  assert.equal(added[0].firstDue, added[0].due);
  assert.equal(store.since, now - 14 * 86_400_000);
  // a second run adds nothing; a promise Alex threw away does not come back
  const again = importFrom(store, [meeting()], now);
  assert.equal(again.added.length, 0);
  // a conversation with Jeff has no one else in it: nothing there is a promise to someone
  const talk = importFrom(empty(), [meeting({ id: "gs-1", people: [], category: "gespraech" })], now, "Jeff");
  assert.equal(talk.added.length, 0);
  const fromTalk = { ...store, list: [{ ...store.list[0], source: { ...store.list[0].source, category: "gespraech" }, log: [...store.list[0].log] }] };
  assert.equal(backfill(fromTalk, now), true);
  assert.equal(fromTalk.list[0].status, "verworfen");
});

test("a tick in the meeting view follows; a promise noted done in the call stays done", () => {
  const now = at(2026, 12, 21);
  const { store } = importFrom(empty(), [meeting()], now);
  assert.deepEqual(followMeetings(store, [{ id: "36c18c6b", done: [1] }], now), ["z-36c18c6b-1"]);
  assert.equal(store.list[0].status, "erledigt");
  assert.deepEqual(followMeetings(store, [{ id: "36c18c6b", done: [] }], now), ["z-36c18c6b-1"]);
  assert.equal(store.list[0].status, "offen");
  assert.equal(store.list[2].status, "erledigt");
  assert.equal(store.list[0].log.length, 3);
});

test("overdue first, oldest first; status and deadline changes are logged", () => {
  const now = at(2026, 12, 21);
  const { store } = importFrom(empty(), [meeting(), meeting({ id: "weekly", title: "Weekly Meeting", series: "weekly meeting", start: new Date(at(2026, 12, 7)).toISOString(), people: ["Niklas", "Rafael"], zusagen: [{ index: 0, wer: "Alexander", text: "Onboarding fertigstellen", bis: "07.12.", mine: true }] })], now);
  const open = store.list.filter((z) => z.status === "offen").sort((a, b) => byUrgency(a, b, now));
  assert.deepEqual(open.map((z) => z.text), ["Onboarding fertigstellen", "Slideshow-Stand aktualisieren", "Energieausweis-Feld umsetzen"]);
  assert.equal(isOverdue(open[0], now), true);
  // "diese Woche" said on Monday 14.12. ended on Sunday 20.12.
  assert.equal(isOverdue(open[2], now), true);
  assert.equal(isOverdue(open[2], at(2026, 12, 20, 12)), false);
  const z = open[0];
  setDue(z, at(2026, 12, 23, 23), "alex", now);
  setStatus(z, "erledigt", "alex", now);
  assert.equal(z.firstDue, parseDue("07.12.", at(2026, 12, 7)));
  assert.match(z.log.at(-2)!.what, /^Frist 7\.12\. → 23\.12\.$/);
  assert.equal(z.log.at(-1)!.what, "Erledigt");
});

test("before a meeting: the points with its people, the three most binding, neutral words", () => {
  const now = at(2026, 12, 21, 8);
  const weekly = meeting({ id: "weekly", title: "Weekly Meeting", series: "weekly meeting", start: new Date(at(2026, 12, 7)).toISOString(), people: ["Niklas", "Rafael"], zusagen: [{ index: 0, wer: "Alexander", text: "Onboarding fertigstellen", bis: "07.12.", mine: true }] });
  const viola = meeting({ id: "viola", people: ["Viola Rotter"], zusagen: [{ index: 0, wer: "Alexander", text: "Footer-Text schicken", bis: null, mine: true }] });
  const { store } = importFrom(empty(), [meeting(), weekly, viola], now);
  store.list.find((z) => z.text.startsWith("Energie"))!.sessions = ["s1"];
  const coming = { id: "cal-x", title: "Weekly Meeting", start: new Date(at(2026, 12, 21, 9)).toISOString(), people: ["Niklas Kietaibl", "Rafael Kietaibl"], series: "weekly meeting" };
  assert.equal(forMeeting(store.list, coming).length, 3);
  const b = brief(store.list, coming, [{ id: "s1", state: "running" }], now)!;
  assert.equal(b.count, 3);
  assert.equal(b.with, "Niklas und Rafael");
  assert.deepEqual(b.items.map((i) => [i.text, i.overdue, i.progress]), [
    ["Onboarding fertigstellen", true, "offen"],
    ["Slideshow-Stand aktualisieren", true, "offen"],
    ["Energieausweis-Feld umsetzen", true, "läuft"],
  ]);
  assert.equal(b.items[0].say, "Neuen Termin vereinbaren.");
  assert.doesNotMatch(JSON.stringify(b), /schuld/i);
  assert.equal(brief(store.list, { ...coming, people: ["Clara"], series: "" }, [], now), null);
});

test("progress from linked sessions", () => {
  const z = { sessions: ["a", "b"] } as Zusage;
  assert.equal(progressOf(z, [{ id: "a", state: "running" }, { id: "b", state: "waiting" }]), "hängt");
  assert.equal(progressOf(z, [{ id: "a", state: "running" }]), "läuft");
  assert.equal(progressOf(z, [{ id: "a", state: "done" }, { id: "b", state: "replied" }]), "fertig");
  assert.equal(progressOf({ sessions: [] } as unknown as Zusage, []), "offen");
  assert.equal(sayLine({ status: "offen", due: null } as Zusage, "fertig"), "Ist fertig, kurz zeigen und abhaken.");
});

test("Alex's own time: Jeff's first estimate from the verb, Alex's correction logged", () => {
  assert.equal(estimate("Footer-Text mit Feldern im Chat schicken"), 15);
  assert.equal(estimate("Entscheiden, ob das Website-Mockup als Vorschau kommt"), 15);
  // building is Jeff's (a session); Alex hands it over and accepts it
  assert.equal(estimate("Das Energieausweis-Feld für die Pflicht ab 2027 umsetzen"), 45);
  assert.equal(estimate("Voice Mode mit echtem Anruf testen"), 45);
  const { store } = importFrom(empty(), [meeting()], at(2026, 12, 21));
  const z = store.list[0];
  assert.equal(z.effortBy, "jeff");
  setEffort(z, 15, "alex", at(2026, 12, 21));
  assert.equal(z.effort, 15);
  assert.equal(z.effortBy, "alex");
  assert.equal(z.log.at(-1)!.what, "Aufwand 45 → 15 Min");
  // Alex's own estimate stays; one from before (or from an older rule) gets Jeff's current one
  assert.equal(backfill({ ...empty(), list: [z] }), false);
  const old = { ...empty(), list: [{ ...z, effort: undefined, effortBy: "jeff" } as unknown as Zusage, { ...z, id: "b", effort: 90, effortBy: "jeff" } as Zusage] };
  assert.equal(backfill(old), true);
  assert.deepEqual(old.list.map((x) => x.effort), [45, 45]);
});

test("a summary made again does not bring the same promise twice", () => {
  assert.equal(samePromise("Voice Mode mit echtem Anruf testen („Worum geht es hier?“), sobald wieder am Gerät", "Voice Mode mit einem echten Anruf testen (Frage: Worum geht es hier?)"), true);
  assert.equal(samePromise("Footer-Text mit Feldern im Chat schicken", "Reviews-Feature freischalten"), false);
  const now = at(2026, 12, 21);
  const talk = (zusagen: SourceMeeting["zusagen"]) => meeting({ id: "gs-1", category: "call", zusagen });
  const first = importFrom(empty(), [talk([{ index: 0, wer: "Alex", text: "Voice Mode mit echtem Anruf testen", bis: null, mine: true }])], now);
  const again = importFrom(first.store, [talk([{ index: 0, wer: "Alex", text: "Bat-Datei freigeben", bis: null, mine: true }, { index: 1, wer: "Alex", text: "Voice Mode mit einem echten Anruf testen", bis: null, mine: true }])], now);
  assert.deepEqual(again.added.map((z) => z.text), ["Bat-Datei freigeben"]);
  // the old one now points at its new number, so a tick lands on the right promise in the meeting
  assert.equal(remapIndex(again.store, [{ id: "gs-1", zusagen: [{ index: 0, wer: "Alex", text: "Bat-Datei freigeben", bis: null, mine: true }, { index: 1, wer: "Alex", text: "Voice Mode mit einem echten Anruf testen", bis: null, mine: true }] }]), 1);
  assert.equal(again.store.list[0].source.index, 1);
  // doubles from before: the later one is put aside, with a reason
  const both = { ...empty(), list: [first.store.list[0], { ...first.store.list[0], id: "z-gs-1-1", log: [...first.store.list[0].log], source: { ...first.store.list[0].source, index: 1 }, text: "Voice Mode mit einem echten Anruf testen" }] };
  assert.equal(backfill(both, now), true);
  assert.deepEqual(both.list.map((z) => z.status), ["offen", "verworfen"]);
  assert.match(both.list[1].log.at(-1)!.what, /doppelt/);
});

test("Jeff ticks what is done only with evidence; Alex's re-opened ones stay open", async () => {
  const { applyVerdicts, checkPrompt, parseVerdicts } = await import("./model.ts");
  const now = at(2026, 12, 22);
  const { store } = importFrom(empty(), [meeting()], at(2026, 12, 21));
  const [a, b] = store.list;
  const p = checkPrompt(store.list.filter((z) => z.status === "offen"), [{ title: "Energieausweis-Feld", state: "done", area: "immo", at: now }], now);
  assert.match(p, /id=z-36c18c6b-1/);
  assert.match(p, /Nichts verschieben, nichts senden/);
  const out = `Ich habe geprüft.\n[{"id":"${a.id}","status":"erledigt","beleg":"Commit 4f2a auf main, Session fertig."},{"id":"${b.id}","status":"erledigt"},{"id":"x","status":"erledigt","beleg":"?"}]`;
  const v = parseVerdicts(out);
  assert.equal(v.length, 3);
  assert.deepEqual(applyVerdicts(store, v, now), [a.id]);
  assert.equal(a.status, "erledigt");
  assert.equal(a.log.at(-1)!.what, "Erledigt laut Jeff: Commit 4f2a auf main, Session fertig.");
  assert.equal(b.status, "offen"); // no evidence, no tick
  assert.deepEqual(parseVerdicts("kein JSON"), []);
  setStatus(a, "offen", "alex", now);
  assert.deepEqual(applyVerdicts(store, v, now), []);
});

test("card and notice windows", () => {
  const start = at(2026, 12, 21, 9);
  assert.equal(cardTime(start, start - 11 * 60_000), false);
  assert.equal(cardTime(start, start - 9 * 60_000), true);
  assert.equal(cardTime(start, start + 14 * 60_000), true);
  assert.equal(cardTime(start, start + 16 * 60_000), false);
  assert.equal(noticeTime(start, start - 5 * 60_000), true);
  assert.equal(noticeTime(start, start - 7 * 60_000), false);
  assert.equal(noticeTime(start, start + 1), false);
});
