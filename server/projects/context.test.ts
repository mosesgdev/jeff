// Projektkontext beim Start: a session in a project gets its context block (Ziel, Stand, Regeln, the titles of its
// facts) exactly once, behind the app's hidden note; once more after a move to another project; never for sessions
// from before; never for an empty template or an unreadable vault. Fixture vault only.
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-ctx-"));
const vaults = join(root, "vaults");
const bereich = join(vaults, "mosesgdev", "projekte", "muster");
for (const d of ["website", "vorlage", "riesig", "ohne", "memory"]) mkdirSync(join(bereich, d), { recursive: true });
writeFileSync(join(bereich, "context.md"), "# Muster\n");
writeFileSync(join(bereich, "website", "context.md"), "---\ntitle: Website\n---\n# Website\n\n## Ziel\nNeue Website bis März live.\n\n## stand\nEntwurf steht, Texte fehlen.\n\n## REGELN\n- Nur Entwürfe, nichts veröffentlichen.\n");
writeFileSync(join(bereich, "vorlage", "context.md"), "---\ntitle: Vorlage\ncreated: 2026-12-01\n---\n# Vorlage\n\n## Ziel\n\n## Stand\n\n## Regeln\n");
writeFileSync(join(bereich, "ohne", "context.md"), "# Ohne\n\nNotizen zum Projekt.\n");
const long = (w: string, n: number) => Array.from({ length: n }, (_, i) => `${w} ${i} mit etwas mehr Text, damit es zählt.`).join("\n");
writeFileSync(join(bereich, "riesig", "context.md"), `# Riesig\n\n## Ziel\n${long("Ziel", 80)}\n\n## Stand\n${long("Stand", 400)}\n\n## Regeln\n${long("Regel", 80)}\n`);
for (let i = 0; i < 100; i++) writeFileSync(join(bereich, "memory", `fakt-${i}.md`), `---\nname: Fakt Nummer ${i} über etwas Wichtiges im Projekt\ndescription: Beschreibung ${i}\nproject: riesig\ncreated: 2026-12-${String((i % 20) + 1).padStart(2, "0")}\n---\nGeheimer Volltext ${i}, der nie mitgeht.\n`);
writeFileSync(join(bereich, "memory", "web.md"), "---\nname: Hosting liegt bei Anbieter X\nproject: Website\n---\nVolltext Hosting.\n");
writeFileSync(join(bereich, "memory", "allgemein.md"), "---\nname: Bürozeiten\n---\nVolltext.\n");
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }, { id: "t3b", label: "T3 Bereich", t3: { host: "mac", folder: "/x/repo" } }] }));
process.env.JEFF_VAULTS = vaults;
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { projectBrief } = await import("./index.ts");
const { BRIEF_MAX_CHARS, tokensOf, parsePage, pageTemplate } = await import("./page.ts");
const { _testSeed, startSession, setSessionProject, moveSession, sessionList } = await import("../sessions/index.ts");
const { withNote, contextDue, NOTE_MARKER, stripNote } = await import("../hermes/note.ts");
const { stripAppNote, stripAppNoteJson } = await import("../../web/src/lib/appNote.ts");
const { visibleHit } = await import("../activity/index.ts");

type Sent = { native: string; text: string; context: string | null | undefined };
const starts: { prompt: string; context: string | null | undefined }[] = [];
const sends: Sent[] = [];
const fake = (id: string) => ({
  id,
  online: () => true,
  start: async (req: { prompt: string; context?: string | null }) => (starts.push({ prompt: req.prompt, context: req.context }), { native: `n${Math.random().toString(36).slice(2, 8)}` }),
  send: async (native: string, text: string, _a?: unknown, _f?: unknown, context?: string | null) => void sends.push({ native, text, context }),
  stop: async () => {},
});
const now = Date.now();
const hermes = fake("hermes");
_testSeed(hermes as any, { id: "hermes~alt", harness: "hermes", native: "alt", area: "muster", title: "Alt", state: "replied", project: "website", stateAt: now, createdAt: now - 9e6, updatedAt: now });
_testSeed(fake("t3-mac") as any, { id: "t3-mac~alt", harness: "t3-mac", native: "alt", area: "t3b", title: "Alt T3", state: "replied", stateAt: now, createdAt: now, updatedAt: now });
const rec = (id: string) => sessionList().find((s) => s.id === id)!;

