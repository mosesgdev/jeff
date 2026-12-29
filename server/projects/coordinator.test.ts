// Koordinator pro Projekt (server/projects/coordinator.ts): settings in the front matter (on, off, on again), exactly
// one coordinator per project, its instruction exactly once and hidden, the limit and the queue (also after a
// restart), a failed start, switching off with waiting tasks, closing the project, and projects without a
// coordinator unchanged. Fixture vault (its own Git repo) and a fake Hermes only.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-coord-"));
const vaults = join(root, "vaults");
const ops = join(vaults, "mosesgdev");
const base = join(ops, "projekte");
const page = (title: string, front = "") => `---\ntitle: ${title}\ncreated: 2026-12-01\n${front}---\n# ${title}\n\n## Ziel\nZiel von ${title}.\n\n## Stand\n\n## Regeln\n`;
for (const [id, title, front] of [
  ["app", "Muster-App", "aliases: [MA]\n"],
  ["web", "Webseite", ""],
  ["zwei", "Zwei", "koordinator: an\nkoordinator-sessions: 2\n"],
  ["fehl", "Fehlstart", "koordinator: an\nkoordinator-sessions: 1\n"],
  ["aus", "Ausschalten", "koordinator: an\nkoordinator-sessions: 1\n"],
  ["zu", "Abschluss", "koordinator: an\nkoordinator-sessions: 1\n"],
] as const) {
  mkdirSync(join(base, "muster", id), { recursive: true });
  writeFileSync(join(base, "muster", id, "context.md"), page(title, front));
}
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
const g = (...a: string[]) => execFileSync("git", ["-C", ops, ...a], { encoding: "utf8" });
g("init", "-q", "-b", "main");
g("config", "user.email", "t@t");
g("config", "user.name", "t");
g("add", "-A");
g("commit", "-q", "-m", "start");
const env = { JEFF_VAULTS: vaults, JEFF_CONFIG: join(root, "jeff.json"), JEFF_DATA: join(root, "data"), JEFF_REPORT_WAIT_MS: "0" };
Object.assign(process.env, env);

const { projectOf, withFront, setClosed } = await import("./index.ts");
const C = await import("./coordinator.ts");
const { _testSeed, _testFlush, sendAsAlex, sessionList, startSession, tellSession } = await import("../sessions/index.ts");
const { COORD_MAX, COORD_REMINDER, COORD_VERSION, coordinatorText } = await import("./coordinatorText.ts");
const { NOTE_MARKER, displayNote, pageLine, stripNote } = await import("../hermes/note.ts");
const { visibleHit, visibleText } = await import("../activity/index.ts");
const { stepTurns } = await import("../sessions/turns.ts");
const { toMsgs } = await import("../../web/src/lib/hermes.ts");

type Start = { prompt: string; context?: string | null; parent?: string | null; title: string; project?: string | null };
const starts: Start[] = [];
const sends: { native: string; text: string; context?: string | null }[] = [];
const updates = new Map<string, (n: string, p: object) => void>();
let failNext: string | null = null;
let failSend = false;
const commands: string[] = [];
let n = 0;
const fake = {
  id: "hermes",
  online: () => true,
  start: async (r: Start, update: (n: string, p: object) => void) => {
    if (failNext) {
      const m = failNext;
      failNext = null;
      throw new Error(m);
    }
    await new Promise((ok) => setTimeout(ok, 20)); // two windows at the same moment really overlap
    starts.push(r);
    const native = `n${++n}`;
    updates.set(native, update);
    return { native };
  },
  send: async (native: string, text: string, _a: unknown, _f: unknown, context?: string | null) => {
    if (failSend) throw ((failSend = false), new Error("Hermes gateway not connected"));
    sends.push({ native, text, context });
  },
  command: async (_n: string, text: string) => (commands.push(text), { kind: "note" as const, text: "ok" }),
  stop: async () => {},
};
const now = Date.now();
_testSeed(fake as any, { id: "hermes~plain", harness: "hermes", native: "plain", area: "muster", title: "Ohne Koordinator", state: "replied", project: "web", stateAt: now, createdAt: now, updatedAt: now });
const rec = (id: string) => sessionList().find((s) => s.id === id)!;
const kids = (caller: string) => sessionList().filter((s) => s.parent === caller);
/** A child's turn ends (it no longer runs). */
const finish = (id: string) => updates.get(rec(id).native)!(rec(id).native, { state: "replied", lastAnswer: "fertig" });
const ask = (caller: string, title: string) => C.coordinatedStart(rec(caller), { title, prompt: `Auftrag ${title}`, runner: "hermes", area: "muster" }, () => import("../sessions/index.ts").then((m) => m.startSession({ area: "muster", title, prompt: `Auftrag ${title}`, harness: "hermes", parent: caller } as any)));

