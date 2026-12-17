// Jeff Spotlight: ⌥J from any app opens a small floating panel (the web page `/?shell=spotlight`, Spotlight.tsx).
// A macOS panel (non-activating: the app in front stays the active app and gets its focus back when the panel
// hides), on every Space and over full-screen apps, centred in the upper third of the screen with the pointer.
// It hides on Esc at the top, on a click elsewhere (focus lost) and when it hands something to the main window.
// It is hidden, not closed: reopened within a minute the page shows what it showed (lib/spotlight.ts).
const { app, BaseWindow, BrowserWindow, globalShortcut, ipcMain, screen, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

// The shortcut is chosen in the app menu (Jeff → Spotlight-Kürzel) and kept in the profile (spotlight.json).
// ⌥J is the default; who wants to type ∆ again picks another one or "Aus".
const KEYS = [
  { key: "Alt+J", label: "⌥J" },
  { key: "Control+Alt+J", label: "⌃⌥J" },
  { key: "Alt+Space", label: "⌥ Leertaste" },
  { key: "Shift+Command+Space", label: "⇧⌘ Leertaste" },
  { key: "", label: "Aus" },
];
const prefsFile = () => path.join(app.getPath("userData"), "spotlight.json");
const readKey = () => {
  try {
    const k = JSON.parse(fs.readFileSync(prefsFile(), "utf8")).key;
    return KEYS.some((x) => x.key === k) ? k : "Alt+J";
  } catch {
    return "Alt+J";
  }
};
let KEY = "Alt+J";
const WIDTH = 680;
const MIN_H = 54;
const MAX_H = 560;

let panel = null;
let opts = null;
let height = 380;
// Whether a Jeff window had the focus when the panel came up (then Jeff was the app in front).
let jeffWasFront = false;

const alive = () => !!panel && !panel.isDestroyed();
const fromPanel = (e) => alive() && e.sender === panel.webContents && new URL(e.senderFrame?.url ?? "about:blank").origin === opts.origin;
const tell = (channel, v) => alive() && !panel.webContents.isDestroyed() && panel.webContents.send(channel, v);

function create() {
  panel = new BrowserWindow({
    type: process.platform === "darwin" ? "panel" : undefined,
    width: WIDTH,
    height,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: true,
    roundedCorners: true,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    vibrancy: "popover",
    visualEffectState: "active",
    title: "Jeff",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: [`--jeff-origin=${opts.origin}`, "--jeff-spotlight"] },
  });
  // Over full-screen apps and on whichever Space is current.
  panel.setAlwaysOnTop(true, "screen-saver");
  panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  const url = opts.appUrl + "/?shell=spotlight";
  panel.webContents.loadURL(url).catch(() => {});
  panel.webContents.on("did-fail-load", () => setTimeout(() => alive() && panel.webContents.loadURL(url).catch(() => {}), 3000));
  panel.webContents.on("render-process-gone", () => setTimeout(() => alive() && panel.webContents.loadURL(url).catch(() => {}), 1000));
  panel.webContents.on("will-navigate", (e, to) => {
    if (new URL(to).origin !== opts.origin) e.preventDefault(), shell.openExternal(to);
  });
  panel.webContents.setWindowOpenHandler(({ url: to }) => (shell.openExternal(to), { action: "deny" }));
  // A click anywhere else: away (not while its DevTools are open).
  panel.on("blur", () => !panel.webContents.isDevToolsOpened() && hide(true));
  panel.on("closed", () => (panel = null));
}

/** Centred on the screen with the pointer, its top edge a fifth down (the upper third, as Raycast/Spotlight). */
function place() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const x = Math.round(d.x + (d.width - WIDTH) / 2);
  const y = Math.round(d.y + d.height * 0.2);
  panel.setBounds({ x, y, width: WIDTH, height });
}

function show() {
  if (!alive()) create();
  jeffWasFront = !!BaseWindow.getFocusedWindow();
  place();
  panel.show();
  panel.focus();
  tell("spotlight:shown", null);
}

/** `toMain`: the main window comes forward next, so Jeff stays the active app. */
function hide(toMain = false) {
  if (!alive() || !panel.isVisible()) return;
  panel.hide();
  tell("spotlight:hidden", null);
  // The panel does not activate Jeff; should macOS have done it anyway, give the front back to the app that had it.
  if (!toMain && !jeffWasFront && process.platform === "darwin") setImmediate(() => BaseWindow.getFocusedWindow() && app.hide());
}

const toggle = () => (alive() && panel.isVisible() ? hide() : show());

/** Starts the panel: the shortcut, its page (loaded hidden, so ⌥J is instant), its IPC. `openMain(view)` brings the
 *  main window forward on that view. */
function initSpotlight(o) {
  opts = o;
  ipcMain.handle("spotlight:hide", (e) => fromPanel(e) && hide());
  ipcMain.handle("spotlight:open", (e, view) => {
    if (!fromPanel(e)) return;
    hide(true);
    opts.openMain(String(view || "jeff"));
  });
  ipcMain.handle("spotlight:size", (e, h) => {
    if (!fromPanel(e)) return;
    height = Math.max(MIN_H, Math.min(MAX_H, Math.round(Number(h) || 0)));
    const b = panel.getBounds();
    if (b.height !== height) panel.setBounds({ ...b, height });
  });
  create();
  return setKey(readKey(), false);
}

/** Registers `key` (or none for ""), drops the old one, keeps the choice. False when another app holds it. */
function setKey(key, keep = true) {
  if (KEY) globalShortcut.unregister(KEY);
  KEY = key;
  if (keep) {
    try {
      fs.writeFileSync(prefsFile(), JSON.stringify({ key }));
    } catch {}
  }
  if (!key) return true;
  const ok = globalShortcut.register(key, toggle);
  if (!ok) console.error(`[jeff] spotlight: ${key} is taken by another app`);
  return ok;
}

/** The app menu's choice of shortcut: one radio item per key. */
function spotlightMenu(onTaken) {
  return {
    label: "Spotlight-Kürzel",
    submenu: KEYS.map((k) => ({
      label: k.label,
      type: "radio",
      checked: k.key === KEY,
      click: () => !setKey(k.key) && onTaken?.(k.label),
    })),
  };
}

/** ⌘J while the panel has the keyboard: the app menu's accelerator catches it before the page, so it is handed on. */
const spotlightFocused = () => alive() && panel.isVisible() && panel.isFocused();
const spotlightKey = (k) => tell("spotlight:key", k);

const stopSpotlight = () => KEY && globalShortcut.unregister(KEY);

module.exports = { spotlightMenu, initSpotlight, stopSpotlight, spotlightFocused, spotlightKey, toggleSpotlight: toggle, hideSpotlight: hide };
