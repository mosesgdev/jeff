// Test entry for the e2e pilot: runs the real app/main.cjs unchanged, but never on Alex's screen and never touching
// his running Jeff. Every `require("electron")` (main.cjs, browser.cjs, …) gets the real module with these changes:
//   - windows are created hidden and never shown or focused (no window, no dock icon, no focus theft)
//   - userData stays the test's own --user-data-dir (main.cjs would switch to "Jeff (neu)" and then lose the
//     single-instance lock to the running app, which would come to the front)
//   - no jeff:// protocol registration, no system notifications, no links opened in the system browser
// What was blocked is kept on globalThis.__e2eBlocked for tests that want to see it (electron.evaluate).
const Module = require("node:module");
const path = require("node:path");
const real = require("electron");

const blocked = (globalThis.__e2eBlocked = []);
const note = (what, detail) => blocked.push({ what, detail: String(detail ?? "") });

const { app } = real;
app.dock?.hide();
const setPath = app.setPath.bind(app);
app.setPath = (name, p) => (name === "userData" ? note("setPath userData", p) : setPath(name, p));
app.setAsDefaultProtocolClient = (proto) => (note("setAsDefaultProtocolClient", proto), true);
app.focus = () => note("app.focus");
if (app.dock) {
  app.dock.show = () => note("dock.show");
  app.dock.setBadge = () => {};
}

class HiddenBaseWindow extends real.BaseWindow {
  constructor(opts = {}) {
    // JEFF_E2E_SIZE=<w>x<h>: the window's size for explore runs (the engine cannot resize an Electron window).
    const [w, h] = (process.env.JEFF_E2E_SIZE ?? "").split("x").map(Number);
    super({ ...opts, ...(w && h ? { width: w, height: h, minWidth: Math.min(w, opts.minWidth ?? w), minHeight: Math.min(h, opts.minHeight ?? h) } : {}), show: false });
  }
  show() {
    note("win.show");
  }
  showInactive() {
    note("win.showInactive");
  }
  focus() {
    note("win.focus");
  }
}

class NoNotification {
  static isSupported() {
    return false;
  }
  constructor(o) {
    note("notification", o?.title);
  }
  show() {}
  close() {}
  on() {
    return this;
  }
  once() {
    return this;
  }
}

const shellProxy = new Proxy(real.shell, {
  get: (t, k) => (k === "openExternal" ? async (url) => note("openExternal", url) : Reflect.get(t, k)),
});

const patched = new Proxy(real, {
  get(t, k) {
    if (k === "BaseWindow") return HiddenBaseWindow;
    if (k === "Notification") return NoNotification;
    if (k === "shell") return shellProxy;
    return Reflect.get(t, k);
  },
});

// Read-only against the real server: the tests run on Alex's live data. Anything but GET/HEAD to the Jeff origin
// (sending, answering, archiving, deleting) and every WebSocket there (Hermes chat, terminal) is cancelled.
// Registered before main.cjs's own whenReady handler, so it is in place before the page loads.
const JEFF_ORIGIN = new URL(process.env.JEFF_URL ?? "http://127.0.0.1:4410").origin;
const WS_ORIGIN = JEFF_ORIGIN.replace(/^http/, "ws");
app.whenReady().then(() => {
  real.session.defaultSession.webRequest.onBeforeRequest({ urls: [JEFF_ORIGIN + "/*", WS_ORIGIN + "/*"] }, (d, cb) => {
    const write = !["GET", "HEAD", "OPTIONS"].includes(d.method) || d.resourceType === "webSocket" || d.url.startsWith(WS_ORIGIN);
    if (write) note("request", `${d.method} ${d.url}`);
    cb({ cancel: write });
  });
});

const load = Module._load;
Module._load = function (request, ...rest) {
  return request === "electron" ? patched : load.call(this, request, ...rest);
};

// JEFF_E2E_APP_DIR: another checkout of app/ (the pilot runs the same tests against an older build).
require(path.join(process.env.JEFF_E2E_APP_DIR || path.join(__dirname, "..", "..", "app"), "main.cjs"));
