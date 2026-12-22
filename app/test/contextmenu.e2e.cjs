// Native right-click menu, end to end (22 Dec): a real right-click (sendInputEvent) on the Jeff page and in a
// browser tab reaches contextmenu.cjs and pops the right menu. Invisible window (see below), its own profile; the
// popup is caught (Menu.prototype.popup), so nothing appears on screen and no entry runs (clipboard untouched).
//   app/node_modules/.bin/electron app/test/contextmenu.e2e.cjs          → exit 0 = pass
const { app, BaseWindow, WebContentsView, Menu } = require("electron");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

app.setPath("userData", path.join(os.tmpdir(), "jeff-contextmenu-test"));
app.dock?.hide();

const fail = (msg) => (console.error("FAIL", msg), app.exit(1));
const once = (em, ev) => new Promise((r) => em.once(ev, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Every popup is recorded instead of shown.
let popped = [];
Menu.prototype.popup = function (opts) {
  popped.push({ labels: this.items.filter((i) => i.type !== "separator").map((i) => i.label), enabled: Object.fromEntries(this.items.map((i) => [i.label, i.enabled])), opts: opts ?? {} });
};

const HTML = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title>
<style>body{margin:0;font:16px sans-serif} #f,#p,#a,#row{position:absolute;left:20px} #f{top:20px;width:300px;height:30px} #p{top:80px} #a{top:140px} #row{top:200px;width:200px;height:30px}</style>
<input id=f value="Hallo Welt">
<p id=p>Kaufvertrag Musterstraße zwölf</p>
<a id=a href="https://example.com/ziel">Ein Link</a>
<button id=row oncontextmenu="event.preventDefault(); window.custom = (window.custom || 0) + 1">Session-Zeile</button>`;

/** Right-click at the centre of `sel` (input in view px, as macOS delivers it; `scale`: a device size). Resolves with the menu
 *  popped within 1.5 s, or null. */
async function rightClick(wc, sel, { select, scale = 1 } = {}) {
  const r = await wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    ${select ? "const rg = document.createRange(); rg.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(rg);" : ""}
    const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
  // Under a device size the view shows the page scaled: a point on screen is CSS px × scale.
  return clickAt(wc, Math.round(r.x * scale), Math.round(r.y * scale));
}
async function clickAt(wc, x, y) {
  popped = [];
  wc.focus();
  wc.sendInputEvent({ type: "mouseMove", x, y });
  wc.sendInputEvent({ type: "mouseDown", x, y, button: "right", clickCount: 1 });
  wc.sendInputEvent({ type: "mouseUp", x, y, button: "right", clickCount: 1 });
  for (let i = 0; i < 30 && !popped.length; i++) await wait(50);
  return popped[0] ?? null;
}
const has = (m, ...labels) => m && labels.every((l) => m.labels.includes(l));

app.whenReady().then(async () => {
  const srv = http.createServer((_q, s) => s.end(HTML)).listen(0, "127.0.0.1");
  await once(srv, "listening");
  const base = `http://127.0.0.1:${srv.address().port}`;

  const { attachContextMenu } = require("../contextmenu.cjs");
  const { initBrowser, browserHandlers, _test } = require("../browser.cjs");
  // A never-shown window gets no input for an http page (Chromium routes it only to painted views). So it is shown,
  // but invisible: fully transparent, far off screen, not focusable, without taking the focus (showInactive).
  const win = new BaseWindow({ show: false, x: -4000, y: 0, width: 1200, height: 800, focusable: false });
  win.setOpacity(0);
  win.showInactive();
  const page = new WebContentsView({ webPreferences: { spellcheck: true } });
  win.contentView.addChildView(page);
  page.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  // The same wiring as main.cjs (paste and files are stubs: nothing is clicked).
  attachContextMenu(page.webContents, { kind: "page", window: () => win, paste: () => {}, files: async () => [] });
  initBrowser(win, () => {});
  const h = browserHandlers();
  await page.webContents.loadURL(base + "/app");

  // Jeff page.
  let m = await rightClick(page.webContents, "#f");
  if (!has(m, "Ausschneiden", "Kopieren", "Einsetzen", "Alles auswählen", "Widerrufen")) return fail(`page text field: ${JSON.stringify(m)}`);
  if (m.enabled["Alles auswählen"] !== true) return fail("page text field: Alles auswählen not enabled");
  if (m.labels.includes("Element untersuchen")) return fail("page: Element untersuchen on the Jeff page");
  if (!m.opts.frame) return fail("popup without frame (macOS entries)");
  if ("x" in m.opts || "y" in m.opts) return fail("popup with x/y: must open at the mouse pointer");
  if (m.opts.window !== win) return fail("popup not on the window");
  m = await rightClick(page.webContents, "#p", { select: true });
  if (!has(m, "Mit Google suchen", "Kopieren") || !m.labels.some((l) => l.includes("nachschlagen"))) return fail(`page selection: ${JSON.stringify(m)}`);
  await page.webContents.executeJavaScript("getSelection().removeAllRanges()");
  m = await rightClick(page.webContents, "#a");
  if (!has(m, "Link öffnen", "Link kopieren")) return fail(`page link: ${JSON.stringify(m)}`);
  m = await rightClick(page.webContents, "#row");
  if (m) return fail(`session row: a native menu besides the own one: ${JSON.stringify(m)}`);
  if ((await page.webContents.executeJavaScript("window.custom")) !== 1) return fail("session row: own menu handler did not run");
  m = await clickAt(page.webContents, 900, 600);
  if (m) return fail(`page free space: expected no menu, got ${JSON.stringify(m)}`);
  console.log("ok Jeff page: field, selection, link; row and free space without a native menu");

  // Browser tab, placed with an offset like the session pane.
  const id = h["browser:open"](null, base + "/tab", {});
  h["browser:bounds"](null, { x: 600, y: 60, width: 600, height: 740 });
  const tab = _test.tabs().find((t) => t.id === id).view.webContents;
  if (tab.isLoading()) await once(tab, "did-stop-loading");
  m = await rightClick(tab, "#f");
  if (!has(m, "Ausschneiden", "Einsetzen", "Element untersuchen") || m.labels.at(-1) !== "Element untersuchen") return fail(`tab text field: ${JSON.stringify(m)}`);
  m = await rightClick(tab, "#p", { select: true });
  if (!has(m, "Mit Google suchen", "Kopieren", "Element untersuchen")) return fail(`tab selection: ${JSON.stringify(m)}`);
  await tab.executeJavaScript("getSelection().removeAllRanges()");
  m = await rightClick(tab, "#a");
  if (!has(m, "Link in neuem Tab öffnen", "Im Standardbrowser öffnen", "Link kopieren")) return fail(`tab link: ${JSON.stringify(m)}`);
  m = await clickAt(tab, 400, 600);
  if (!has(m, "Zurück", "Vorwärts", "Neu laden", "Element untersuchen")) return fail(`tab free space: ${JSON.stringify(m)}`);
  console.log("ok browser tab: field, selection, link, free space");

  // The same tab at a device size (Mobil: the mouse acts as touch there), scaled down: the menu is for what is under
  // the pointer (browser.cjs sends the right press in again as a mouse press).
  h["browser:device"](null, id, { name: "mobile", scale: 0.5 });
  await _test.tabs().find((t) => t.id === id).emu;
  await wait(300);
  m = await rightClick(tab, "#a", { scale: 0.5 });
  if (!has(m, "Link in neuem Tab öffnen")) return fail(`scaled tab link: ${JSON.stringify(m)}`);
  m = await rightClick(tab, "#f", { scale: 0.5 });
  if (!has(m, "Einsetzen")) return fail(`scaled tab field: ${JSON.stringify(m)}`);
  // Afterwards the mouse is touch again (a left click arrives as a touch click).
  await wait(300);
  await tab.executeJavaScript("window.clicks = []; addEventListener('click', (e) => clicks.push(e.pointerType), true)");
  tab.sendInputEvent({ type: "mouseDown", x: 150, y: 300, button: "left", clickCount: 1 });
  tab.sendInputEvent({ type: "mouseUp", x: 150, y: 300, button: "left", clickCount: 1 });
  await wait(300);
  const clicks = await tab.executeJavaScript("window.clicks");
  if (!clicks.includes("touch")) return fail(`scaled tab: mouse is no longer touch after a right-click (${clicks})`);
  console.log("ok scaled tab (Mobil, 0.5): link and field menus, touch back on");

  console.log("PASS contextmenu: native menu on page and tab, none on own-menu rows");
  app.exit(0);
}).catch((e) => fail(e?.stack ?? e));
