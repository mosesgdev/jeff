// Runs the real main.cjs in a test process without anything showing on this Mac: every window is fully transparent,
// takes no mouse and no focus (macOS moves an off-screen window back, so not that), no Dock icon, its own profile that
// is thrown away. What reaches outside the window is cut off: the jeff:// registration, notifications, the clipboard
// history, Hex, the native launcher. Used by widget-session.e2e.cjs; `src`: another folder with a main.cjs (an older one).
const electron = require("electron");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

function ghostMain({ url, hash, src = path.join(__dirname, "..") }) {
  const { app, BaseWindow } = electron;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "jeff-ghost-"));
  app.setPath("userData", profile);
  app.setPath = () => {};
  app.setActivationPolicy("accessory");
  app.dock?.hide();
  app.requestSingleInstanceLock = () => true;
  app.setAsDefaultProtocolClient = () => true;
  app.focus = () => {};
  app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }));
  const wins = [];
  class Ghost extends BaseWindow {
    constructor(o) {
      super({ ...o, show: false, focusable: false, hasShadow: false });
      this.setOpacity(0);
      this.setIgnoreMouseEvents(true);
      this.showInactive();
      wins.push(this);
    }
    show() {}
    focus() {}
  }
  class NoNotice {
    static isSupported() {
      return false;
    }
    on() {}
    show() {}
  }
  const fake = new Proxy(electron, { get: (t, k) => (k === "BaseWindow" ? Ghost : k === "Notification" ? NoNotice : t[k]) });
  const stubs = { "./clipboard.cjs": { startClipboard() {}, clipboardHandlers: () => ({ "clipboard:list": () => [] }), copiedFiles: async () => [] }, "./hex.cjs": { hexHandlers: () => ({ "hex:available": () => false }) }, "./launcher.cjs": { launcherLink: () => ({ handlers: () => ({ "launcher:status": () => null, "launcher:open": () => false }) }) } };
  const main = path.join(src, "main.cjs");
  const load = Module._load;
  Module._load = function (id, parent, ...a) {
    if (parent?.filename === main && id === "electron") return fake;
    if (parent?.filename === main && stubs[id]) return stubs[id];
    return load.call(this, id, parent, ...a);
  };
  delete process.env.JEFF_SHOT;
  process.env.JEFF_URL = url;
  process.env.JEFF_HASH = encodeURIComponent(hash);
  require(main);
  return { wins, page: () => wins[0]?.contentView.children[0]?.webContents };
}

module.exports = { ghostMain };
