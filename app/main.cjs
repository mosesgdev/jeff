// Jeff's window. Loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410;
// on the MacBook that is the tunnel to mini1) and owns the browser tabs (browser.cjs).
// Only the app page gets the shell API (preload.cjs) and only its IPC calls are answered.
const { app, BaseWindow, WebContentsView, ipcMain, Menu, shell, Notification, nativeTheme, nativeImage, webContents } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { initBrowser, browserHandlers } = require("./browser.cjs");
const { startClipboard, clipboardHandlers, copiedFiles } = require("./clipboard.cjs");
const { hexHandlers } = require("./hex.cjs");

const APP_URL = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "");
const APP_ORIGIN = new URL(APP_URL).origin;

// A check run (JEFF_SHOT) gets its own profile, so it runs beside an open Jeff.
if (process.env.JEFF_SHOT) app.setPath("userData", path.join(require("node:os").tmpdir(), "jeff-shot"));
app.setName("Jeff");
// Its own profile ("Jeff (neu)"), so it runs beside the old Jeff.app until that one is retired.
if (!process.env.JEFF_SHOT) app.setPath("userData", path.join(app.getPath("appData"), "Jeff (neu)"));
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let page = null;

// The frame's real origin: a sandboxed page (an agent's HTML, CSP sandbox) on Jeff's address reports "null".
const isApp = (e) => !!page && e.sender === page.webContents && e.senderFrame?.origin === APP_ORIGIN && !new URL(e.senderFrame.url).pathname.startsWith("/api/");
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
  // Never to a file Jeff serves (/api/…): an agent's page there must not become the app page.
  page.webContents.on("will-navigate", (e, url) => {
    const u = new URL(url);
    if (u.origin !== APP_ORIGIN) e.preventDefault(), shell.openExternal(url);
    else if (u.pathname.startsWith("/api/")) e.preventDefault();
  });
  page.webContents.setWindowOpenHandler(({ url }) => (shell.openExternal(url), { action: "deny" }));
  page.webContents.loadURL(APP_URL + "/?shell=mac" + (process.env.JEFF_HASH ? "#" + process.env.JEFF_HASH : "")).catch(() => {});
  page.webContents.on("did-fail-load", () => setTimeout(() => page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {}), 3000));
  // A crashed or killed page leaves only the black window behind: load it again.
  page.webContents.on("render-process-gone", (_e, d) => {
    console.error("[jeff] page gone:", d.reason);
    setTimeout(() => page && !page.webContents.isDestroyed() && page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {}), 1000);
  });
  initBrowser(win, send);
  win.on("closed", () => ((win = null), (page = null)));
}

// The Edit menu acts on whichever view has focus (the Jeff page or a browser tab). A BaseWindow has no
// webContents of its own, so the stock roles are not relied on. Paste with copied Finder files hands them
// to the page, which attaches them (Chromium alone would paste only the file name).
function editMenu() {
  const wc = () => webContents.getFocusedWebContents() ?? page?.webContents;
  const item = (label, accelerator, fn) => ({ label, accelerator, click: () => fn(wc()) });
  return {
    label: "Bearbeiten",
    submenu: [
      item("Widerrufen", "CmdOrCtrl+Z", (w) => w?.undo()),
      item("Wiederholen", "Shift+CmdOrCtrl+Z", (w) => w?.redo()),
      { type: "separator" },
      item("Ausschneiden", "CmdOrCtrl+X", (w) => w?.cut()),
      item("Kopieren", "CmdOrCtrl+C", (w) => w?.copy()),
      item("Einsetzen", "CmdOrCtrl+V", async (w) => {
        if (w && page && w === page.webContents && (await copiedFiles().catch(() => [])).length) return send("shell:paste-files", null);
        w?.paste();
      }),
      item("Einsetzen und Stil anpassen", "Alt+Shift+CmdOrCtrl+V", (w) => w?.pasteAndMatchStyle()),
      item("Zwischenablage-Verlauf", "Shift+CmdOrCtrl+V", () => send("shell:key", "clipboard")),
      item("Löschen", undefined, (w) => w?.delete()),
      item("Alles auswählen", "CmdOrCtrl+A", (w) => w?.selectAll()),
    ],
  };
}

/** A file from Jeff's server (an artifact on mini1) saved to Downloads and shown in Finder. Only Jeff's own
 *  file routes, only a plain file name; an existing file is never overwritten ("Name (2).pdf"). */
async function revealFile(url, name) {
  if (!/^\/api\/(artifacts\/file|media|sessions\/[^/?]+\/file)\?/.test(url)) return "";
  const safe = path.basename(String(name)).replace(/[\/\\:\0]/g, "_").replace(/^\.+/, "").slice(0, 160) || "datei";
  const r = await fetch(APP_URL + url).catch(() => null);
  if (!r || !r.ok) return "";
  const dir = app.getPath("downloads");
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  let file = path.join(dir, safe);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stem} (${i})${ext}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()), { flag: "wx" });
  shell.showItemInFolder(file);
  return file;
}

function handle(name, fn) {
  ipcMain.handle(name, (e, ...a) => (isApp(e) ? fn(e, ...a) : null));
}

app.whenReady().then(() => {
  for (const [name, fn] of Object.entries(browserHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(clipboardHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(hexHandlers())) handle(name, fn);
  startClipboard();
  handle("shell:notify", (_e, title, body) => new Notification({ title: String(title), body: String(body) }).show());
  handle("files:reveal", (_e, url, name) => revealFile(String(url), String(name)).catch(() => ""));
  handle("shell:theme", (_e, mode) => (nativeTheme.themeSource = mode === "light" ? "light" : mode === "dark" ? "dark" : "system"));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      editMenu(),
      {
        label: "Ansicht",
        submenu: [
          { label: "Jeff", accelerator: "CmdOrCtrl+J", click: () => send("shell:key", "j") },
          { label: "Eingang", accelerator: "CmdOrCtrl+K", click: () => send("shell:key", "k") },
          { label: "Browser", accelerator: "CmdOrCtrl+L", click: () => send("shell:key", "l") },
          { type: "separator" },
          { role: "reload", label: "Jeff neu laden" },
          { role: "toggleDevTools" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  // Jeff is the app's icon (icon.png, made by scripts/app-icon.sh); a packaged app uses icon.icns.
  const icon = path.join(__dirname, "icon.png");
  if (process.platform === "darwin" && fs.existsSync(icon)) app.dock?.setIcon(nativeImage.createFromPath(icon));
  createWindow();
  // JEFF_SHOT=<file.png>: capture the window after it settled, then quit (checks and the icon render).
  if (process.env.JEFF_SHOT)
    setTimeout(async () => {
      // On the icon page the page draws the icon itself (window.__icon), with a transparent outside.
      const icon = process.env.JEFF_HASH === "icon-render" ? await page.webContents.executeJavaScript("window.__icon?.()") : null;
      const png = icon ? Buffer.from(icon.split(",")[1], "base64") : (await page.webContents.capturePage()).toPNG();
      fs.writeFileSync(process.env.JEFF_SHOT, png);
      app.quit();
    }, Number(process.env.JEFF_SHOT_WAIT ?? 5000));
  app.on("activate", () => !win && createWindow());
});

app.on("second-instance", () => win?.focus());
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
