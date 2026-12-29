// A call finds its Bereich (Alex, 29 Dec; server/projects/callTopic.ts, callSaid/callEnded/sweepCalls in
// server/sessions/index.ts): after a few sentences, never by the greeting; at the latest when it ends; a hearing check
// sets and asks nothing. One answered try per call, also over a restart. Fixture vault and a fake model only.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-call-"));
const base = join(root, "vaults", "mosesgdev", "projekte");
for (const [path, title, goal] of [["kunde", "Kunde", "Software für Zahnärzte."], ["kunde/website", "Website", "Neue Website."], ["kunde/shop", "Shop", "Bestellungen."], ["privat", "Privat", "Familie."]]) {
  mkdirSync(join(base, path), { recursive: true });
  writeFileSync(join(base, path, "context.md"), `---\ntitle: ${title}\n---\n# ${title}\n\n## Ziel\n${goal}\n`);
}
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "kunde", label: "Kunde" }, { id: "privat", label: "Privat" }] }));
process.env.JEFF_VAULTS = join(root, "vaults");
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { _testAsk } = await import("./auto.ts");
const { callText, contentWords, enough, something } = await import("./callTopic.ts");
const S = await import("../sessions/index.ts");
const { dispatch } = await import("../core/http.ts");
const { voiceRoutes } = await import("../voice/index.ts");
const { isTalk } = await import("../meetings/talk.ts");

const HEAR = "Hallo Jeff, kannst du mich hören?";
const TOPIC = "Auf der neuen Website für den Kunden fehlen auf der Startseite noch die Texte über das Team";
const MORE = "Schreib bitte drei Vorschläge für die Überschrift und leg die Bilder vom letzten Termin dazu, damit wir morgen auswählen";
const NOTE = "\n\n--- Attached Context ---\n[Ansicht in der Jeff-App]\nOffen ist der Bereich Privat, Seite Familie, mit vielen Wörtern dazu, die kein Beleg sind.";

const asked: { i: string; input: string }[] = [];
const answer = (list: (string | Error)[], wait = 0) => {
  let n = 0;
  asked.length = 0;
  _testAsk(async (i, input) => {
    asked.push({ i, input });
    const a = list[Math.min(n++, list.length - 1)];
    await new Promise((r) => setTimeout(r, wait));
    if (a instanceof Error) throw a;
    return a;
  });
};
const sent: string[] = [];
const fake = { id: "hermes", online: () => true, start: async () => ({ native: `c${Math.random().toString(36).slice(2, 9)}` }), send: async (_n: string, t: string) => void sent.push(t), stop: async () => {} };
const seed = (id: string, o: Record<string, unknown> = {}) => S._testSeed(fake as any, { id: `hermes~${id}`, harness: "hermes", native: id, area: null, title: id, state: "replied", stateAt: 1, seenAt: 2, createdAt: 1, updatedAt: 1, ...o } as any);
seed("alt", { area: "kunde", createdAt: 5 });
const rec = (id: string) => S.sessionList().find((s) => s.id === id)!;
S.sessionRoutes();
voiceRoutes();
const app = createServer(async (req, res) => { if (!(await dispatch(req, res))) res.writeHead(404).end(); });
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
after(() => void (app.close(), app.closeAllConnections()));
const post = async (path: string, body: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.ok(r.ok, `${path} ${r.status}`);
  return (await r.json()) as any;
};
/** A call as the clients start it, with its first words. */
const call = async (prompt: string, more: Record<string, unknown> = {}) => (await post("/api/sessions/start", { area: null, title: "Gespräch mit Jeff", titleSource: "derived", prompt, voice: true, call: true, ...more })).id as string;
const say = (id: string, text: string) => post("/api/sessions/voice", { id, text });
const hangUp = (id: string, broke = false) => post("/api/voice/ended", { session: id, broke });
const idle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
async function sorted(id: string) {
  for (const t0 = Date.now(); rec(id).callSort && Date.now() - t0 < 3000; ) await idle(5);
  assert.ok(!rec(id).callSort, "sorted");
  return rec(id);
}
const place = (id: string) => [rec(id).area, rec(id).project ?? null, rec(id).areaAsk ?? null, !!rec(id).throwaway];
const NOTHING = [null, null, null, false];

test("greetings and hearing checks carry no words, a topic does", () => {
  for (const t of [HEAR, "Hey, kannst du mich jetzt besser hören? Hörst du mich?", "Test, Test, eins zwei drei.", "Guten Morgen Jeff, wie geht's dir?", "Can you hear me? Hello?", "Bist du noch da?", "Ja, okay, passt, danke.", "Hallo" + NOTE]) assert.equal(contentWords(t), 0, t);
  assert.ok(contentWords(TOPIC) >= 10);
  assert.equal(enough([HEAR, "Ja, perfekt."]), false);
  assert.equal(enough([`${TOPIC}. ${MORE}`]), false, "never on the first message alone");
  assert.equal(enough([HEAR, TOPIC]), false);
  assert.equal(enough([HEAR, TOPIC, MORE]), true);
  assert.equal(something([HEAR]), false);
  assert.equal(something([HEAR, "Neue Texte schreiben"]), true);
  assert.equal(callText([HEAR, TOPIC + NOTE, "@image:/Users/x/bild.png\n" + MORE]), `${TOPIC} / ${MORE}`);
});