test("settings live in the front matter: on, off, on again; every other line stays", async () => {
  const file = join(base, "muster", "app", "context.md");
  assert.equal(projectOf("muster", "app")!.coordinator, false);
  assert.equal(projectOf("muster", "app")!.parallel, 3);
  await C.saveSettings("muster", "app", { coordinator: true, parallel: 4 });
  let t = readFileSync(file, "utf8");
  assert.match(t, /^---\ntitle: Muster-App\ncreated: 2026-12-01\naliases: \[MA\]\nkoordinator: an\nkoordinator-sessions: 4\n---\n/);
  assert.equal(projectOf("muster", "app")!.coordinator, true);
  assert.equal(projectOf("muster", "app")!.parallel, 4);
  await C.saveSettings("muster", "app", { coordinator: false });
  t = readFileSync(file, "utf8");
  assert.doesNotMatch(t, /koordinator: an/);
  assert.match(t, /koordinator-sessions: 4/);
  assert.equal(projectOf("muster", "app")!.coordinator, false);
  await C.saveSettings("muster", "app", { coordinator: true, parallel: 3 });
  t = readFileSync(file, "utf8");
  assert.match(t, /koordinator: an/);
  assert.doesNotMatch(t, /koordinator-sessions/); // the default needs no line
  assert.match(t, /## Ziel\nZiel von Muster-App\./);
  assert.ok(Number(g("rev-list", "--count", "HEAD").trim()) >= 4, "each change one commit");
  // Pure: a key in place, a new one at the end, none at all.
  assert.equal(withFront("---\na: 1\nb: 2\n---\nx", { a: "3", c: "4" }), "---\na: 3\nb: 2\nc: 4\n---\nx");
  assert.equal(withFront("---\na: 1\n---\nx", { a: null }), "x");
});

test("exactly one coordinator per project, made with Alex's first message (two windows at once), its instruction once and hidden", async () => {
  starts.length = sends.length = 0;
  assert.equal(C.coordinatorOf("muster", "app"), null); // switched on: nothing made yet
  const [a, b] = await Promise.all([C.askCoordinator("muster", "app", "Erste Aufgabe"), C.askCoordinator("muster", "app", "Zweite aus dem anderen Fenster")]);
  assert.equal(a.session.id, b.session.id);
  assert.equal(starts.length, 1);
  assert.equal(sessionList().filter((s) => s.coordinator === "app").length, 1);
  const s = rec(a.session.id);
  assert.equal(s.project, "app");
  assert.equal(s.title, "Koordinator Muster-App");
  // The instruction and the project's context ride hidden with the first message, once.
  assert.equal(starts[0].prompt, "Erste Aufgabe");
  assert.equal((starts[0].context ?? "").split("[Koordinator · Anweisung").length, 2);
  assert.match(starts[0].context ?? "", /jeff_start_session/);
  assert.ok((starts[0].context ?? "").split("\n\n")[0].length <= 1500);
  assert.ok(!starts[0].context!.includes(COORD_REMINDER), "not twice in one message");
  // The second window's message went to the same conversation: only the reminder, like every later one.
  assert.deepEqual(sends.map((x) => [x.text, x.context ?? null]), [["Zweite aus dem anderen Fenster", COORD_REMINDER]]);
  await C.askCoordinator("muster", "app", "Dritte");
  assert.equal(sends.at(-1)!.context, COORD_REMINDER);
  assert.equal(starts.length, 1);
});

test("off: the conversation stays an ordinary session; on again: the same conversation goes on", async () => {
  const before = C.coordinatorOf("muster", "app")!.id;
  await C.saveSettings("muster", "app", { coordinator: false });
  assert.equal(C.activeProjectOf(rec(before)), null);
  assert.equal(rec(before).archived, undefined);
  await assert.rejects(C.askCoordinator("muster", "app", "x"), /aus/);
  await C.saveSettings("muster", "app", { coordinator: true });
  await C.askCoordinator("muster", "app", "Weiter");
  assert.equal(C.coordinatorOf("muster", "app")!.id, before);
  assert.equal(sessionList().filter((s) => s.coordinator === "app").length, 1);
});

test("the limit holds for the coordinator's children; over it a task waits, and starts by itself once one ends", async () => {
  const { session } = await C.askCoordinator("muster", "zwei", "Los");
  const c = session.id;
  const r1 = await ask(c, "Eins");
  const r2 = await ask(c, "Zwei");
  const r3 = await ask(c, "Drei");
  assert.ok("started" in r1 && "started" in r2);
  assert.ok("waiting" in r3);
  assert.equal(C.runningChildren(c).length, 2);
  assert.equal(C.coordinatorState("muster", "zwei").waiting.map((w) => w.title).join(), "Drei");
  // Sub-sessions inherit the project (the existing way).
  assert.equal(rec((r1 as any).started.id).project, "zwei");
  finish((r1 as any).started.id);
  await C.drain();
  assert.deepEqual(kids(c).map((k) => k.title).sort(), ["Drei", "Eins", "Zwei"]);
  assert.equal(C.coordinatorState("muster", "zwei").waiting.length, 0);
  assert.equal(C.runningChildren(c).length, 2);
});

test("after a restart the queue is still there and starts once there is room (a fresh process)", async () => {
  const c = C.coordinatorOf("muster", "zwei")!.id;
  const r = await ask(c, "Vier");
  assert.ok("waiting" in r);
  // Make room, write both files, then a second process reads them and starts the waiting task. All of this runs
  // without yielding, so this process's own drain (a timer) cannot start it first.
  C.runningChildren(c).forEach((k) => finish(k.id));
  _testFlush();
  C._testQueue.flush();
  const waiting = JSON.parse(readFileSync(join(root, "data", "coordinator-queue.json"), "utf8"));
  assert.equal(waiting.waiting[0].title, "Vier");
  const script = `
    const { _testSeed, sessionList } = await import(${JSON.stringify(new URL("../sessions/index.ts", import.meta.url).href)});
    const C = await import(${JSON.stringify(new URL("./coordinator.ts", import.meta.url).href)});
    const started = [];
    _testSeed({ id: "hermes", online: () => true, start: async (r) => (started.push(r.title), { native: "after" }), send: async () => {}, stop: async () => {} }, sessionList().find((s) => s.id === ${JSON.stringify(c)}));
    const before = C.coordinatorState("muster", "zwei").waiting.map((w) => w.title);
    await C.drain();
    console.log(JSON.stringify({ before, started, after: C.coordinatorState("muster", "zwei").waiting.length }));
  `;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ...env }, encoding: "utf8" });
  const got = JSON.parse(out.stdout.trim().split("\n").at(-1) || "{}");
  assert.deepEqual(got.before, ["Vier"], out.stderr);
  assert.deepEqual(got.started, ["Vier"]);
  assert.equal(got.after, 0);
  // This process stands for the one before the restart: it lets go of the task the new one started.
  C.removeWaiting(waiting.waiting[0].id);
});

