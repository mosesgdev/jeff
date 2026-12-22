// The native right-click menu's content (contextmenu.cjs menuItems). Run: node --test app/contextmenu.test.cjs
// (part of pnpm test). The real right-click in Electron: app/test/contextmenu.e2e.cjs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { menuItems } = require("./contextmenu.cjs");

const base = { x: 10, y: 10, linkURL: "", srcURL: "", mediaType: "none", hasImageContents: false, isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [], editFlags: {} };
const P = (o) => ({ ...base, ...o });
const labels = (items) => items.map((i) => (i.type === "separator" ? "—" : i.label));
const byLabel = (items, l) => items.find((i) => i.label === l);
const page = { kind: "page", mac: true };
const tab = { kind: "tab", mac: true, canBack: true, canForward: false };
const allFlags = { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canSelectAll: true, canEditRichly: true };

test("text field: edit entries, enabled by editFlags", () => {
  const m = menuItems(P({ isEditable: true, editFlags: allFlags }), page);
  assert.deepEqual(labels(m), ["Widerrufen", "Wiederholen", "—", "Ausschneiden", "Kopieren", "Einsetzen", "Einsetzen und Stil anpassen", "Alles auswählen"]);
  assert.equal(byLabel(m, "Wiederholen").enabled, false);
  assert.equal(byLabel(m, "Widerrufen").enabled, true);
  const empty = menuItems(P({ isEditable: true, editFlags: { canPaste: false, canSelectAll: true } }), page);
  assert.equal(byLabel(empty, "Einsetzen").enabled, false);
  assert.equal(byLabel(empty, "Ausschneiden").enabled, false);
});

test("text field on the Jeff page: copied Finder files make Einsetzen usable", () => {
  const m = menuItems(P({ isEditable: true, editFlags: { canPaste: false } }), { ...page, files: true });
  assert.equal(byLabel(m, "Einsetzen").enabled, true);
  assert.equal(byLabel(m, "Einsetzen").action, "paste");
  assert.equal(byLabel(m, "Einsetzen und Stil anpassen").enabled, false);
});

test("misspelled word: suggestions and Zum Wörterbuch hinzufügen first", () => {
  const m = menuItems(P({ isEditable: true, misspelledWord: "Hallp", dictionarySuggestions: ["Hallo", "Halle"], editFlags: allFlags }), page);
  assert.deepEqual(labels(m).slice(0, 4), ["Hallo", "Halle", "Zum Wörterbuch hinzufügen", "—"]);
  assert.deepEqual([m[0].action, m[0].arg], ["replace", "Hallo"]);
  assert.equal(byLabel(m, "Zum Wörterbuch hinzufügen").arg, "Hallp");
  const none = menuItems(P({ isEditable: true, misspelledWord: "xqzt", editFlags: allFlags }), page);
  assert.equal(none[0].label, "Keine Vorschläge");
  assert.equal(none[0].enabled, false);
});

test("selected text: look up, Google, copy; search stays outside on the page, a tab in the browser", () => {
  const m = menuItems(P({ selectionText: "Kaufvertrag Musterstraße 12 in Berlin", editFlags: { canCopy: true } }), page);
  assert.deepEqual(labels(m), ["„Kaufvertrag…“ nachschlagen", "Mit Google suchen", "Kopieren"]);
  assert.equal(m[0].action, "lookUp");
  assert.equal(m[1].action, "searchExternal");
  assert.equal(m[1].arg, "https://www.google.com/search?q=Kaufvertrag%20Musterstra%C3%9Fe%2012%20in%20Berlin");
  const t = menuItems(P({ selectionText: "Wort", editFlags: { canCopy: true } }), tab);
  assert.equal(byLabel(t, "Mit Google suchen").action, "searchTab");
  assert.equal(labels(t).at(-1), "Element untersuchen");
  assert.ok(!labels(t).includes("Zurück"), "a selection is not free space");
  // Not on a Mac: no dictionary entry.
  assert.ok(!labels(menuItems(P({ selectionText: "Wort" }), { kind: "page", mac: false })).some((l) => l.includes("nachschlagen")));
});

