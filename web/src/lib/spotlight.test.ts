import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, hits, KEEP_MS, needRows, onKey, recentRows, reopened, score, tabAsks, typed, type SpotState } from "./spotlight.ts";
import type { Session } from "./sessions.ts";

const now = 1_800_000_000_000;
const ses = (id: string, title: string, o: Partial<Session> = {}): Session => ({ id, harness: "hermes", native: id, area: null, title, state: "idle", createdAt: now - 1e6, updatedAt: now - 1000, ...o });

test("Esc ladder: clear the input, then answer → list, then close", () => {
  let st: SpotState = { q: "noch was", mode: "answer", sel: 0, session: "s1" };
  let r = onKey(st, { key: "Escape" }, 0);
  assert.deepEqual(r.state, { q: "", mode: "answer", sel: 0, session: "s1" });
  assert.equal(r.effect.t, "none");
  r = onKey(r.state, { key: "Escape" }, 0);
  assert.equal(r.state.mode, "list");
  assert.equal(r.effect.t, "none");
  r = onKey(r.state, { key: "Escape" }, 3);
  assert.equal(r.effect.t, "close");
  // In the list with text: the first Esc only clears.
  st = typed(EMPTY, "mail");
  r = onKey(st, { key: "Escape" }, 2);
  assert.equal(r.state.q, "");
  assert.equal(r.effect.t, "none");
});

test("Tab asks Jeff only with text, and the hint follows the same rule", () => {
  assert.equal(tabAsks(EMPTY), false);
  assert.equal(onKey(EMPTY, { key: "Tab" }, 4).effect.t, "none");
  assert.equal(tabAsks(typed(EMPTY, "   ")), false);
  const st = typed(EMPTY, "  Wie spät ist es in Tokio? ");
  assert.equal(tabAsks(st), true);
  const r = onKey(st, { key: "Tab" }, 3);
  assert.deepEqual(r.effect, { t: "ask", text: "Wie spät ist es in Tokio?" });
  assert.equal(r.state.mode, "answer");
  assert.equal(r.state.q, "");
  // Shift+Tab is not "fragen".
  assert.equal(onKey(st, { key: "Tab", shift: true }, 3).pass, true);
});

test("follow-ups go into the same session (Tab or Enter)", () => {
  const st: SpotState = { q: "Und morgen?", mode: "answer", sel: 0, session: "hermes~abc" };
  assert.deepEqual(onKey(st, { key: "Tab" }, 0).effect, { t: "follow", text: "Und morgen?", session: "hermes~abc" });
  assert.deepEqual(onKey(st, { key: "Enter" }, 0).effect, { t: "follow", text: "Und morgen?", session: "hermes~abc" });
  assert.equal(onKey({ ...st, q: "" }, { key: "Enter" }, 0).effect.t, "none");
});

test("selection: arrows clamp, Enter opens the selected row, typing selects the first again", () => {
  let st = typed(EMPTY, "jeff");
  st = onKey(st, { key: "ArrowDown" }, 3).state;
  st = onKey(st, { key: "ArrowDown" }, 3).state;
  st = onKey(st, { key: "ArrowDown" }, 3).state;
  assert.equal(st.sel, 2);
  assert.deepEqual(onKey(st, { key: "Enter" }, 3).effect, { t: "open", index: 2 });
  st = onKey(st, { key: "ArrowUp" }, 3).state;
  assert.equal(st.sel, 1);
  for (let i = 0; i < 5; i++) st = onKey(st, { key: "ArrowUp" }, 3).state;
  assert.equal(st.sel, 0);
  assert.equal(typed({ ...st, sel: 2 }, "jef").sel, 0);
  // No matches: Enter asks Jeff instead of doing nothing.
  assert.deepEqual(onKey(typed(EMPTY, "xyz"), { key: "Enter" }, 0).effect, { t: "ask", text: "xyz" });
  // An IME composition keeps the key.
  assert.equal(onKey(st, { key: "Enter", composing: true }, 3).pass, true);
});

test("⌘J hands the asked session to the main window, else the selected row", () => {
  assert.deepEqual(onKey({ q: "", mode: "answer", sel: 0, session: "s9" }, { key: "j", meta: true }, 0).effect, { t: "handoff", session: "s9", index: null });
  assert.deepEqual(onKey({ ...EMPTY, sel: 1 }, { key: "j", meta: true }, 4).effect, { t: "handoff", session: null, index: 1 });
});

test("matches: sessions by title, Bereiche, Eingang; word starts before inner matches", () => {
  const sessions = [ses("a", "Steuererklärung 2025"), ses("b", "Mail an Steuerberater"), ses("c", "Kontoauszug"), ses("d", "Steuer btw", { side: true })];
  const h = hits("steuer", { sessions, areas: [{ id: "imm", name: "Immobilien" }, { id: "st", name: "Steuern" }], eingang: [{ id: "m1", title: "Rückfrage Steuerbüro" }] });
  assert.deepEqual(
    h.map((x) => `${x.kind}:${x.id}`),
    ["session:a", "session:b", "area:st", "eingang:m1"],
  );
  assert.equal(h[0].view, "session:a");
  assert.equal(h[2].view, "bereich:st");
  assert.equal(hits("jeff", { sessions: [], areas: [{ id: "", name: "Jeff" }], eingang: [] })[0].view, "jeff");
  assert.equal(score("Übergabe Wohnung", "uberg"), 3);
  assert.equal(score("Mail an Steuerberater", "berater"), 1);
  assert.equal(score("Mail an Steuerberater", "mail steuer"), 2);
  assert.equal(score("Mail", "post"), 0);
  assert.deepEqual(hits("  ", { sessions, areas: [], eingang: [] }), []);
});

test("Braucht dich and Zuletzt: at most five each, no doubles, no side questions", () => {
  const sessions = [
    ...Array.from({ length: 7 }, (_, i) => ses(`w${i}`, `Frage ${i}`, { state: "waiting", activeAt: now - i * 1000 })),
    ...Array.from({ length: 7 }, (_, i) => ses(`r${i}`, `Lauf ${i}`, { state: "running", activeAt: now - 50_000 - i })),
    ses("k", "Seitenfrage", { parent: "r0", side: true, state: "waiting", activeAt: now }),
  ];
  const need = needRows(sessions, now);
  assert.deepEqual(need.map((s) => s.id), ["w0", "w1", "w2", "w3", "w4"]);
  const recent = recentRows(sessions, need);
  assert.equal(recent.length, 5);
  assert.ok(recent.every((s) => !need.includes(s) && s.id !== "k"));
});

test("reopened within a minute keeps the state, later starts fresh", () => {
  const st: SpotState = { q: "x", mode: "answer", sel: 0, session: "s" };
  assert.equal(reopened(st, now - 10_000, now), st);
  assert.equal(reopened(st, now - KEEP_MS - 1, now), EMPTY);
  assert.equal(reopened(st, null, now), st);
});