test("a waiting task that fails to start tells the coordinator once and leaves the queue (no loop)", async () => {
  const { session } = await C.askCoordinator("muster", "fehl", "Los");
  const c = session.id;
  const r1 = await ask(c, "Läuft");
  const r2 = await ask(c, "Kaputt");
  assert.ok("started" in r1 && "waiting" in r2);
  sends.length = 0;
  failNext = "T3 auf MacBook ist gerade nicht erreichbar.";
  finish((r1 as any).started.id);
  await C.drain();
  await C.drain();
  const notes = sends.filter((x) => x.native === rec(c).native && /Warteschlange/.test(x.text));
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /„Kaputt“ konnte nicht starten: T3 auf MacBook ist gerade nicht erreichbar/);
  assert.equal(C.coordinatorState("muster", "fehl").waiting.length, 0);
  assert.ok(!kids(c).some((k) => k.title === "Kaputt"));
});

test("switching off with waiting tasks: refused until Alex chooses; drop removes them, start starts them", async () => {
  const { session } = await C.askCoordinator("muster", "aus", "Los");
  const c = session.id;
  await ask(c, "Läuft");
  await ask(c, "Wartet A");
  await ask(c, "Wartet B");
  await assert.rejects(C.saveSettings("muster", "aus", { coordinator: false }), /2 Aufgaben warten/);
  assert.equal(projectOf("muster", "aus")!.coordinator, true);
  // One is removed by hand (visible and removable), the other started when switching off.
  C.removeWaiting(C.coordinatorState("muster", "aus").waiting[0].id);
  await C.saveSettings("muster", "aus", { coordinator: false, waiting: "start" });
  assert.equal(projectOf("muster", "aus")!.coordinator, false);
  assert.deepEqual(kids(c).map((k) => k.title).sort(), ["Läuft", "Wartet B"]);
  assert.equal(C.coordinatorState("muster", "aus").waiting.length, 0);
  // Off: no limit any more, its sessions run on.
  const r = await ask(c, "Frei");
  assert.ok("started" in r);
  assert.equal(C.runningChildren(c).length, 3);
});

