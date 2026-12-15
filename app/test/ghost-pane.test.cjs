// Ghost pane check (15 Dec): a browser tab shown in a session's pane must not stay over the app page after
// that page reloads or crashes. Runs the real browser.cjs in Electron with a hidden window (never shown):
//   app/node_modules/.bin/electron app/test/ghost-pane.test.cjs          → exit 0 = pass
// JEFF_GHOST_CONTROL=1 runs without watchAppPage and expects the old bug (the view stays visible).
const { app, BaseWindow, WebContentsView, ipcMain } = require("electron");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

app.setPath("userData", path.join(os.tmpdir(), "jeff-ghost-pane-test"));
app.dock?.hide();
const control = !!process.env.JEFF_GHOST_CONTROL;

const fail = (msg) => (console.error("FAIL", msg), app.exit(1));
const once = (wc, ev) => new Promise((r) => wc.once(ev, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const srv = http.createServer((_q, s) => s.end("<!doctype html><title>t</title><p>page</p>")).listen(0, "127.0.0.1");
  await once(srv, "listening");
  const base = `http://127.0.0.1:${srv.address().port}`;

  const { initBrowser, browserHandlers, watchAppPage, _test } = require("../browser.cjs");
  const win = new BaseWindow({ show: false, width: 1200, height: 800 });
  const page = new WebContentsView();
  win.contentView.addChildView(page);
  page.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  initBrowser(win, () => {});
  if (!control) watchAppPage(page.webContents);
  const h = browserHandlers();
  const visible = () => _test.tabs().filter((t) => t.view && t.view.getVisible() && t.view.getBounds().x >= 0).map((t) => t.id);

  await Promise.all([page.webContents.loadURL(base + "/app"), once(page.webContents, "did-finish-load")]);

  // The pane opens a tab and reports where it goes.
  const id = h["browser:open"](null, base + "/tab", {});
  h["browser:bounds"](null, { x: 600, y: 60, width: 600, height: 740 });
  if (visible().join() !== String(id)) return fail("tab not shown while the pane reports bounds");

  // The app page reloads (deploy, ⌘R): no cleanup reaches the shell.
  page.webContents.reload();
  await once(page.webContents, "did-finish-load");
  const afterReload = visible();
  if (control) {
    if (!afterReload.length) return fail("control: expected the old bug (view still visible)");
    console.log("CONTROL ok: without watchAppPage the view stays visible after reload", afterReload);
    return app.exit(0);
  }
  if (afterReload.length) return fail(`view still visible after reload: ${afterReload}`);
  if (_test.bounds() !== null) return fail("bounds not reset after reload");
  if (!_test.tabs().some((t) => t.id === id)) return fail("tab was closed, should only be hidden");

  // Shown again by a new pane, then the page crashes.
  h["browser:bounds"](null, { x: 600, y: 60, width: 600, height: 740 });
  if (!visible().length) return fail("tab not shown again");
  page.webContents.forcefullyCrashRenderer();
  await wait(300);
  if (visible().length) return fail("view still visible after a crash");

  console.log("PASS ghost-pane: reload and crash hide the tab, tab kept");
  app.exit(0);
}).catch((e) => fail(e?.stack ?? e));
