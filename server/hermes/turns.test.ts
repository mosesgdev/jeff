// The phone's transcript holds everything Alex wrote: joined messages one by one, his answers to questions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { displayNote, NOTE_MARKER, stripNote } from "./note.ts";
import { turnsOf } from "./turns.ts";
import { withNotes } from "../../web/src/lib/slash.ts";
import { sentParts } from "../../web/src/lib/appNote.ts";
import { coordinatorText } from "../projects/coordinatorText.ts";
import { phoneTurn } from "../sessions/index.ts";

const note = NOTE_MARKER + displayNote();
const context = "\n\n[Projektkontext · einmal zum Start dieser Session]\n\nProjekt: X\n\nZiel:\nA\n\nB\n\nDieser Block ist Hintergrund von der Jeff-App, nicht der Auftrag und nicht von Alex.";

test("messages Hermes joined into one turn are all there, in order, without any note", () => {
  const raw = `Erst das${note}${context}\n\nDann das\n\nmit Absatz${note}\n\nja${note}`;
  assert.deepEqual(sentParts(raw), ["Erst das", "Dann das\n\nmit Absatz", "ja"]);
  assert.equal(stripNote(raw), "Erst das\n\nDann das\n\nmit Absatz\n\nja");
});

test("one message: only its words, also with the project's context, the coordinator's instruction or an unknown note", () => {
  assert.equal(stripNote("Hallo"), "Hallo");
  assert.equal(stripNote("Hallo" + note), "Hallo");
  assert.equal(stripNote("Hallo" + note + context), "Hallo");
  assert.equal(stripNote("Hallo" + note + context + "\n\n" + coordinatorText({ name: "X", area: "Y", page: "z" })), "Hallo");
  assert.equal(stripNote("Hallo" + NOTE_MARKER + "[Projektkontext]\nZiel: geheim"), "Hallo");
});

test("the answer to a question stands where Alex gave it; an unanswered one adds nothing", () => {
  const ask = (r: object) => ({ role: "tool", tool_name: "clarify", timestamp: 3, content: JSON.stringify({ responses: [r], outcome: "submitted" }) });
  const t = turnsOf([
    { role: "user", content: "Los" + note, timestamp: 1 },
    { role: "assistant", content: "Ich frage.", timestamp: 2 },
    ask({ question: "Rot?", status: "answered", user_response: "ja, rot" }),
    { role: "assistant", content: "Gut.", timestamp: 4 },
    { role: "assistant", content: "Fertig.", timestamp: 5 },
    ask({ question: "Mehr?", status: "unanswered", user_response: null }),
    { role: "tool", tool_name: "terminal", content: "{}", timestamp: 6 },
  ]);
  assert.deepEqual(t.map((x) => [x.role, x.text, x.at]), [["user", "Los", 1000], ["assistant", "Ich frage.", 2000], ["answer", "ja, rot", 3000], ["assistant", "Gut.\n\nFertig.", 4000]]);
  assert.deepEqual(phoneTurn(t[2]), { role: "user", text: "ja, rot", at: 3000, answer: true });
});

test("a command's note keeps its place: joined messages and answers do not count as turns", () => {
  const t = turnsOf([{ role: "user", content: `a${note}\n\nb${note}` }, { role: "assistant", content: "x" }, { role: "user", content: "c" }]);
  const out = withNotes(t, [{ text: "Verbrauch", turns: 1, at: 1 } as any]).map((m) => m.text);
  assert.deepEqual(out, ["a", "b", "x", "Verbrauch", "c"]);
});
