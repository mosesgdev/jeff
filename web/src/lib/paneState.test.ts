// Browser-Vollbild beside a session: Esc order, the hotkey and the state kept per session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, escStep, isFullKey, loadPane, paneKey, savePane, shut, toggleFull, type PaneState } from "./paneState.ts";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const web: PaneState = { ...EMPTY, show: "browser", url: "https://example.com/", n: 1 };
const at = { annotating: false, inPopover: false, inTerminal: false, handled: false, inMenu: false, inFieldOutsidePane: false };

test("Esc: annotate mode first, then Vollbild, then the pane", () => {
  let p = toggleFull(web);
  assert.equal(p.full, true);
  assert.equal(escStep(p, { ...at, annotating: true }), "annotate");
  assert.equal(escStep(p, at), "full");
  p = toggleFull(p);
  assert.equal(escStep(p, at), "close");
  assert.equal(escStep(shut(p, "browser"), at), null);
});

test("Esc in the terminal stays the shell's, also in Vollbild", () => {
  const p = toggleFull({ ...EMPTY, show: "terminal", term: true });
  assert.equal(escStep(p, { ...at, inTerminal: true }), "shell");
  assert.equal(escStep(p, at), "full");
});

test("Esc that a menu, a dialog or a field outside the pane handles is not ours", () => {
  const p = toggleFull(web);
  assert.equal(escStep(p, { ...at, inMenu: true }), null);
  assert.equal(escStep(p, { ...at, handled: true }), null);
  assert.equal(escStep(p, { ...at, inFieldOutsidePane: true }), null);
  // annotate's popover handles its own Esc
  assert.equal(escStep(p, { ...at, annotating: true, inPopover: true }), "full");
});

test("Vollbild only with a pane open; closing the pane ends it", () => {
  assert.equal(toggleFull(EMPTY), EMPTY);
  const both = toggleFull({ ...web, term: true });
  const after = shut(both, "browser");
  assert.equal(after.show, "terminal");
  assert.equal(after.full, false);
});

test("Vollbild is kept per session and survives a reload", () => {
  const st = mem();
  savePane("a", toggleFull(web), st);
  savePane("b", web, st);
  assert.equal(loadPane("a", st).full, true);
  assert.equal(loadPane("b", st).full, false);
  assert.equal(loadPane("c", st).full, false);
  // closed: nothing left over (or only the device size)
  savePane("a", shut(loadPane("a", st), "browser"), st);
  assert.equal(st.m.has(paneKey("a")), false);
  // a stored Vollbild without a pane to show does not come back
  st.setItem(paneKey("d"), JSON.stringify({ show: null, vp: "mobile", full: true }));
  assert.equal(loadPane("d", st).full, false);
  // older entries (no field) load as off
  st.setItem(paneKey("e"), JSON.stringify({ show: "browser", url: "https://x.test/" }));
  assert.equal(loadPane("e", st).full, false);
});

test("the hotkey is ⌘⇧↩ (Ctrl⇧↩), nothing else", () => {
  const k = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>) => isFullKey({ key: "Enter", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, ...o });
  assert.equal(k({}), true);
  assert.equal(k({ metaKey: false, ctrlKey: true }), true);
  assert.equal(k({ shiftKey: false }), false);
  assert.equal(k({ altKey: true }), false);
  assert.equal(k({ metaKey: false }), false);
  assert.equal(k({ key: "f" }), false);
});
