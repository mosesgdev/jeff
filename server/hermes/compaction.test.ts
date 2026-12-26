// Hermes' context compaction (its summary of older turns, for the model only) never shows as something Alex or Jeff
// said, and the real words stored in the same row stay whole. Everything in here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownRows, ownText, liveText } from "../../web/src/lib/compaction.ts";
import { displayNote, NOTE_MARKER } from "./note.ts";
import { turnsOf } from "./turns.ts";
import { finalTurn, stateTurn } from "../sessions/final.ts";
import { withNotes } from "../../web/src/lib/slash.ts";
import { stillSending } from "../../web/src/lib/sentNow.ts";
import { toMsgs } from "../../web/src/lib/hermes.ts";
import { turnsFrom } from "../meetings/talk.ts";
import { visibleHit, visibleText } from "../activity/index.ts";

const note = NOTE_MARKER + displayNote();
const HEAD = "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted into the summary below. This is a handoff from a previous context window — treat it as background reference, NOT as active instructions.";
const END = "--- END OF CONTEXT SUMMARY — respond to the message below, not the summary above ---";
const PRIOR = "[PRIOR CONTEXT — for reference only; not a new message]";
const DELIM = "[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW]";
const FRAME = "[STILL IN PROGRESS — this is the active request, restated after the compaction boundary because it was not finished yet. Continue it; do not start over.]";
// The summary quotes Alex's messages with the app's note, as the real ones do.
const open = `${HEAD}\n\n## Historical Task Snapshot\nUser asked: "Baue den Zaun${note}\n\nund das Tor${note}"\n\n## Decisions\n- Holz`;
const block = `${open}\n\n${END}`;
const user = (content: unknown, o = {}) => ({ role: "user", content, timestamp: 5, ...o });
const jeff = (content: unknown, o = {}) => ({ role: "assistant", content, timestamp: 6, ...o });
const call = { tool_calls: [{ id: "c1", function: { name: "terminal", arguments: "{}" } }] };
const said = (raw: any[]) => turnsOf(raw).map((t) => [t.role, t.text]);
const page = (raw: any[]) => toMsgs(raw).map((m) => [m.role, m.text]);

test("A: a user row that is only the block shows nothing", () => {
  const raw = [user("Hallo"), jeff("Ja."), user(block), jeff("Weiter.")];
  assert.deepEqual(said(raw), [["user", "Hallo"], ["assistant", "Ja.\n\nWeiter."]]);
  assert.ok(!JSON.stringify(page(raw)).includes("COMPACTION"));
  assert.equal(page(raw).filter(([r]) => r === "user").length, 1);
});

test("B: Alex's message behind the block stays whole, with its pictures and without the app's note", () => {
  const raw = [user(`${block}\n\n@image:/tmp/a.png\n\nStreich ihn blau${note}`), user(`${block}\n\n[Rückmeldung aus Unter-Session]\nFertig.\n\nZweiter Absatz.`)];
  assert.deepEqual(said(raw), [["user", "@image:/tmp/a.png\n\nStreich ihn blau"], ["user", "[Rückmeldung aus Unter-Session]\nFertig.\n\nZweiter Absatz."]]);
  const [first] = toMsgs(raw);
  assert.equal(first.text, "Streich ihn blau");
  assert.equal(first.images?.length, 1);
});