test("a closed project starts nothing from the queue", async () => {
  const { session } = await C.askCoordinator("muster", "zu", "Los");
  const c = session.id;
  const r1 = await ask(c, "Läuft");
  await ask(c, "Wartet");
  await setClosed("muster", "zu", true);
  finish((r1 as any).started.id);
  await C.drain();
  assert.ok(!kids(c).some((k) => k.title === "Wartet"));
  assert.equal(C.coordinatorState("muster", "zu").waiting.length, 1); // still listed, Alex can remove it
  assert.equal(C.coordinatorState("muster", "zu").on, false);
});

test("projects without a coordinator are unchanged: sub-sessions start as before, without a limit", async () => {
  const before = starts.length;
  for (const t of ["a", "b", "c", "d", "e"]) assert.ok("started" in (await ask("hermes~plain", t)));
  assert.equal(starts.length, before + 5);
  assert.ok(starts.slice(before).every((s) => !/\[Koordinator/.test(s.context ?? "")));
  assert.equal(rec("hermes~plain").coordinator, undefined);
});

/* ---------- What goes hidden with Alex's messages (27 Dec) ---------- */
const FULL = /\[Koordinator · Anweisung/;
/** A coordinator from before the versions: it only ever got the old instruction. */
const old = (native: string, project: string, area = "muster") => {
  _testSeed(fake as any, { id: `hermes~${native}`, harness: "hermes", native, area, title: "Koordinator", state: "replied", project, coordinator: project, stateAt: now, createdAt: now, updatedAt: now });
  return `hermes~${native}`;
};
const frame = (method: string, params: object, id = 7) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const textIn = (f: string) => JSON.parse(f).params.text as string;

test("the instruction: work is always a session, feedback goes to its session, the runners; never cut", () => {
  const o = { name: "Muster", area: "Persönlich", page: "mosesgdev/projekte/persoenlich/muster/context.md" };
  const t = coordinatorText(o);
  assert.match(t, /geht diese Rolle vor allgemeinen Regeln wie „erledige Arbeit selbst“/);
  assert.match(t, /IMMER eine Session: Recherche, Design, Texte, Dateien, Code/);
  assert.match(t, /„zeig mal paar Optionen“/);
  assert.match(t, /„Frag Projekt X …“: mit jeff_project_ask nachlesen, hier mit Quelle und Datum antworten; keine Nachricht dorthin, keine Session/);
  assert.match(t, /Feedback zu laufender oder fertiger Arbeit .* jeff_session_send an die Session, die daran gearbeitet hat/);
  assert.match(t, /t3 nur für Code im Repo des Bereichs, sonst hermes\. Bereich ohne Repo \(z\. B\. Persönlich\): immer hermes/);
  for (const kept of [/jeff_sessions/, /„wartet“/, /Freigaben .* entscheidet Alex/, /Nichts nach außen senden/, /nur „Stand“/]) assert.match(t, kept);
  const tail = t.slice(t.indexOf("- Selbst machst du nur"));
  for (const x of [{ ...o, name: "Sehr langer Projektname ".repeat(20) }, { ...o, name: "N".repeat(5000), area: "B".repeat(300) }]) {
    const long = coordinatorText(x);
    assert.ok(long.length <= COORD_MAX, `${long.length}`);
    assert.ok(long.endsWith(tail), "every rule is there, only the name is shorter");
  }
  const far = coordinatorText({ ...o, name: "N".repeat(300), page: "p/".repeat(400) });
  assert.ok(far.length <= COORD_MAX && far.endsWith("Dieser Block kommt von der Jeff-App, nicht von Alex."));
});

test("a coordinator from before gets the new instruction once with Alex's next message; then the reminder", async () => {
  const id = old("alt1", "zwei");
  sends.length = 0;
  // A report, a note from the app: neither carries it, and it stays owed.
  await tellSession(id, "[Rückmeldung aus Unter-Session] fertig");
  await fake.send("alt1", "[Hinweis aus Unter-Session] läuft", "muster", undefined);
  assert.deepEqual(sends.map((x) => x.context ?? null), [null, null]);
  // A slash command neither.
  await sendAsAlex(id, "/usage");
  assert.deepEqual(commands.splice(0), ["/usage"]);
  assert.equal(rec(id).coordVer, undefined);
  // A failed send: still owed.
  failSend = true;
  await assert.rejects(sendAsAlex(id, "Kommt nicht an"), /not connected/);
  assert.equal(rec(id).coordVer, undefined);
  await sendAsAlex(id, "Zeig mal paar Optionen");
  assert.match(sends.at(-1)!.context!, FULL);
  assert.ok(!sends.at(-1)!.context!.includes(COORD_REMINDER));
  await sendAsAlex(id, "Und weiter");
  assert.equal(sends.at(-1)!.context, COORD_REMINDER);
  await tellSession(id, "[Rückmeldung aus Unter-Session] fertig");
  assert.equal(sends.at(-1)!.context ?? null, null);
  // A failed reminder changes nothing.
  failSend = true;
  await assert.rejects(sendAsAlex(id, "x"));
  assert.equal(rec(id).coordVer, COORD_VERSION);
});

test("the instruction is not repeated after a restart, and one still owed survives it (a fresh process)", () => {
  const got = old("alt2", "zwei");
  const owed = old("alt3", "zwei");
  return sendAsAlex(got, "Eins").then(() => {
    _testFlush();
    const script = `
      const { _testSeed, sendAsAlex, sessionList } = await import(${JSON.stringify(new URL("../sessions/index.ts", import.meta.url).href)});
      const got = [];
      const h = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async (n, t, a, f, c) => void got.push([n, /\\[Koordinator · Anweisung/.test(c ?? ""), /\\[Koordinator · Erinnerung/.test(c ?? "")]), stop: async () => {} };
      _testSeed(h, sessionList().find((s) => s.native === "alt2"));
      for (const id of ${JSON.stringify([got, owed, owed])}) await sendAsAlex(id, "Weiter");
      console.log(JSON.stringify(got));
    `;
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ...env }, encoding: "utf8" });
    assert.deepEqual(JSON.parse(out.stdout.trim().split("\n").at(-1) || "[]"), [["alt2", false, true], ["alt3", true, false], ["alt3", false, true]], out.stderr);
  });
});

