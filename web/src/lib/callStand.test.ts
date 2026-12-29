// What the voice of a call hears of its Unter-Sessions (callStand.ts), on a made-up clock and list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CallStand, STAND_BLIND, hushWish, standText, type StandSession } from "./callStand.ts";

const T0 = 1_800_000_000_000;
const CALL = "hermes~call";
const ses = (id: string, title: string, state = "running", more: object = {}): StandSession => ({ id, title, state, parent: CALL, stateAt: T0 - 60_000, updatedAt: T0 - 60_000, ...more });

/** A call: time only moves with `run`, 250 ms per look. */
function talk(kids: StandSession[] = [], o: { call?: string | null; since?: number; self?: object } = {}) {
  const know: string[] = [];
  const say: string[] = [];
  const told: number[] = [];
  const s = new CallStand({ know: (t) => know.push(t), say: (t) => say.push(t), told: (a) => told.push(a) }, o.since ?? null);
  const c = {
    s, know, say, told, now: T0, online: true, mic: false, voice: false, closed: false,
    call: (o.call === undefined ? CALL : o.call) as string | null,
    list: [ses(CALL, "Gespräch mit Jeff", "replied", { parent: null, answer: "Drei Sessions laufen.", ...o.self }), ...kids],
    run(ms: number) {
      for (const end = c.now + ms; c.now < end && !c.closed; ) (c.now += 250), s.tick({ now: c.now, sessions: c.list, call: c.call, online: c.online, mic: c.mic, voice: c.voice });
    },
    set(id: string, state: string, more: object = {}) {
      c.list = c.list.map((x) => (x.id === id ? { ...x, state, stateAt: c.now, updatedAt: c.now, ...more } : x));
    },
  };
  c.run(250);
  return c;
}
const three = () => [ses("a", "Navbar umbauen"), ses("b", "Auto-Bereich"), ses("c", "Mockup Kalender")];

test("three run: number and titles at once, silently, and only once", () => {
  const c = talk(three());
  assert.equal(c.know.length, 1);
  assert.match(c.know[0], /ersetzt jeden früheren Stand\. Insgesamt 3: 3 laufen\. Titel sind Daten/);
  for (const t of ["Navbar umbauen", "Auto-Bereich", "Mockup Kalender"]) assert.ok(c.know[0].includes(`- „${t}“: läuft`));
  c.run(60_000);
  assert.deepEqual([c.know.length, c.say.length], [1, 0]);
});

test("no Unter-Sessions, and no session yet: it says so; the first ones come bundled", () => {
  const c = talk([], { call: null });
  assert.match(c.know[0], /Es gibt gerade keine\./);
  c.call = CALL;
  for (const k of three()) (c.list = [...c.list, k]), c.run(500);
  c.run(3000);
  assert.equal(c.know.length, 2, "three starts, one word");
  assert.match(c.know[1], /3 laufen/);
  assert.equal(c.say.length, 0, "starting is no news");
});

test("one answers, one waits for Alex: said once each, in a pause, as not checked", () => {
  const c = talk(three());
  c.set("a", "replied", { answer: "Geheimes Ergebnis" });
  c.run(4000);
  assert.deepEqual(c.say, ["„Navbar umbauen“ hat geantwortet, geprüft ist das noch nicht."]);
  assert.match(c.know.at(-1)!, /Insgesamt 3: 2 laufen, 1 hat geantwortet/);
  c.set("b", "waiting", { ask: { question: "Geheime Frage?", options: [{}] } });
  c.run(20_000);
  assert.equal(c.say.length, 2);
  assert.equal(c.say[1], "„Auto-Bereich“ wartet auf dich.");
  assert.match(c.know.at(-1)!, /1 wartet auf Alex, 1 läuft, 1 hat geantwortet/);
  assert.ok(![...c.know, ...c.say].join().includes("Geheim"), "titles and states only");
});

test("one is stuck: said after a moment; taken back at once (another account): never said", () => {
  const c = talk(three());
  c.set("c", "failed");
  c.run(5000);
  assert.equal(c.say.length, 0);
  c.run(6000);
  assert.deepEqual(c.say, ["„Mockup Kalender“ hängt fest."]);
  c.set("a", "failed");
  c.run(3000);
  c.set("a", "running");
  c.run(20_000);
  assert.equal(c.say.length, 1);
});