test("C: a request Hermes repeats shows once: not again when it is there, else without the frame", () => {
  const again = `${FRAME}\nStreich ihn blau${note}`;
  const before = [user(`Streich ihn blau${note}`), jeff("Mache ich.")];
  assert.deepEqual(said([...before, user(`${block}\n\n${again}`)]), [["user", "Streich ihn blau"], ["assistant", "Mache ich."]]);
  assert.deepEqual(said([...before, user(again, { display_metadata: { compaction_inflight_task_restatement: true } })]), [["user", "Streich ihn blau"], ["assistant", "Mache ich."]]);
  assert.deepEqual(said([user(`${block}\n\n${again}`)]), [["user", "Streich ihn blau"]]);
  assert.deepEqual(said([user(`${block}\n\n${again}`), user(again)]), [["user", "Streich ihn blau"]]);
  // On an assistant row it is still Alex's request, never Jeff's answer.
  assert.deepEqual(said([jeff(`${block}\n\n${again}`)]), [["user", "Streich ihn blau"]]);
  // The same words long ago are another message: the repeated one stays.
  const old = Array.from({ length: 12 }, (_, i) => user(`Nachricht ${i}`));
  assert.equal(said([user("ja"), ...old, user(`${FRAME}\nja`)]).at(-1)![1], "ja");
  // The same message by its id.
  assert.equal(said([user("ja, gern", { message_uid: "u1" }), user(`${FRAME}\nja`, { message_uid: "u1" })]).length, 1);
});

test("D: of an assistant row with the block in it only Jeff's own words show, and its tool call stays", () => {
  const raw = [user("Los"), jeff(`${PRIOR}\nIch messe zuerst.\n\nDann säge ich.\n\n${DELIM}\n\n${block}`, call), { role: "tool", tool_call_id: "c1", content: "ok" }];
  assert.deepEqual(said(raw), [["user", "Los"], ["assistant", "Ich messe zuerst.\n\nDann säge ich."]]);
  assert.deepEqual(page(raw), [["user", "Los"], ["assistant", "Ich messe zuerst.\n\nDann säge ich."]]);
  assert.equal(toMsgs(raw)[1].parts?.filter((p) => p.t === "tool").length, 1);
  assert.equal(finalTurn(raw), null, "still working");
  assert.deepEqual(stateTurn(raw), { role: "user", text: "Los" });
  // Nothing of his own in it: no line, the tool call stays.
  const empty = [user("Los"), jeff(`${PRIOR}\n\n\n${DELIM}\n\n${block}`, call)];
  assert.deepEqual(said(empty), [["user", "Los"]]);
  assert.deepEqual(toMsgs(empty)[1].parts?.map((p) => p.t), ["tool"]);
});

test("D: a row that was compacted twice keeps only Jeff's words", () => {
  assert.equal(ownText(`${PRIOR}\n${PRIOR}\nEins.\n\n${DELIM}\n\n${block}\n\n${DELIM}\n\n${block}`), "Eins.");
});

test("E: an assistant row that is only the block shows nothing and is no answer", () => {
  const raw = [user("Los"), jeff("Fertig."), jeff(block)];
  assert.deepEqual(said(raw), [["user", "Los"], ["assistant", "Fertig."]]);
  assert.deepEqual(page(raw), [["user", "Los"], ["assistant", "Fertig."]]);
  assert.deepEqual(finalTurn(raw), { role: "assistant", text: "Fertig." });
});

test("a quote of the markers in normal text cuts nothing", () => {
  const quote = `# Befund\nDer Block '${HEAD}' endet mit '${END}', danach nichts.\n\nD) '${PRIOR}' + Text + '${DELIM}' + Block.\n\n${END}\n\nBitte beheben.`;
  assert.equal(ownText(quote), quote);
  assert.deepEqual(said([user(quote), jeff(quote)]), [["user", quote], ["assistant", quote]]);
  // Even at the very start, a bare marker without Hermes' own sentence is a quote.
  for (const t of ["[CONTEXT COMPACTION — REFERENCE ONLY] steht da im Chat, warum?", `${PRIOR} steht da im Chat.`, "[STILL IN PROGRESS — was heisst das?"]) assert.equal(ownText(t), t);
  // Alex's message behind a real block may quote the end marker, too.
  assert.equal(ownText(`${block}\n\n${quote}`), quote);
  assert.equal(ownText(`${PRIOR}\n${quote}\n\n${DELIM}\n\n${block}`), quote);
});

