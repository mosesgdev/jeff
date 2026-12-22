// The native right-click menu (Alex, 22 Dec: "Rechtsklick zeigt nichts"). Electron shows none by itself: every
// webContents that should have one is wired here (the Jeff page in main.cjs, every browser tab and its popups in
// browser.cjs).
//
// Rule (DESIGN.md "Rechtsklick"): Jeff's own objects (session rows, rail) have their own menu (web/src/ui/
// ContextMenu.tsx). It calls preventDefault on the DOM event, so Chromium never reports `context-menu` and no
// second menu can appear. Everywhere else the native menu, built from what was right-clicked:
//   - a misspelled word: suggestions, "Zum Wörterbuch hinzufügen"
//   - a link: open it (in a browser tab: in a new tab), in the default browser, copy it. Only http/https go to a
//     browser, mailto/tel to the system; any other scheme can only be copied.
//   - an image: copy, save, copy its address
//   - selected text: look it up (macOS dictionary), search with Google, copy
//   - a text field: undo/redo, cut/copy/paste (on the Jeff page with copied Finder files: attach them), select all
//   - nothing of that in a browser tab: back, forward, reload. On the Jeff page nothing → no menu at all.
//   - browser tabs end with "Element untersuchen".
// The menu opens at the mouse pointer (popup without x/y): params.x/y are in the view's coordinates, the window is
// a BaseWindow with several views (and a tab may be shown scaled at a device size). `frame` is passed so macOS adds
// its own entries (Dienste, Schreibwerkzeuge, automatisches Ausfüllen).
//
// menuItems() is pure (no Electron): what the menu holds for these params. Tests: app/contextmenu.test.cjs,
// app/test/contextmenu.e2e.cjs.

const WEB = /^https?:/i;
const SYSTEM = /^(mailto|tel):/i;
const IMAGE_SRC = /^(https?|data|blob):/i;

const sep = { type: "separator" };
const shortText = (s, n = 24) => {
  const t = String(s).replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  // Cut at a word when one ends after the first third, else in the word.
  const cut = t.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return (sp > n / 3 ? cut.slice(0, sp) : cut.slice(0, n - 1)).trimEnd() + "…";
};

/**
 * What the native menu shows for a right-click. `p`: Electron's ContextMenuParams (only plain fields are read).
 * `ctx`: { kind: "page" | "tab", canBack, canForward, files (Finder files on the clipboard), mac }.
 * Returns items { label, action, arg?, enabled } and separators; [] = show no menu.
 */
function menuItems(p, ctx = {}) {
  const tab = ctx.kind === "tab";
  const mac = ctx.mac ?? process.platform === "darwin";
  const ef = p.editFlags ?? {};
  const groups = [];
  // `enabled` left out (fewer than 4 arguments) means usable; passed, an unknown flag (undefined) means not.
  const item = (label, action, arg, ...en) => ({ label, action, ...(arg !== undefined ? { arg } : {}), enabled: en.length ? !!en[0] : true });

  // Spelling (only in a field, where the word can be replaced).
  if (p.isEditable && p.misspelledWord) {
    const sugg = (p.dictionarySuggestions ?? []).slice(0, 6).map((w) => item(w, "replace", w));
    groups.push([...(sugg.length ? sugg : [item("Keine Vorschläge", "none", undefined, false)]), item("Zum Wörterbuch hinzufügen", "learn", p.misspelledWord)]);
  }

  const link = String(p.linkURL ?? "");
  if (link) {
    const g = [];
    if (WEB.test(link)) {
      if (tab) g.push(item("Link in neuem Tab öffnen", "openTab", link), item("Im Standardbrowser öffnen", "external", link));
      else g.push(item("Link öffnen", "external", link));
    } else if (SYSTEM.test(link)) g.push(item("Link öffnen", "external", link));
    g.push(item(link.toLowerCase().startsWith("mailto:") ? "E-Mail-Adresse kopieren" : "Link kopieren", "copyLink", link.toLowerCase().startsWith("mailto:") ? link.slice(7).split("?")[0] : link));
    groups.push(g);
  }

  const src = String(p.srcURL ?? "");
  if (p.mediaType === "image" && src) {
    const g = [item("Bild kopieren", "copyImage", undefined, p.hasImageContents !== false)];
    if (IMAGE_SRC.test(src)) g.push(item("Bild sichern …", "saveImage", src));
    if (WEB.test(src)) g.push(item("Bildadresse kopieren", "copyLink", src));
    groups.push(g);
  }

  const sel = String(p.selectionText ?? "").trim();
  if (sel) {
    const g = [];
    if (mac) g.push(item(`„${shortText(sel)}“ nachschlagen`, "lookUp"));
    g.push(item("Mit Google suchen", tab ? "searchTab" : "searchExternal", "https://www.google.com/search?q=" + encodeURIComponent(sel.slice(0, 500))));
    if (!p.isEditable) g.push(item("Kopieren", "copy", undefined, ef.canCopy !== false));
    groups.push(g);
  }

  if (p.isEditable) {
    const paste = !!ef.canPaste || (!tab && !!ctx.files);
    groups.push(
      [item("Widerrufen", "undo", undefined, ef.canUndo), item("Wiederholen", "redo", undefined, ef.canRedo)],
      [
        item("Ausschneiden", "cut", undefined, ef.canCut),
        item("Kopieren", "copy", undefined, ef.canCopy),
        item("Einsetzen", "paste", undefined, paste),
        item("Einsetzen und Stil anpassen", "pasteAndMatchStyle", undefined, ef.canPaste && ef.canEditRichly !== false),
        item("Alles auswählen", "selectAll", undefined, ef.canSelectAll),
      ],
    );
  }

  // Free space in a browser tab: the page's own navigation.
  if (tab && !groups.length) groups.push([item("Zurück", "back", undefined, ctx.canBack), item("Vorwärts", "forward", undefined, ctx.canForward), item("Neu laden", "reload")]);
  if (tab) groups.push([item("Element untersuchen", "inspect")]);

  return groups.filter((g) => g.length).flatMap((g, i) => (i ? [sep, ...g] : g));
}