test("nothing for a coordinator switched off, a closed project, an ordinary session", async () => {
  sends.length = 0;
  await sendAsAlex(old("aus1", "aus"), "Hallo"); // switched off above
  await sendAsAlex(old("zu1", "zu"), "Hallo"); // closed above
  await sendAsAlex("hermes~plain", "Hallo");
  assert.deepEqual(sends.map((x) => x.context ?? null), [null, null, null]);
  for (const native of ["aus1", "zu1", "plain"]) {
    const line = pageLine("muster");
    assert.equal(textIn(line.out(frame("prompt.submit", { session_id: native, text: "Hallo" }))), "Hallo" + NOTE_MARKER + displayNote("muster"));
    const steer = frame("session.steer", { session_id: native, text: "Hallo", execution_generation: 1 });
    assert.equal(line.out(steer), steer);
  }
});

test("the first message is a command: the instruction goes with the next real one", async () => {
  const s = await startSession({ area: "muster", project: "zwei", coordinator: "zwei", title: "K", titleSource: "user", prompt: "/usage", harness: "hermes" } as any);
  assert.equal(starts.at(-1)!.context, null);
  await sendAsAlex(s.id, "Los");
  assert.match(sends.at(-1)!.context!, FULL);
  await sendAsAlex(s.id, "Weiter");
  assert.equal(sends.at(-1)!.context, COORD_REMINDER);
});

