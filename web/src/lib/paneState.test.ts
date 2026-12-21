// Browser-Vollbild beside a session: Esc order, the hotkey and the state kept per session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, escStep, hide, isFullKey, loadPane, paneKey, savePane, sectionKey, shut, toggleFull, toggleSection, type PaneState } from "./paneState.ts";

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

test("Vollbild only with a pane open; closing or ending ends it, nothing else comes forward", () => {
  assert.equal(toggleFull(EMPTY), EMPTY);
  const both = toggleFull({ ...web, term: true });
  const after = shut(both, "browser");
  assert.equal(after.show, null);
  assert.equal(after.term, true);
  assert.equal(after.full, false);
  assert.equal(hide(both).full, false);
});

test("closing only hides: the page and the terminal stay", () => {
  const p = hide({ ...web, term: true, btw: "x" });
  assert.equal(p.show, null);
  assert.equal(p.url, "https://example.com/");
  assert.equal(p.term, true);
  assert.equal(p.btw, "x");
  // and the same section again brings them back as they were
  const back = toggleSection(p, "browser");
  assert.equal(back.show, "browser");
  assert.equal(back.n, p.n);
});

test("the switch and the hotkeys: a section, or closed when it is in front", () => {
  let p = toggleSection(EMPTY, "unter");
  assert.equal(p.show, "unter");
  p = toggleSection(p, "terminal");
  assert.deepEqual([p.show, p.term], ["terminal", true]);
  p = toggleSection(p, "browser");
  assert.equal(p.show, "browser");
  assert.equal(p.url, "https://www.google.com/");
  p = toggleSection(p, "browser");
  assert.equal(p.show, null);
});

test("⌥⌘U / ⌥⌘B / ⌥⌘T by key code, nothing else", () => {
  const k = (o: Partial<{ code: string; key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>) => sectionKey({ code: "KeyU", key: "ü", metaKey: true, ctrlKey: false, shiftKey: false, altKey: true, ...o });
  assert.equal(k({}), "unter");
  assert.equal(k({ code: "KeyB", key: "∫" }), "browser");
  assert.equal(k({ code: "KeyT", key: "†" }), "terminal");
  assert.equal(k({ code: "KeyR" }), null);
  assert.equal(k({ altKey: false }), null);
  assert.equal(k({ shiftKey: true }), null);
  assert.equal(k({ metaKey: false }), null);
  assert.equal(k({ metaKey: false, ctrlKey: true }), "unter");
});

test("nothing opens by itself: the next visit starts closed, the contents are still there", () => {
  const st = mem();
  savePane("a", toggleFull({ ...web, term: true }), st);
  const a = loadPane("a", st);
  assert.equal(a.show, null);
  assert.equal(a.full, false);
  assert.equal(a.term, false);
  assert.equal(a.url, "https://example.com/");
  // older entries (with show) load closed too
  st.setItem(paneKey("e"), JSON.stringify({ show: "browser", url: "https://x.test/", full: true, term: true }));
  assert.deepEqual([loadPane("e", st).show, loadPane("e", st).full, loadPane("e", st).term], [null, false, false]);
  // nothing to keep: nothing stored
  savePane("b", { ...EMPTY, show: "unter" }, st);
  assert.equal(st.m.has(paneKey("b")), false);
  savePane("a", shut(a, "browser"), st);
  assert.equal(st.m.has(paneKey("a")), false);
  // the device size stays
  savePane("d", { ...EMPTY, vp: "mobile" }, st);
  assert.equal(loadPane("d", st).vp, "mobile");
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