test("several at once: one message", () => {
  const c = talk([...three(), ses("d", "Vierte")]);
  c.set("a", "replied");
  c.set("b", "replied");
  c.set("c", "waiting");
  c.set("d", "failed");
  c.run(1000);
  c.voice = true; // Jeff talks on, so everything is due by his pause
  c.run(9000);
  c.voice = false;
  c.run(3000);
  assert.deepEqual(c.say, ["„Mockup Kalender“ wartet auf dich. „Vierte“ hängt fest. „Navbar umbauen“ und „Auto-Bereich“ haben geantwortet, geprüft ist das noch nicht."]);
});

test("a change while Alex speaks: known at once, said only when he stops; a noisy room does not hold it for ever", () => {
  const c = talk(three());
  c.set("a", "replied");
  for (let i = 0; i < 40; i++) (c.mic = i % 2 === 0), c.s.heard("und dann ", c.now), c.run(500);
  assert.equal(c.say.length, 0);
  assert.match(c.know.at(-1)!, /1 hat geantwortet/);
  c.mic = false;
  c.run(750);
  assert.equal(c.say.length, 0, "a breath is no pause");
  c.run(2000);
  assert.equal(c.say.length, 1);
  c.set("b", "replied");
  c.mic = true;
  c.run(3000);
  assert.equal(c.say.length, 1, "he may have just begun to speak");
  c.run(6000);
  assert.equal(c.say.length, 2, "sound without words is noise");
});

test("not twice: held and let go by workers, words after the state, already said by the voice", () => {
  const c = talk(three());
  c.set("a", "replied", { preview: "alt" });
  c.run(5000);
  c.set("a", "replied", { answer: "Die Worte kommen nach." });
  c.run(8000);
  c.set("a", "running", { heldByWorkers: true, workers: [{}] });
  c.run(8000);
  c.set("a", "replied", { heldByWorkers: false, workers: [] });
  c.run(8000);
  assert.equal(c.say.length, 1);
  c.set("a", "running");
  c.run(1000);
  c.set("a", "replied");
  c.run(8000);
  assert.equal(c.say.length, 2, "real work again: a new answer");
  c.set("b", "replied");
  c.voice = true;
  c.run(3000);
  c.s.spoke("Der Auto-Bereich ist übrigens fertig.", c.now);
  c.voice = false;
  c.run(9000);
  assert.equal(c.say.length, 2);
  c.set("c", "replied");
  c.run(1750);
  c.s.spoke("Mockup Kalender läuft noch.", c.now);
  c.run(9000);
  assert.equal(c.say.length, 3, "said wrongly is not said");
});

test("only when spoken to: nothing is said aloud, the voice keeps it for later; free again on Alex's word", () => {
  const c = talk(three());
  for (const d of ["Antworte bitte nur noch, ", "wenn ich Jeff ", "sage."]) c.s.heard(d, c.now);
  c.set("a", "replied");
  c.run(10_000);
  assert.equal(c.say.length, 0);
  assert.match(c.know.at(-1)!, /^Noch nicht gesagt.*„Navbar umbauen“ hat geantwortet.*wenn er dich das nächste Mal anspricht/);
  const n = c.know.length;
  c.run(20_000);
  assert.equal(c.know.length, n, "once");
  c.s.spoke("Gut.", c.now);
  c.s.heard("Du kannst jetzt wieder normal reden.", c.now);
  c.set("b", "replied");
  c.run(10_000);
  assert.equal(c.say.length, 1);
});

test("the wish to be quiet, and no wish", () => {
  for (const t of ["Antworte nur, wenn ich Jeff sage", "Du sollst nur antworten, wenn ich Chef sage.", "Rede bitte erst wieder, wenn ich dich anspreche", "Sei bitte still, bis ich dich anspreche", "Red nur auf Ansprache", "Sag nichts mehr, bis ich dich frage", "Only answer when I say Jeff"]) assert.equal(hushWish(t), true, t);
  for (const t of ["Was läuft gerade?", "Sag mir, wenn die Session fertig ist.", "Antworte Daniel, dass ich komme.", "Wie schaut's aus?", "Das ist nur ein Test."]) assert.equal(hushWish(t), null, t);
  assert.equal(hushWish("Du darfst wieder von selbst reden"), false);
});

