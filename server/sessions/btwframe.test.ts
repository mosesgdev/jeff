// /btw in a long session (regression, 15 Dec: the pane showed the parent's last answer with its picture, and the
// agent took itself for the main session). The side question's first turn is framed and marked; what the pane
// and the iPhone show is cut at that mark: exactly the question and its answer, never the copied history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BTW_MARK, btwFrame, forkSlice, btwQuestion } from "../../web/src/lib/btw.ts";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-test-"));
const NOTE = "\n\n[Jeff · App]\nDu bist Jeff …";

/** A parent with 60 turns, one of them a picture, ending in an answer with an embedded picture. */
function longParent() {
  const msgs: { role: "user" | "assistant"; text: string; images?: string[] }[] = [];
  for (let i = 0; i < 30; i++) {
    msgs.push({ role: "user", text: i === 7 ? "Schau dir das Foto an" : `Test ${i}`, ...(i === 7 ? { images: ["/api/media?path=/tmp/foto.png"] } : {}) });
    msgs.push({ role: "assistant", text: i === 29 ? "Hier das Bild:\n\n![Grundriss](/api/media?path=/tmp/grundriss.png)" : `Antwort ${i}` });
  }
  return msgs;
}

test("the pane data of a side question in a long session are exactly its question and its answer", () => {
  const parent = longParent();
  assert.ok(parent.length >= 50);
  // The branch: the parent's whole history copied, then the framed question (with Jeff's note), then the answer.
  const branch = [...parent, { role: "user" as const, text: btwFrame("Angebot Müller", "Test") + NOTE }, { role: "assistant" as const, text: "Ja, die Nebenfrage kam an." }];
  const shown = forkSlice(branch, "Test");
  assert.deepEqual(shown, [{ role: "user", text: "Test" }, { role: "assistant", text: "Ja, die Nebenfrage kam an." }]);
  // A follow-up in the side question stays in it.
  const more = forkSlice([...branch, { role: "user" as const, text: "Und noch?" }, { role: "assistant" as const, text: "Mehr." }], "Test");
  assert.equal(more?.length, 4);
  assert.ok(!more!.some((m) => m.text.includes("Grundriss") || m.text.startsWith("Antwort")));
});

test("before its first turn is stored, nothing of the parent belongs to the side question", () => {
  // Opened while the first turn runs: the page has only the copied history (even one with a user turn "Test …").
  assert.equal(forkSlice(longParent(), "Test"), null);
});

test("a side question from before the frame is cut at its exact question (local-3ba4f1c5)", () => {
  const branch = [...longParent(), { role: "user" as const, text: "Test" + NOTE }, { role: "assistant" as const, text: "Deine Nachricht ist angekommen." }];
  assert.deepEqual(forkSlice(branch, "Test"), [{ role: "user", text: "Test" }, { role: "assistant", text: "Deine Nachricht ist angekommen." }]);
});

test("the frame says it is a side question, and only the question is shown", () => {
  const f = btwFrame("Angebot Müller", "Wie hoch war die Provision?");
  assert.ok(f.startsWith(BTW_MARK));
  assert.match(f, /Das ist eine Nebenfrage \(\/btw\) zur Session „Angebot Müller“\. Beantworte nur diese Frage, kurz; du bist nicht die Hauptsession/);
  assert.equal(btwQuestion(f), "Wie hoch war die Provision?");
  assert.equal(btwQuestion(f + NOTE), "Wie hoch war die Provision?");
});

test("Hermes: the branched side question's first turn is framed (branch path and history path)", async () => {
  const { gatewayClient } = await import("../hermes/client.ts");
  const { HermesHarness } = await import("./hermes.ts");
  const gw = gatewayClient("btw-test") as any;
  const submitted: { rt: string; text: string }[] = [];
  let busy = false;
  gw.connect = async () => {};
  gw.online = true;
  gw.rpc = async (method: string, p: any) => {
    if (method === "session.resume") return { session_id: p.session_id, revision: 3, execution_generation: 2, running: p.session_id === "parent" && busy };
    if (method === "session.mutate") return { branched_session_id: "child", copied_messages: 60 };
    if (method === "session.create") return { session_id: "fresh", stored_session_id: "fresh" };
    throw new Error("unexpected " + method);
  };
  gw.submit = async (rt: string, text: string) => void submitted.push({ rt, text });
  const h = new HermesHarness("btw-test");
  h.messages = async () => longParent().map(({ role, text }) => ({ role, text }));
  const r = await h.branch("parent", { title: "Test", prompt: "Test", side: true, area: null, from: "Angebot Müller" }, () => {});
  assert.equal(r.native, "child");
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].rt, "child");
  assert.ok(submitted[0].text.startsWith(BTW_MARK));
  assert.equal(btwQuestion(submitted[0].text), "Test");
  assert.ok(!submitted.some((s) => s.rt === "parent"), "nothing goes into the parent");
  busy = true;
  const r2 = await h.branch("parent", { title: "Test", prompt: "Test", side: true, area: null, from: "Angebot Müller" }, () => {});
  assert.equal(r2.copied, false);
  assert.ok(submitted[1].text.startsWith(BTW_MARK) && submitted[1].text.includes("--- Verlauf ---"));
  assert.ok(!submitted.some((s) => s.rt === "parent"));
});