test("link: page opens outside, tab opens a new tab or the default browser, both copy", () => {
  const m = menuItems(P({ linkURL: "https://example.com/a" }), page);
  assert.deepEqual(labels(m), ["Link öffnen", "Link kopieren"]);
  assert.deepEqual([m[0].action, m[0].arg], ["external", "https://example.com/a"]);
  const t = menuItems(P({ linkURL: "https://example.com/a" }), tab);
  assert.deepEqual(labels(t), ["Link in neuem Tab öffnen", "Im Standardbrowser öffnen", "Link kopieren", "—", "Element untersuchen"]);
  assert.equal(t[0].action, "openTab");
  const mail = menuItems(P({ linkURL: "mailto:a@b.de?subject=x" }), page);
  assert.deepEqual(labels(mail), ["Link öffnen", "E-Mail-Adresse kopieren"]);
  assert.equal(mail[1].arg, "a@b.de");
});

test("unsafe link schemes are never opened, only copied", () => {
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "zoommtg://x", "data:text/html,<b>x</b>", "vbscript:x", "jeff://view/x", "smb://host/share"]) {
    for (const ctx of [page, tab]) {
      const m = menuItems(P({ linkURL: url }), ctx);
      const opens = m.filter((i) => ["external", "openTab", "searchTab", "searchExternal"].includes(i.action));
      assert.deepEqual(opens, [], `${url} ${ctx.kind}`);
      assert.ok(byLabel(m, "Link kopieren"), url);
    }
  }
});

test("image: copy, save, copy address", () => {
  const m = menuItems(P({ mediaType: "image", srcURL: "https://example.com/a.png", hasImageContents: true }), page);
  assert.deepEqual(labels(m), ["Bild kopieren", "Bild sichern …", "Bildadresse kopieren"]);
  assert.deepEqual([m[1].action, m[1].arg], ["saveImage", "https://example.com/a.png"]);
  const data = menuItems(P({ mediaType: "image", srcURL: "data:image/png;base64,AAAA", hasImageContents: true }), page);
  assert.deepEqual(labels(data), ["Bild kopieren", "Bild sichern …"]);
  const file = menuItems(P({ mediaType: "image", srcURL: "file:///x.png", hasImageContents: true }), page);
  assert.deepEqual(labels(file), ["Bild kopieren"]);
  // A linked image: link entries, then image entries.
  const both = menuItems(P({ linkURL: "https://example.com", mediaType: "image", srcURL: "https://example.com/a.png", hasImageContents: true }), page);
  assert.deepEqual(labels(both), ["Link öffnen", "Link kopieren", "—", "Bild kopieren", "Bild sichern …", "Bildadresse kopieren"]);
});

test("free space: nothing on the Jeff page, navigation in a tab", () => {
  assert.deepEqual(menuItems(P({}), page), []);
  const t = menuItems(P({}), tab);
  assert.deepEqual(labels(t), ["Zurück", "Vorwärts", "Neu laden", "—", "Element untersuchen"]);
  assert.equal(byLabel(t, "Zurück").enabled, true);
  assert.equal(byLabel(t, "Vorwärts").enabled, false);
});

test("browser tab: Element untersuchen always last, never on the Jeff page", () => {
  for (const p of [P({ isEditable: true, editFlags: allFlags }), P({ linkURL: "https://x.de" }), P({ selectionText: "x" })]) {
    assert.equal(labels(menuItems(p, tab)).at(-1), "Element untersuchen");
    assert.ok(!labels(menuItems(p, page)).includes("Element untersuchen"));
  }
});

test("no separators at the start, end or twice", () => {
  for (const p of [P({}), P({ isEditable: true, misspelledWord: "x" }), P({ linkURL: "javascript:x", selectionText: "y" })])
    for (const ctx of [page, tab]) {
      const l = labels(menuItems(p, ctx));
      assert.notEqual(l[0], "—");
      assert.notEqual(l.at(-1), "—");
      assert.ok(!l.join("|").includes("—|—"));
    }
});
