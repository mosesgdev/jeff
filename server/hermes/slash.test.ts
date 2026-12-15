// Slash commands in Jeff's composers: run as commands (slash.exec / command.dispatch, Hermes Desktop's route),
// never sent to the model as text; the menu comes from the gateway's commands.catalog.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-slash-"));
const { runSlash, isSlash, parseSlash, menuFromCatalog, filterCommands, menuQuery } = await import("../../web/src/lib/slash.ts");
const { gatewayClient } = await import("./client.ts");
const { HermesHarness } = await import("../sessions/hermes.ts");
const { commandMenu, notesOf, withNotes } = await import("./commands.ts");

type Call = { m: string; p: any };
/** A fake gateway: answers by method, records every call. */
function fakeGw(answers: Record<string, (p: any) => any>) {
  const calls: Call[] = [];
  const rpc = async (m: string, p: any = {}) => {
    calls.push({ m, p });
    const f = answers[m];
    if (!f) throw new Error(`unexpected ${m}`);
    return f(p);
  };
  return { calls, rpc };
}
const fail = (msg: string) => () => {
  throw new Error(msg);
};

test("what counts as a command", () => {
  assert.ok(isSlash("/usage"));
  assert.ok(isSlash("/goal fix the leak\nand more"));
  assert.ok(!isSlash("/usr/local/bin ist voll"));
  assert.ok(!isSlash("bitte /usage"));
  assert.ok(!isSlash("/"));
  assert.deepEqual(parseSlash("/Goal  zwei  Wörter "), { name: "goal", arg: "zwei  Wörter" });
});

test("/usage runs slash.exec and answers a note, nothing goes to the model", async () => {
  const g = fakeGw({ "slash.exec": () => ({ type: "exec", output: "No usage data available for this session." }) });
  const r = await runSlash(g.rpc, "rt1", "/usage");
  assert.deepEqual(r, { kind: "note", text: "No usage data available for this session." });
  assert.deepEqual(g.calls.map((c) => c.m), ["slash.exec"]);
  assert.equal(g.calls[0].p.command, "usage");
});

test("a skill falls back to command.dispatch and becomes a turn with the typed text shown", async () => {
  const g = fakeGw({
    "slash.exec": fail("skill command: use command.dispatch for /agent-activity"),
    "command.dispatch": (p) => ({ type: "skill", name: p.name, message: `[IMPORTANT: The user has invoked the "${p.name}" skill …] ${p.arg}` }),
  });
  const r = await runSlash(g.rpc, "rt1", "/agent-activity was lief gestern");
  assert.equal(r.kind, "send");
  assert.equal(r.kind === "send" && r.display, "/agent-activity was lief gestern");
  assert.match(r.kind === "send" ? r.message : "", /invoked the "agent-activity" skill/);
  assert.deepEqual(g.calls.at(-1)!.p, { session_id: "rt1", name: "agent-activity", arg: "was lief gestern" });
});

test("an unknown command is a clear note and nothing is sent", async () => {
  const g = fakeGw({ "slash.exec": fail("unsupported_command"), "command.dispatch": fail("unsupported_command"), "commands.catalog": () => ({ canon: { "/usage": "/usage" }, skills: {} }) });
  const r = await runSlash(g.rpc, "rt1", "/foobarxyz");
  assert.deepEqual(r, { kind: "note", bad: true, text: "Unbekannter Befehl /foobarxyz. Nichts gesendet." });
  assert.ok(!g.calls.some((c) => c.m === "prompt.submit"));
});

test("/compact runs session.compress like Desktop (the slash worker refuses it)", async () => {
  const g = fakeGw({ "session.compress": () => ({ status: "compressed", summary: { headline: "Compressed 40 → 6 messages", token_line: "~52k → ~9k tokens" } }) });
  const r = await runSlash(g.rpc, "rt1", "/compact");
  assert.deepEqual(r, { kind: "note", text: "Compressed 40 → 6 messages\n~52k → ~9k tokens", bad: false, refresh: true });
  assert.deepEqual(g.calls.map((c) => c.m), ["session.compress"]);
});

test("/model <name> switches this session's model through config.set", async () => {
  const g = fakeGw({ "config.set": (p) => ({ key: "model", value: p.value }) });
  const r = await runSlash(g.rpc, "rt1", "/model gpt-5.5");
  assert.equal(g.calls[0].p.value, "gpt-5.5 --session");
  assert.equal(r.kind === "note" && r.text, "Modell gewechselt: gpt-5.5.");
});