test("a hearing check alone: nothing set, nothing asked, also when it ends", async () => {
  answer(["klar kunde"]);
  const id = await call(HEAR);
  await say(id, "Ja, super, danke. Tschüss!");
  await hangUp(id);
  S.sweepCalls(Date.now() + 2 * S.CALL_QUIET_MS);
  await idle();
  assert.equal(asked.length, 0);
  assert.deepEqual(place(id), NOTHING);
  assert.equal(rec(id).call, true);
});

test("the topic comes with the third message: sorted then, by Alex's words only, once, without a word to the voice", async () => {
  answer(["klar kunde/website"]);
  sent.length = 0;
  const id = await call(HEAR + NOTE);
  await say(id, TOPIC + NOTE);
  await idle();
  assert.equal(asked.length, 0, "not yet");
  await say(id, MORE);
  const r = await sorted(id);
  assert.deepEqual([r.area, r.project, r.areaAuto, r.projectAuto, r.ctxDue], ["kunde", "website", true, true, "website"]);
  assert.equal(asked.length, 2);
  assert.match(asked[0].i, /voice call/);
  assert.match(asked[0].input, /Startseite/);
  assert.doesNotMatch(asked[0].input, /Ansicht in der Jeff-App|Seite Familie|kannst du mich/);
  await say(id, MORE);
  await hangUp(id);
  S.sweepCalls(Date.now() + 2 * S.CALL_QUIET_MS);
  await idle();
  assert.equal(asked.length, 2, "one run per call");
  assert.equal(sent.length, 0);
});

test("unclear: the question waits, the call goes on; wegwerf: nothing at all, never archived", async () => {
  answer(["klar kunde", "klar privat"]);
  const a = await call(TOPIC);
  await say(a, MORE);
  assert.deepEqual((await sorted(a)).areaAsk, [{ area: "kunde", project: null }, { area: "privat", project: null }]);
  assert.deepEqual([rec(a).area, rec(a).state], [null, "running"]);
  answer(["wegwerf"]);
  const b = await call(TOPIC);
  await say(b, MORE);
  await sorted(b);
  assert.deepEqual(place(b), NOTHING);
});

test("time limit and errors set nothing and are tried again, three times at most", async () => {
  S._testAutoLimit(30);
  answer(["klar kunde"], 80);
  const a = await call(TOPIC);
  await say(a, MORE);
  await idle(120);
  assert.deepEqual([place(a), rec(a).callSort?.tries], [NOTHING, 1]);
  S._testAutoLimit(null);
  answer(["klar kunde"]);
  await hangUp(a);
  assert.equal((await sorted(a)).area, "kunde");
  answer([new Error("weg")]);
  const b = await call(TOPIC);
  for (let i = 0; i < 5; i++) (await say(b, MORE), await idle(15));
  assert.equal(asked.length, 6);
  assert.ok(!rec(b).callSort);
  assert.deepEqual(place(b), NOTHING);
});

test("Alex chooses while it is sorted or before: his choice stays, also Ohne Bereich and the archive", async () => {
  answer(["klar kunde/website"], 60);
  const ids = [await call(TOPIC), await call(TOPIC), await call(TOPIC), await call(HEAR)];
  for (const id of ids.slice(0, 3)) await say(id, MORE);
  S.moveSession(ids[0], "privat");
  S.moveSession(ids[1], null);
  S.archiveSession(ids[2], true);
  S.moveSession(ids[3], null);
  await say(ids[3], TOPIC);
  await say(ids[3], MORE);
  await hangUp(ids[3]);
  await idle(150);
  assert.deepEqual(ids.map((id) => place(id)), [["privat", null, null, false], NOTHING, NOTHING, NOTHING]);
  assert.equal(asked.length, 6, "the last one was never asked");
});

test("hung up before the threshold: one try with what was said; a broken line waits, its call may go on", async () => {
  answer(["klar kunde"]);
  const a = await call("Schreib mir neue Texte für die Website");
  await hangUp(a, true);
  await idle();
  assert.equal(asked.length, 0);
  S.sweepCalls();
  await idle();
  assert.equal(asked.length, 0, "only after a while");
  await hangUp(a);
  assert.equal((await sorted(a)).area, "kunde");
  // The app was closed: nobody says that the call is over.
  answer(["klar privat"]);
  const b = await call("Schreib mir neue Texte für die Website");
  S.sweepCalls(Date.now() + S.CALL_QUIET_MS + 1000);
  assert.equal((await sorted(b)).area, "privat");
});

