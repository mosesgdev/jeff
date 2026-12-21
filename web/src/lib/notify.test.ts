// Mac notifications: when the page shows one, and where a click leads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reportItem, routeOf, shouldShow, type Notice } from "./notify.ts";

const n = (p: Partial<Notice>): Notice => ({ id: "x", title: "T", body: "b", target: {}, kinds: ["need"], count: 1, ...p });

test("not in front: every notice shows", () => {
  assert.equal(shouldShow(n({ target: { session: "a" } }), { focused: false, openSession: "a" }), true);
  assert.equal(shouldShow(n({ kinds: ["item"], target: { item: "m" } }), { focused: false, openSession: null }), true);
});

test("in front: not the open session, not Eingang items; other sessions do", () => {
  assert.equal(shouldShow(n({ target: { session: "a" } }), { focused: true, openSession: "a" }), false);
  assert.equal(shouldShow(n({ target: { session: "b" } }), { focused: true, openSession: "a" }), true);
  assert.equal(shouldShow(n({ kinds: ["item"], target: { item: "m" } }), { focused: true, openSession: null }), false);
  assert.equal(shouldShow(n({ kinds: ["need", "item"], count: 2 }), { focused: true, openSession: null }), true);
});

test("click routing: session, item, summary", () => {
  assert.deepEqual(routeOf({ session: "hermes~1" }), { to: "session", id: "hermes~1" });
  assert.deepEqual(routeOf({ item: "mail:b:1" }), { to: "item", id: "mail:b:1" });
  assert.deepEqual(routeOf({}, ["item", "item"]), { to: "view", view: "eingang" });
  assert.deepEqual(routeOf({}, ["need", "done"]), { to: "view", view: "jeff" });
  assert.deepEqual(routeOf(undefined), { to: "view", view: "jeff" });
  // a focus block (Kalender → Planen) leads to its project, or to the Kalender
  assert.deepEqual(routeOf({ view: "bereich:immo/manychat" }, ["plan"]), { to: "view", view: "bereich:immo/manychat" });
});

test("reported items: sessions left out, one line what to do", () => {
  assert.equal(reportItem({ id: "ses:hermes~1:r5", title: "x" }), null);
  assert.deepEqual(reportItem({ id: "mail:b:1", title: "Angebot", area: "acme", action: "Antworten", person: "Anna", since: 5 }), { id: "mail:b:1", title: "Angebot", area: "acme", body: "Antworten · Anna", since: 5 });
});

import { actionRequest } from "./notify.ts";

test("actions in the notice use the session endpoints", () => {
  assert.deepEqual(actionRequest({ session: "t3~a/b", approve: true }, "allow"), { path: "/api/sessions/t3~a%2Fb/answer", body: { choice: "once" } });
  assert.deepEqual(actionRequest({ session: "s", approve: true }, "deny"), { path: "/api/sessions/s/answer", body: { choice: "deny" } });
  assert.deepEqual(actionRequest({ session: "s", reply: "answer" }, "reply", "Ja"), { path: "/api/sessions/s/answer", body: { text: "Ja" } });
  assert.deepEqual(actionRequest({ session: "s", reply: "send" }, "reply", "Weiter"), { path: "/api/sessions/s/send", body: { text: "Weiter" } });
});
