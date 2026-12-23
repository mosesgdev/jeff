// An Eingang card for a session: the title is the session's own, what happened is said once (context line and the
// list row's line), as on the iPhone (DESIGN.md §9 "Eingang-Karte").
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromSession } from "../ui/eingang/model.ts";
import type { Session } from "./sessions.ts";

const now = Date.now();
const ses = (x: Partial<Session>): Session => ({ id: "s1", title: "Widgets bauen", harness: "hermes", area: "jeff", state: "replied", updatedAt: now, stateAt: now, preview: "Fertig.", ...x }) as Session;
const ctx = (it: ReturnType<typeof fromSession>) => (it?.body.k === "decision" ? it.body.context : null);

test("an answer: title is the session's title, the event only in the context line and the row's line", () => {
  const it = fromSession(ses({}))!;
  assert.equal(it.title, "Widgets bauen");
  assert.equal(it.where, "Antwort von Jeff");
  assert.equal(ctx(it), "Antwort von Jeff");
  assert.ok(!ctx(it)!.includes("Widgets bauen"), "the title is not repeated in the context line");
});

test("every session card says its event once and never repeats the title", () => {
  const cases: [Partial<Session>, string][] = [
    [{ state: "failed" }, "Hängt fest"],
    [{ state: "waiting", preview: "Soll ich?" }, "Wartet auf deine Entscheidung"],
    [{ state: "waiting", preview: "Braucht ein Secret: GH_TOKEN" }, "Braucht ein Secret"],
    [{ state: "waiting", preview: "Freigabe: rm -rf build" }, "Wartet auf deine Freigabe"],
    [{ state: "replied", ask: { question: "A oder B?", options: [{ label: "A" }, { label: "B" }] } as Session["ask"] }, "Jeff fragt"],
  ];
  for (const [x, event] of cases) {
    const it = fromSession(ses(x))!;
    assert.equal(it.title, "Widgets bauen", event);
    assert.equal(it.where, event);
    assert.equal(ctx(it), event);
  }
});

test("a T3 session names T3 Code before the event", () => {
  const it = fromSession(ses({ harness: "t3-mac" }))!;
  assert.equal(it.title, "Widgets bauen");
  assert.equal(it.where, "Antwort von T3");
  assert.equal(ctx(it), "T3 Code · Antwort von T3");
});