test("a restart in the middle: what was said is on the record, and it is sorted once", async () => {
  // As the file has it after a restart: said, not sorted, no run alive.
  seed("neustart", { call: true, voice: 2, callSort: { said: [HEAR, TOPIC], at: Date.now() } });
  answer(["klar kunde"]);
  await say("hermes~neustart", MORE);
  assert.equal((await sorted("hermes~neustart")).area, "kunde");
  assert.match(asked[0].input, /Startseite.*Überschrift/s);
  // Sorted before the restart: never again.
  seed("fertig", { call: true, area: "kunde", areaAuto: true });
  answer(["klar privat"]);
  await say("hermes~fertig", TOPIC);
  await say("hermes~fertig", MORE);
  await hangUp("hermes~fertig");
  await idle();
  assert.equal(asked.length, 0);
});

test("a Bereich without a project: only the project, and only when both answers name it", async () => {
  answer(["website"]);
  const a = await call(TOPIC, { area: "kunde" });
  await say(a, MORE);
  const r = await sorted(a);
  assert.deepEqual([r.area, r.project, r.projectAuto, !!r.areaAuto, r.ctxDue], ["kunde", "website", true, false, "website"]);
  assert.equal(asked.length, 2);
  answer(["website", "shop"]);
  const b = await call(TOPIC, { area: "kunde" });
  await say(b, MORE);
  assert.deepEqual([(await sorted(b)).area, rec(b).project ?? null, rec(b).areaAsk ?? null], ["kunde", null, null]);
  const c = await call(TOPIC, { area: "kunde", project: "shop" });
  assert.equal(rec(c).callSort, undefined, "nothing to find");
});

test("beside a session (voiceFrom): its Bereich stays, the project is found; an older client's call counts too", async () => {
  answer(["shop"]);
  const id = await call(TOPIC, { area: "kunde", voiceFrom: "hermes~alt", call: undefined });
  await say(id, MORE);
  const r = await sorted(id);
  assert.deepEqual([r.call, r.voiceFrom, r.area, r.project], [true, "hermes~alt", "kunde", "shop"]);
  assert.equal(rec(await call(HEAR, { call: undefined })).call, true, "iPhone and watch before build 111");
});

test("dictation is no call; typing in a call leaves it one, and does not count as said", async () => {
  answer(["klar kunde"]);
  const typed = (await post("/api/sessions/start", { area: null, title: "Texte", titleSource: "user", prompt: TOPIC, voice: true })).id;
  await say(typed, MORE);
  assert.deepEqual([rec(typed).call, rec(typed).callSort, rec(typed).voice], [undefined, undefined, 2]);
  const id = await call(HEAR);
  await post(`/api/sessions/${encodeURIComponent(id)}/send`, { text: `${TOPIC}. ${MORE}` });
  assert.deepEqual([rec(id).call, rec(id).callSort?.said.length], [true, 1]);
  await post(`/api/sessions/${encodeURIComponent(id)}/send`, { text: TOPIC, voice: true });
  assert.equal(rec(id).callSort?.said.length, 2);
});

test("its Unter-Sessions keep their own place; Meetings sees the call as before", async () => {
  answer(["klar kunde/website"]);
  const id = await call(TOPIC);
  seed("kind-a", { parent: id, area: "privat" });
  seed("kind-b", { parent: id, area: "kunde", project: "shop" });
  seed("kind-c", { parent: id });
  await say(id, MORE);
  await sorted(id);
  assert.deepEqual(["kind-a", "kind-b", "kind-c"].map((k) => [rec(`hermes~${k}`).area, rec(`hermes~${k}`).project ?? null]), [["privat", null], ["kunde", "shop"], [null, null]]);
  assert.equal(isTalk(rec(id) as any, 2), isTalk({ ...rec(id), call: undefined } as any, 2));
  assert.ok(!readFileSync(new URL("../meetings/talk.ts", import.meta.url), "utf8").includes(".call"));
});

test("old calls: only the phone's own line behind the context mark or voiceFrom proves one", async () => {
  const { callProof } = await import("../sessions/callProof.ts");
  const { placeHint } = await import("../../web/src/lib/place.ts");
  const { withOrigin } = await import("../../web/src/lib/voiceOrigin.ts");
  const hint = placeHint({ page: "Jeff", project: null, session: null } as any)!;
  const h = { harness: "hermes" } as any;
  assert.ok(callProof(h, withOrigin("Hallo", hint)));
  assert.ok(callProof({ ...h, voiceFrom: "hermes~a" }, "Hallo"));
  assert.equal(callProof(h, `Was heißt das? ${hint}`), null);
  assert.equal(callProof({ ...h, voice: 9 }, "Gespräch mit Jeff"), null);
  assert.equal(callProof({ ...h, parent: "hermes~a" }, withOrigin("Hallo", hint)), null);
});