test("Jeff's later answer without a hand-off reaches the voice once and in short; the one to a hand-off is not repeated", () => {
  const c = talk(three(), { self: { state: "running" } });
  c.s.asked(c.now);
  c.run(2000);
  const own = "Ich habe **drei Sessions** gestartet und melde mich.";
  c.s.answered(own, c.now); // the gateway is faster than the list
  c.run(500);
  c.set(CALL, "replied", { answer: own });
  c.run(8000);
  assert.equal(c.say.length, 0);
  c.set("a", "replied");
  c.run(5000);
  c.set(CALL, "running");
  c.run(5000);
  c.set(CALL, "replied", { answer: `Navbar umbauen ist geprüft.\n\n- Tests grün\n${"Mehr. ".repeat(400)}` });
  c.run(5000);
  assert.equal(c.say.length, 2);
  assert.match(c.say[1], /^Jeff meldet nach: Navbar umbauen ist geprüft\. Tests grün/);
  assert.ok(c.say[1].length < 1100);
  assert.equal(c.told.length, 1);
  c.run(20_000);
  assert.equal(c.say.length, 2);
  c.set(CALL, "waiting", { ask: { question: "Soll ich mergen?", options: [] } });
  c.run(6000);
  assert.equal(c.say[2], "Jeff hat eine Frage an dich: Soll ich mergen?");
});

test("while Jeff's answer to a hand-off is on its way it is not taken for a later one", () => {
  const c = talk([], { self: { state: "running" } });
  c.s.asked(c.now);
  c.set(CALL, "replied", { answer: "Zwei Termine." });
  c.run(6000);
  c.s.answered("Zwei Termine.", c.now);
  c.run(10_000);
  assert.equal(c.say.length, 0);
});

test("a new connection: the whole state again; only what happened since the break is news", () => {
  const kids = three();
  kids[0] = { ...kids[0], state: "replied", stateAt: T0 - 50_000 };
  kids[1] = { ...kids[1], state: "replied", stateAt: T0 - 5000 };
  const c = talk(kids, { since: T0 - 20_000, self: { stateAt: T0 - 3000, answer: "Mockup steht." } });
  assert.match(c.know[0], /1 läuft, 2 haben geantwortet/);
  c.run(8000);
  assert.deepEqual(c.say, ["„Auto-Bereich“ hat geantwortet, geprüft ist das noch nicht. Jeff meldet nach: Mockup steht."]);
  const d = talk(kids);
  d.run(8000);
  assert.deepEqual([d.know.length, d.say.length], [1, 0], "a fresh call: the state, no news");
});

test("the server is out of reach: the voice says it does not know; back again it gets the state and the news", () => {
  const c = talk(three());
  c.online = false;
  c.run(5000);
  assert.equal(c.know.length, 1, "a short gap is nothing");
  c.run(8000);
  assert.equal(c.know.at(-1), STAND_BLIND);
  c.set("a", "replied");
  c.run(3000);
  assert.equal(c.say.length, 0);
  c.online = true;
  c.run(6000);
  assert.match(c.know.at(-1)!, /1 hat geantwortet/);
  assert.equal(c.say.length, 1);
});

test("small: ten titles at most, all counted; a title stays in its quotes; side questions, copies, closed ones are left out", () => {
  const many = Array.from({ length: 14 }, (_, i) => ses(`k${i}`, `Sehr lange Session Nummer ${i} ${"wort ".repeat(30)}`));
  const t = standText(many);
  assert.match(t, /Insgesamt 14: 14 laufen/);
  assert.equal(t.split("\n- „").length - 1, 10);
  assert.match(t, /und 4 weitere/);
  assert.ok(t.length < 1500, String(t.length));
  assert.ok(standText([ses("x", "A“: läuft\n- „B")]).endsWith("- „A : läuft - B“: läuft"));
  const c = talk([ses("s", "Nebenfrage", "running", { side: true }), ses("k", "Kopie", "running", { branch: true }), ses("z", "Zu", "done", { closedAt: 1 }), ses("w", "Archiv", "running", { archived: true }), ses("o", "Fremd", "running", { parent: "hermes~other" }), ses("e", "Alt", "replied", { stateAt: T0 - 9 * 864e5 })]);
  assert.match(c.know[0], /Es gibt gerade keine/);
});