// ---- the harness (sends from the phone, new sessions from a composer) --------------------------------

function patchGateway(answers: Record<string, (p: any) => any>) {
  const g = fakeGw({ "session.resume": () => ({ session_id: "rt-9", messages: [{ role: "user", content: "hallo" }, { role: "assistant", content: "hi" }] }), ...answers });
  // Never the real gateway: the harness connects when it is made.
  Object.assign(gatewayClient("default"), { rpc: g.rpc, connect: async () => {} });
  return g;
}

test("Hermes harness: a slash command calls dispatch, not prompt.submit", async () => {
  const g = patchGateway({ "slash.exec": () => ({ type: "exec", output: "Session usage: 12k tokens" }) });
  const h = new HermesHarness();
  h.messages = async () => [{ role: "user", text: "hallo" }, { role: "assistant", text: "hi" }];
  const r = await h.command("s-1", "/usage", null);
  assert.equal(r.kind, "note");
  assert.ok(g.calls.some((c) => c.m === "slash.exec"));
  assert.ok(!g.calls.some((c) => c.m === "prompt.submit"), "never sent to the model");
  assert.deepEqual(notesOf("s-1").map((n) => [n.text, n.turns]), [["Session usage: 12k tokens", 1]]);
});

test("Hermes harness: /goal starts a normal turn with Hermes' message", async () => {
  const g = patchGateway({ "slash.exec": () => ({ type: "send", message: "Work on this goal: ship it", notice: "⊙ Goal set" }), "prompt.submit": () => ({ status: "started" }) });
  const h = new HermesHarness();
  const r = await h.command("s-2", "/goal ship it", null);
  assert.equal(r.kind, "send");
  const sub = g.calls.find((c) => c.m === "prompt.submit");
  assert.ok(sub, "the turn starts");
  assert.match(sub!.p.text, /^Work on this goal: ship it/);
});

// ---- the menu -------------------------------------------------------------------------------------

const catalog = {
  categories: [
    { name: "Session", pairs: [["/new", "Start a new session"], ["/compress", "Compress conversation context (usage: /compress [here [N]])"], ["/goal", "Set a standing goal"]] },
    { name: "Info", pairs: [["/usage", "Show token usage"], ["/status", "Show session info"]] },
    { name: "TUI", pairs: [["/redraw", "Force a full UI repaint"]] },
  ],
  // Hermes lists skills only here, not in a category.
  pairs: [["/usage", "Show token usage"], ["/agent-activity", "Find what another agent did"], ["/pdf", "Read PDFs"]],
  commands: { "/redraw": { desktop: "terminal" }, "/new": { desktop: null }, "/usage": { desktop: null } },
  skills: { "/agent-activity": { usage: 14 }, "/pdf": { usage: 300 } },
};

test("the menu: Hermes' commands that work in Jeff, then skills by use, usage hints cut", () => {
  const m = menuFromCatalog(catalog);
  assert.deepEqual(m.map((c) => c.name), ["compress", "goal", "usage", "status", "pdf", "agent-activity"]);
  assert.equal(m[0].desc, "Compress conversation context");
  assert.equal(m.at(-1)!.skill, true);
});

test("the menu filters as Alex types: name prefix first, then words and descriptions", () => {
  const m = menuFromCatalog(catalog);
  assert.deepEqual(filterCommands(m, "stat").map((c) => c.name), ["status"]);
  assert.deepEqual(filterCommands(m, "sta").map((c) => c.name), ["status", "goal"], "a description match comes after the name");
  assert.deepEqual(filterCommands(m, "act").map((c) => c.name), ["agent-activity"]);
  assert.deepEqual(filterCommands(m, "token").map((c) => c.name), ["usage"]);
  assert.equal(menuQuery("/us"), "us");
  assert.equal(menuQuery("/"), "");
  assert.equal(menuQuery("/usage "), null, "a space closes the menu");
  assert.equal(menuQuery("hallo /us"), null);
});

test("catalog route source: commands.catalog of the profile, cached", async () => {
  const g = patchGateway({ "commands.catalog": () => catalog });
  const a = await commandMenu("default");
  const b = await commandMenu("default");
  assert.equal(a.length, 6);
  assert.equal(b, a);
  assert.equal(g.calls.filter((c) => c.m === "commands.catalog").length, 1);
});

test("notes sit before the user turn that came after them", () => {
  const out = withNotes([{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "c" }], [{ text: "usage", turns: 1, at: 1 }]);
  assert.deepEqual(out.map((m: any) => m.text), ["a", "b", "usage", "c"]);
});