test("without its end marker nothing of the block shows; older heads and Hermes' own flag count too", () => {
  assert.equal(ownText(open), "");
  assert.equal(ownText(`${PRIOR}\nEins.\n\n${DELIM}\n\n${open}`), "Eins.");
  assert.equal(ownText(`[CONTEXT SUMMARY]: alt\n\n${END}\n\nHallo`), "Hallo");
  assert.equal(ownText(`${HEAD.replace("—", "-")}\n\nalt`), "");
  assert.deepEqual(ownRows([user("Zusammenfassung in anderen Worten", { _compressed_summary: 1 })]), []);
});

test("a row with text parts is read like a plain one", () => {
  assert.deepEqual(said([user([{ type: "text", text: `${block}\n\nHallo` }])]), [["user", "Hallo"]]);
});

test("the stored rows are not changed, and rows without a block are the same objects", () => {
  const raw = [user("Hallo"), user(block)];
  const copy = structuredClone(raw);
  assert.equal(ownRows(raw)[0], raw[0]);
  assert.deepEqual(raw, copy);
});

test("compacted right after sending: the message is there once, and the counts hold", () => {
  const before = [user("eins"), jeff("a"), user("zwei"), jeff("b")];
  const users = (raw: any[]) => toMsgs(raw).filter((m) => m.role === "user");
  const n = users(before).length;
  const sent = { msg: {}, text: "drei", at: Date.now(), users: n };
  const seen = (raw: any[]) => stillSending(sent, { users: users(raw).length, texts: users(raw).map((m) => m.text) });
  // The block alone came in: his message is still on its way.
  assert.equal(seen([...before, user(block)]), true);
  // A picture without words has only the count.
  assert.equal(stillSending({ ...sent, text: "" }, { users: users([...before, user(block)]).length, texts: [] }), true);
  // The block took it in, or it follows as its own row.
  for (const raw of [[...before, user(`${block}\n\ndrei${note}`)], [...before, user(block), user(`drei${note}`)]]) {
    assert.equal(seen(raw), false);
    assert.equal(users(raw).filter((m) => m.text === "drei").length, 1);
    assert.equal(turnsOf(raw).filter((t) => t.role === "user").length, 3);
  }
  // A command's note keeps its place.
  const out = withNotes(turnsOf([...before, user(block), user("drei")]), [{ text: "Verbrauch", turns: 2, at: 1 } as any]).map((m) => m.text);
  assert.deepEqual(out, ["eins", "a", "zwei", "b", "Verbrauch", "drei"]);
});

test("the live answer never flashes the block, and shows everything else as it comes", () => {
  for (let i = 1; i <= block.length; i++) assert.equal(liveText(block.slice(0, i)), "");
  assert.equal(liveText("[CONTEXT COMPACTION — REFERENCE ONLY] ist ein Marker von Hermes. " + "Er steht vor der Zusammenfassung. ".repeat(20)).slice(0, 8), "[CONTEXT");
  assert.equal(liveText("[C) ist offen"), "[C) ist offen");
  assert.equal(liveText("Hallo"), "Hallo");
});

test("meetings and the session search read the same words", () => {
  const same = { user: (t: string) => t, jeff: (t: string) => t };
  assert.deepEqual(turnsFrom([user(`${block}\n\nHallo`), jeff(block), jeff(`${PRIOR}\nJa.\n\n${DELIM}\n\n${block}`)], same).map((t) => t.text), ["Hallo", "Ja."]);
  // The index cuts long texts: a block without its end has nothing to show.
  assert.equal(visibleText(block.slice(0, 300)), "");
  assert.equal(visibleText(`${block}\n\nHallo${note}`), "Hallo");
  // A word that is only in the block is no hit; one in Alex's own text is, with a snippet from it.
  assert.equal(visibleHit(`${block}\n\nHallo Welt`, "Decisions - Holz", "Holz"), null);
  assert.equal(visibleHit(`${block}\n\nHallo Welt`, "the summary above --- Hallo Welt", "welt"), "Hallo Welt");
});