/**
 * Wires the native menu to a webContents. `opts`:
 *  - kind: "page" (the Jeff page) or "tab" (a browser tab or its popup)
 *  - window(): the window the menu belongs to
 *  - paste(wc): the Edit menu's paste (main.cjs: copied Finder files are attached on the Jeff page)
 *  - files(): Finder files on the clipboard (Promise<string[]>), so "Einsetzen" is usable for them
 *  - openTab(url): opens a Jeff browser tab next to this one
 */
function attachContextMenu(wc, opts) {
  const { Menu, shell, clipboard } = require("electron");
  wc.on("context-menu", async (_e, p) => {
    const tab = opts.kind === "tab";
    const files = !tab && p.isEditable && opts.files ? ((await opts.files().catch(() => [])) ?? []).length > 0 : false;
    if (wc.isDestroyed()) return;
    const items = menuItems(p, { kind: opts.kind, files, canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward() });
    if (!items.length) return;
    const { x, y } = p;
    const run = (it) => {
      if (wc.isDestroyed()) return;
      switch (it.action) {
        case "replace": return wc.replaceMisspelling(it.arg);
        case "learn": return wc.session.addWordToSpellCheckerDictionary(it.arg);
        case "openTab": return WEB.test(it.arg) && opts.openTab?.(it.arg);
        case "searchTab": return opts.openTab ? opts.openTab(it.arg) : shell.openExternal(it.arg);
        case "external":
        case "searchExternal":
          return (WEB.test(it.arg) || SYSTEM.test(it.arg)) && shell.openExternal(it.arg).catch(() => {});
        case "copyLink": return clipboard.writeText(it.arg);
        case "copyImage": return wc.copyImageAt(x, y);
        case "saveImage": return wc.downloadURL(it.arg);
        case "lookUp": return wc.showDefinitionForSelection();
        case "paste": return opts.paste ? opts.paste(wc) : wc.paste();
        case "undo": case "redo": case "cut": case "copy": case "pasteAndMatchStyle": case "selectAll":
          return wc[it.action]();
        case "back": return wc.navigationHistory.goBack();
        case "forward": return wc.navigationHistory.goForward();
        case "reload": return wc.reload();
        case "inspect": return wc.inspectElement(x, y);
      }
    };
    const menu = Menu.buildFromTemplate(items.map((it) => (it.type ? it : { label: it.label, enabled: it.enabled, click: () => run(it) })));
    const win = opts.window?.();
    menu.popup({ ...(win && !win.isDestroyed?.() ? { window: win } : {}), ...(p.frame ? { frame: p.frame } : {}), sourceType: p.menuSourceType });
  });
}

module.exports = { menuItems, attachContextMenu };