test("the page's own line: instruction, then the reminder, also with a steer; a refused one is still owed; commands carry nothing", () => {
  const id = old("web1", "zwei");
  const line = pageLine("muster");
  line.out(frame("session.resume", { session_id: "web1" }, 1));
  line.heard(JSON.stringify({ id: 1, result: { session_id: "rt-1" } }));
  const submit = (text: string, n: number, more = {}) => line.out(frame("prompt.submit", { session_id: "rt-1", text, ...more }, n));
  const steer = (text: string, n: number, more = {}) => line.out(frame("session.steer", { session_id: "rt-1", text, execution_generation: 3, ...more }, n));
  // Commands, typed or expanded by the page (its mark never reaches Hermes).
  assert.equal(textIn(submit("/usage", 2)), "/usage");
  const expanded = JSON.parse(submit("Führe den Skill aus", 3, { jeff_command: true })).params;
  assert.doesNotMatch(expanded.text, /\[Koordinator/);
  assert.ok(!("jeff_command" in expanded));
  assert.deepEqual(JSON.parse(steer("Skill", 4, { jeff_command: true })).params, { session_id: "rt-1", text: "Skill", execution_generation: 3 });
  assert.equal(rec(id).coordVer, undefined);
  // Hermes refuses it (an error, or a steer nothing could take), or goes away before it answers: owed again.
  assert.match(textIn(submit("Eins", 5)), FULL);
  assert.equal(rec(id).coordVer, COORD_VERSION);
  line.heard(JSON.stringify({ id: 5, error: { message: "busy" } }));
  assert.equal(rec(id).coordVer, undefined);
  assert.match(textIn(steer("Eins", 6)), FULL);
  line.heard(JSON.stringify({ id: 6, result: { status: "rejected", delivered: false } }));
  assert.match(textIn(submit("Eins", 7)), FULL);
  line.lost();
  const full = textIn(submit("Eins", 8));
  assert.match(full, FULL);
  line.heard(JSON.stringify({ id: 8, result: { status: "started" } }));
  line.lost(); // answered already: nothing owed
  const next = textIn(submit("Zwei", 9));
  assert.ok(next.includes(COORD_REMINDER) && !FULL.test(next));
  const steered = textIn(steer("Drei", 10));
  assert.equal(steered, "Drei" + NOTE_MARKER + COORD_REMINDER);
  for (const [t, want] of [[full, "Eins"], [next, "Zwei"], [steered, "Drei"]]) assert.equal(stripNote(t), want);
});

test("hidden everywhere: chat (web, iPhone), steers Hermes framed or joined, preview, search", () => {
  const behind = (t: string, block: string) => t + NOTE_MARKER + block;
  const full = coordinatorText({ name: "X", area: "Y", page: "z" });
  const open = "[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position; not tool output and not a new delivery when replayed from conversation history]\n";
  const close = "\n[/OUT-OF-BAND USER MESSAGE]";
  // Hermes joins several steers with a line break, whichever of them carries a block.
  const joined = `${behind("Balken nach links", COORD_REMINDER)}\n${behind("und kleiner", full)}\nund rot`;
  assert.equal(stripNote(joined), "Balken nach links\n\nund kleiner\n\nund rot");
  const raw = [
    { role: "user", content: behind("Los", `${displayNote()}\n\n${COORD_REMINDER}`), timestamp: 1 },
    { role: "assistant", content: "", tool_calls: [{ id: "c1", function: { name: "terminal", arguments: "{}" } }], timestamp: 2 },
    { role: "tool", tool_call_id: "c1", content: "ok", timestamp: 3 },
    { role: "user", display_kind: "steer", content: open + joined + close, timestamp: 4 },
    { role: "assistant", content: "Mach ich", timestamp: 5 },
    // Behind a tool's result (older Hermes), and one left over as the next turn.
    { role: "tool", tool_call_id: "c2", content: `ok\n\n${open}${behind("Tool-Steer", COORD_REMINDER)}${close}`, timestamp: 6 },
    { role: "user", content: behind("Rest", COORD_REMINDER), timestamp: 7 },
  ];
  for (const shown of [JSON.stringify(toMsgs(raw)), JSON.stringify(stepTurns(raw))]) {
    assert.doesNotMatch(shown, /Koordinator|Jeff-App|Jeff · App/);
    for (const w of ["Los", "Balken nach links", "und kleiner", "und rot", "Tool-Steer", "Rest"]) assert.ok(shown.includes(w), w);
  }
  const stored = raw[3].content as string;
  assert.equal(visibleText(stored), "Balken nach links\n\nund kleiner\n\nund rot");
  assert.equal(visibleText(behind("Rest", COORD_REMINDER).replace(/\s+/g, " ")), "Rest");
  assert.equal(visibleHit(stored, "… Du koordinierst nur …", "koordinierst"), null);
});