test("the block: Ziel, Stand, Regeln, facts by title and path only, the page's path, the hint", () => {
  const b = projectBrief("muster", "website")!;
  assert.ok(b);
  assert.match(b.text, /Projekt: Website \(Bereich Muster\)/);
  assert.match(b.text, /Neue Website bis März live/);
  assert.match(b.text, /Entwurf steht/);
  assert.match(b.text, /Nur Entwürfe/);
  assert.match(b.text, /- Hosting liegt bei Anbieter X: ~\/vaults\/mosesgdev\/projekte\/muster\/memory\/web\.md/);
  assert.doesNotMatch(b.text, /Volltext|Bürozeiten/);
  assert.match(b.text, /~\/vaults\/mosesgdev\/projekte\/muster\/website\/context\.md/);
  assert.match(b.text, /nur bei Bedarf/);
  console.log(`  start context (Website): ${b.chars} chars ≈ ${b.tokens} tokens`);
});

test("budget: a very long context.md and 100 facts stay under 1,500 tokens; the cut is named", () => {
  const b = projectBrief("muster", "riesig")!;
  assert.ok(b.chars <= BRIEF_MAX_CHARS, `${b.chars}`);
  assert.ok(tokensOf(b.text.length) <= 1500 && b.tokens <= 1500);
  assert.match(b.text, /Gekürzt/);
  assert.doesNotMatch(b.text, /Geheimer Volltext/);
  // Facts go first, the rules last.
  assert.match(b.text, /Regel 0/);
  console.log(`  start context (very long): ${b.chars} chars ≈ ${b.tokens} tokens`);
});

test("nothing for an empty template, the old one-line template, no project, an unknown one or an unreadable vault", () => {
  assert.equal(projectBrief("muster", "vorlage"), null);
  assert.equal(projectBrief("muster", "ohne"), null);
  assert.equal(projectBrief("muster", null), null);
  assert.equal(projectBrief("muster", "gibts-nicht"), null);
  assert.equal(projectBrief("t3b", "website"), null);
  assert.equal(parsePage(pageTemplate("Neu", "2026-12-22")).empty, true);
  const f = join(bereich, "website", "context.md");
  chmodSync(f, 0o000);
  try {
    assert.equal(projectBrief("muster", "website"), null);
  } finally {
    chmodSync(f, 0o644);
  }
});

test("start from the Composer, jeff_start_session or a child: once, with the first message", async () => {
  starts.length = sends.length = 0;
  const s = await startSession({ area: "muster", title: "Texte", titleSource: "user", prompt: "Schreib die Startseite", project: "website" });
  assert.match(starts[0].context!, /Projekt: Website/);
  assert.equal(rec(s.id).ctxSent, "website");
  assert.ok(!rec(s.id).ctxDue);
  await hermes.send(s.native, "Und jetzt die Über-uns-Seite", "muster");
  assert.equal(sends.at(-1)!.context, null);
  // A child inherits the project, and with it the block.
  const k = await startSession({ area: "muster", title: "Kind", titleSource: "user", prompt: "x", parent: s.id });
  assert.match(starts.at(-1)!.context!, /Projekt: Website/);
  assert.equal(rec(k.id).project, "website");
  // No project, or an empty template: nothing.
  await startSession({ area: "muster", title: "Lose", titleSource: "user", prompt: "x" });
  await startSession({ area: "muster", title: "Leer", titleSource: "user", prompt: "x", project: "vorlage" });
  assert.equal(starts.at(-2)!.context, null);
  assert.equal(starts.at(-1)!.context, null);
});

test("a slash command first: the block waits for the next real message, then goes once", async () => {
  starts.length = sends.length = 0;
  const s = await startSession({ area: "muster", title: "Usage", titleSource: "user", prompt: "/usage", project: "website" });
  assert.equal(starts[0].context, null);
  assert.equal(rec(s.id).ctxDue, "website");
  await hermes.send(s.native, "/model", "muster");
  assert.equal(sends.at(-1)!.context, null);
  await hermes.send(s.native, "Los geht's", "muster");
  assert.match(sends.at(-1)!.context!, /Projekt: Website/);
  await hermes.send(s.native, "Weiter", "muster");
  assert.equal(sends.at(-1)!.context, null);
});

