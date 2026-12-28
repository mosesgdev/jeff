const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { callShell, _test } = require("./callpanel.cjs");
const { callLink } = require("./launcher.cjs");
const { viewOfLink } = require("./link.cjs");

const ON = { on: true, error: false, label: "Hört zu", viz: "listening", muted: false, share: "off" };
const AREA = { x: 0, y: 25, width: 1440, height: 875 };

function world({ page: has = true } = {}) {
  const w = { orders: [], changes: [], opened: 0, throttle: [], sent: [], focused: true, page: null, panels: 0, place: null };
  const mkPage = () => ({ webContents: { isDestroyed: () => false, setBackgroundThrottling: (x) => w.throttle.push(x), executeJavaScript: async (code, gesture) => void w.orders.push([/detail: "(\w+)"/.exec(code)[1], gesture]) } });
  if (has) w.page = mkPage();
  const ipcMain = new EventEmitter();
  class Panel extends EventEmitter {
    constructor(o) {
      super();
      w.panels++;
      w.options = o;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, isLoading: () => false, send: (_c, s) => w.sent.push(s) });
      this.shown = false;
      w.panel = this;
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces(_on, o) {
      w.spaces = o;
    }
    getBounds = () => ({ x: 10, y: 40 });
    loadURL = async () => queueMicrotask(() => this.webContents.emit("did-finish-load"));
    isVisible = () => this.shown;
    showInactive = () => void (this.shown = true);
    hide = () => void (this.shown = false);
  }
  w.ipcMain = ipcMain;
  w.shell = callShell({
    BrowserWindow: Panel, ipcMain, screen: { getAllDisplays: () => [{ id: 1, workArea: AREA }], getPrimaryDisplay: () => ({ id: 1 }) },
    win: () => (w.page ? { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => w.focused } : null),
    page: () => w.page, openWindow: () => (w.opened++, (w.page = mkPage())), store: { get: () => w.place, set: (p) => (w.place = p) }, onChange: (on) => w.changes.push(on),
  });
  return w;
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("the panel shows only during a call and only while Jeff is not in front; it never takes the keyboard", async () => {
  const w = world();
  w.shell.report(null);
  w.shell.report(ON);
  assert.equal(w.panels, 0, "Jeff is in front: his own bar is enough");
  assert.deepEqual([w.throttle, w.changes], [[false], [true]], "no throttling during the call");
  w.focused = false;
  w.shell.focusChanged();
  await tick(150);
  assert.equal(w.panel.shown, true);
  assert.deepEqual([w.options.type, w.options.focusable, w.options.alwaysOnTop], ["panel", false, true]);
  assert.equal(w.spaces.skipTransformProcessType, true, "Jeff keeps its Dock icon");
  assert.equal(w.sent.at(-1).label, "Hört zu");
  w.focused = true;
  w.shell.focusChanged();
  await tick(150);
  assert.equal(w.panel.shown, false);
  w.focused = false;
  w.shell.report({ ...ON, muted: true });
  assert.equal(w.panel.shown, true);
  w.shell.report(null);
  assert.equal(w.panel.shown, false);
  assert.deepEqual([w.throttle, w.changes, w.panels], [[false, true], [true, false], 1]);
  w.panel.emit("moved");
  assert.deepEqual(w.place, { x: 10, y: 40 });
});

test("its buttons are orders with a user gesture; only the panel may press, only known words", async () => {
  const w = world();
  w.focused = false;
  w.shell.report(ON);
  await tick();
  w.ipcMain.emit("call:press", { sender: w.panel.webContents }, "mute");
  w.ipcMain.emit("call:press", { sender: w.panel.webContents }, "share");
  w.ipcMain.emit("call:press", { sender: {} }, "hangup");
  w.ipcMain.emit("call:press", { sender: w.panel.webContents }, "alert(1)");
  assert.deepEqual(w.orders, [["mute", true], ["share", true]]);
});

test("a start while the window is closed or loading: it opens unseen, the call starts once the page listens, once", () => {
  const w = world({ page: false });
  assert.equal(w.shell.run("hangup"), false);
  assert.equal(w.opened, 0, "hanging up opens nothing");
  w.shell.run("start");
  w.shell.run("start");
  assert.deepEqual([w.opened, w.orders], [1, []]);
  w.shell.report(null);
  w.shell.report(null);
  assert.deepEqual(w.orders, [["start", true]]);
  // The page goes (reload, crash): the call is over for everyone.
  w.shell.report(ON);
  w.shell.gone();
  assert.equal(w.shell.active(), false);
  assert.deepEqual(w.changes, [true, false]);
});

test("the remembered place, only while a screen holds it", () => {
  const { placeOf, W, H, PAD } = _test;
  const size = { width: W + 2 * PAD, height: H + 2 * PAD };
  assert.deepEqual(placeOf({ x: 100, y: 200 }, [AREA]), { x: 100, y: 200, ...size });
  const corner = { x: 1440 - size.width, y: 25, ...size };
  for (const p of [null, { x: 5000, y: 10 }, { x: "a" }]) assert.deepEqual(placeOf(p, [AREA]), corner);
});

test("the launcher's request: start, hang up, toggle; a repeated one runs once; every one is answered", { skip: process.platform !== "darwin" }, () => {
  let hear;
  let on = false;
  const ran = [];
  const told = [];
  const link = callLink({ subscribeNotification: (n, f) => (assert.equal(n, "t.request"), (hear = f)), postNotification: (n, i, now) => told.push([n, i, now]) }, { prefix: "t", on: () => on, run: (x) => ran.push(x) });
  const ask = (id, what) => hear("t.request", { id, do: what });
  ask("1", "status");
  ask("2", "hangup");
  assert.deepEqual(ran, []);
  ask("3", "start");
  ask("3", "start");
  assert.deepEqual(ran, ["start"]);
  on = true;
  ask("4", "start");
  ask("5", "toggle");
  assert.deepEqual(ran, ["start", "hangup"]);
  ask("6", "rm -rf");
  hear("t.request", null);
  assert.deepEqual(told.at(-1), ["t.state", { id: "5", on: true }, true]);
  link.changed();
  assert.deepEqual(told.at(-1), ["t.state", { id: "", on: true }, true]);
});

test("no link starts a call: a web page can open jeff://, so it only ever shows a view", () => {
  for (const l of ["jeff://call", "jeff://anrufen", "jeff://phone/start", "jeff://call/start", "jeff://jeff?call=start", "jeff://start"]) assert.equal(viewOfLink(l), null, l);
  // What does come through is a view's name; the page takes only known ones and none of them calls (telefon.browser.test.ts).
  assert.equal(viewOfLink("jeff://view/anrufen"), "anrufen");
  assert.equal(viewOfLink("jeff://session/hermes~x"), "session:hermes~x");
  assert.equal(viewOfLink("jeff://"), "");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "main.cjs"), "utf8");
  const open = src.slice(src.indexOf("const openLink"), src.indexOf("app.setAsDefaultProtocolClient"));
  assert.ok(open.length > 100 && !/phone|callShell|jeff-call/.test(open), "the link's way never touches the phone");
});
