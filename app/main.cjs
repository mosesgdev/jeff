// Jeff's window. Loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410;
// on the MacBook that is the tunnel to mini1) and owns the browser tabs (browser.cjs).
// Only the app page gets the shell API (preload.cjs) and only its IPC calls are answered.
const { app, BaseWindow, WebContentsView, ipcMain, Menu, shell, Notification, nativeTheme } = require("electron");
const path = require("node:path");
const { initBrowser, browserHandlers } = require("./browser.cjs");

const APP_URL = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const APP_ORIGIN = new URL(APP_URL).origin;

if (!app.requestSingleInstanceLock()) app.quit();
app.setName("Jeff");

let win = null;
let page = null;

const isApp = (e) => !!page && e.sender === page.webContents && new URL(e.senderFrame?.url ?? "about:blank").origin === APP_ORIGIN;
const send = (channel, payload) => page && !page.webContents.isDestroyed() && page.webContents.send(channel, payload);

function createWindow() {
  win = new BaseWindow({ width: 1440, height: 920, minWidth: 900, minHeight: 600, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 }, backgroundColor: "#111113", title: "Jeff" });
  page = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: [`--jeff-origin=${APP_ORIGIN}`] } });
  win.contentView.addChildView(page);
  const fit = () => {
    const { width, height } = win.getContentBounds();
    page.setBounds({ x: 0, y: 0, width, height });
  };
  win.on("resize", fit);
  fit();
  // The app page never navigates away; links leave to the system browser or a Jeff tab.
  page.webContents.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== APP_ORIGIN) e.preventDefault(), shell.openExternal(url);
  });
  page.webContents.setWindowOpenHandler(({ url }) => (shell.openExternal(url), { action: "deny" }));
  page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {});
  page.webContents.on("did-fail-load", () => setTimeout(() => page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {}), 3000));
  initBrowser(win, send);
  win.on("closed", () => ((win = null), (page = null)));
}

function handle(name, fn) {
  ipcMain.handle(name, (e, ...a) => (isApp(e) ? fn(e, ...a) : null));
}

app.whenReady().then(() => {
  for (const [name, fn] of Object.entries(browserHandlers())) handle(name, fn);
  handle("shell:notify", (_e, title, body) => new Notification({ title: String(title), body: String(body) }).show());
  handle("shell:theme", (_e, mode) => (nativeTheme.themeSource = mode === "light" ? "light" : mode === "dark" ? "dark" : "system"));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      {
        label: "Ansicht",
        submenu: [
          { label: "Neuer Tab", accelerator: "CmdOrCtrl+T", click: () => send("shell:key", "t") },
          { label: "Adresse", accelerator: "CmdOrCtrl+L", click: () => send("shell:key", "l") },
          { label: "Suchen", accelerator: "CmdOrCtrl+K", click: () => send("shell:key", "k") },
          { type: "separator" },
          { role: "reload", label: "Jeff neu laden" },
          { role: "toggleDevTools" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  createWindow();
  app.on("activate", () => !win && createWindow());
});

app.on("second-instance", () => win?.focus());
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