test("moved to another project: its block goes once with the next message; out of every project: nothing", async () => {
  const s = await startSession({ area: "muster", title: "Wechsel", titleSource: "user", prompt: "x", project: "website" });
  setSessionProject(s.id, "riesig");
  assert.equal(rec(s.id).ctxDue, "riesig");
  await hermes.send(s.native, "Jetzt hier", "muster");
  assert.match(sends.at(-1)!.context!, /Projekt: Riesig/);
  assert.equal(rec(s.id).ctxSent, "riesig");
  await hermes.send(s.native, "Weiter", "muster");
  assert.equal(sends.at(-1)!.context, null);
  setSessionProject(s.id, "website");
  setSessionProject(s.id, null);
  await hermes.send(s.native, "Ohne", "muster");
  assert.equal(sends.at(-1)!.context, null);
  setSessionProject(s.id, "website");
  moveSession(s.id, null);
  await hermes.send(s.native, "Woanders", null);
  assert.equal(sends.at(-1)!.context, null);
});

test("sessions from before get nothing afterwards (neither marker)", async () => {
  await hermes.send("alt", "Hallo", "muster");
  assert.equal(sends.at(-1)!.context, null);
  assert.equal(contextDue("alt", "Hallo"), null);
});

test("the page's own Hermes line (bridge): once, by the stored session id, inside the note", async () => {
  const s = await startSession({ area: "muster", title: "Bridge", titleSource: "user", prompt: "/usage", project: "website" });
  const frame = (text: string) => JSON.stringify({ jsonrpc: "2.0", id: 7, method: "prompt.submit", params: { session_id: "runtime-1", text } });
  const map = new Map([["runtime-1", s.native]]);
  const due = (text: string, sid: string) => contextDue(map.get(sid) ?? sid, text)?.text ?? null;
  const one = JSON.parse(withNote(frame("Erste echte Nachricht"), "muster", due)).params.text as string;
  assert.match(one, /\[Jeff · App\][\s\S]*Projektkontext[\s\S]*Projekt: Website/);
  assert.equal(stripNote(one), "Erste echte Nachricht");
  const two = JSON.parse(withNote(frame("Zweite"), "muster", due)).params.text as string;
  assert.doesNotMatch(two, /Projektkontext/);
  assert.equal(rec(s.id).ctxSent, "website");
});

test("T3: start and a later send carry the block once, behind the app note", async () => {
  const { T3Harness } = await import("../sessions/t3.ts");
  const posted: any[] = [];
  const t3 = new T3Harness({ id: "mac", url: "http://127.0.0.1:1" } as any) as any;
  t3.post = async (path: string, body: any) => (posted.push({ path, body }), { id: "th1" });
  t3.get = async () => ({});
  await t3.start({ area: "t3b", title: "x", prompt: "Mach das", folder: "/x/repo", context: "BLOCK" }, () => {});
  assert.equal(posted[0].body.prompt, "Mach das" + NOTE_MARKER + "BLOCK");
  assert.equal(stripAppNote(posted[0].body.prompt), "Mach das");
  await t3.send("th1", "Weiter", "t3b", [], "BLOCK2");
  await t3.send("th1", "Noch was", "t3b", [], null);
  const bodies = JSON.stringify(posted.slice(1).map((p) => p.body));
  assert.equal(bodies.split("BLOCK2").length, 2);
  assert.match(bodies, /Noch was"/);
});

test("the block never shows: transcripts, previews, SSE lines, search", () => {
  const sent = "Bitte prüfen" + NOTE_MARKER + "[Projektkontext]\nZiel: geheim";
  assert.equal(stripAppNote(sent), "Bitte prüfen");
  assert.equal(stripAppNote("Bitte prüfen [Jeff · App] [Projektkontext] Ziel: geheim"), "Bitte prüfen");
  const line = "data: " + JSON.stringify({ kind: "user", text: sent, at: 1 });
  assert.deepEqual(JSON.parse(stripAppNoteJson(line).slice(6)), { kind: "user", text: "Bitte prüfen", at: 1 });
  assert.equal(visibleHit(sent, "… Ziel: geheim", "geheim"), null);
  assert.match(visibleHit(sent, "Bitte [Jeff · App] …", "prüfen")!, /Bitte prüfen/);
  assert.equal(visibleHit("normal", "snip", "normal"), "snip");
});
