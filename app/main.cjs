// Jeff's window. Loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410;
// on the MacBook that is the tunnel to mini1) and owns the browser tabs (browser.cjs).
// Only the app page gets the shell API (preload.cjs) and only its IPC calls are answered.
const { app, BaseWindow, WebContentsView, ipcMain, Menu, shell, Notification, nativeTheme, nativeImage, webContents } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { initBrowser, browserHandlers, watchAppPage } = require("./browser.cjs");
const { startClipboard, clipboardHandlers, copiedFiles } = require("./clipboard.cjs");
const { hexHandlers } = require("./hex.cjs");
const { initSpotlight, stopSpotlight, spotlightFocused, spotlightKey, spotlightMenu } = require("./spotlight.cjs");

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

const isApp = (e) => !!page && e.sender === page.webContents && new URL(e.senderFrame?.url ?? "about:blank").origin === APP_ORIGIN;
const send = (channel, payload) => page && !page.webContents.isDestroyed() && page.webContents.send(channel, payload);

function createWindow(view) {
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
  const hash = view ? encodeURIComponent(view) : process.env.JEFF_HASH;
  page.webContents.loadURL(APP_URL + "/?shell=mac" + (hash ? "#" + hash : "")).catch(() => {});
  page.webContents.on("did-fail-load", () => setTimeout(() => page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {}), 3000));
  // A new app page (reload, deploy reload, ⌘R, crash) starts without any browser pane: hide the tabs, or the
  // native view stays over the new page and takes its clicks. The old page never ran its cleanup.
  watchAppPage(page.webContents);
  // A crashed or killed page leaves only the black window behind: load it again.
  page.webContents.on("render-process-gone", (_e, d) => {
    console.error("[jeff] page gone:", d.reason);
    setTimeout(() => page && !page.webContents.isDestroyed() && page.webContents.loadURL(APP_URL + "/?shell=mac").catch(() => {}), 1000);
  });
  initBrowser(win, send);
  win.on("closed", () => ((win = null), (page = null)));
}

// The Spotlight panel hands a view to the main window: it comes forward (opened again if it was closed) and shows it.
function openMain(view) {
  if (!win) return createWindow(view), app.focus({ steal: true });
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
  send("shell:open", view);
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

// The app menu in German (macOS' own texts). "Jeff neu starten" restarts the whole process through the normal
// quit path (before-quit/will-quit run, windows close as on ⌘Q); "Jeff neu laden" (Ansicht) only reloads the page.
function appMenu() {
  return {
    label: app.name,
    submenu: [
      { role: "about", label: "Über Jeff" },
      { type: "separator" },
      {
        label: "Jeff neu starten",
        accelerator: "Alt+CmdOrCtrl+R",
        click: () => {
          app.relaunch();
          app.quit();
        },
      },
      // ⌥J or another shortcut for the Spotlight panel (app/spotlight.cjs), kept in the profile.
      ...(process.env.JEFF_SHOT ? [] : [spotlightMenu((label) => new Notification({ title: "Jeff", body: `${label} ist schon von einer anderen App belegt.` }).show())]),
      { type: "separator" },
      { role: "services", label: "Dienste" },
      { type: "separator" },
      { role: "hide", label: "Jeff ausblenden" },
      { role: "hideOthers", label: "Andere ausblenden" },
      { role: "unhide", label: "Alle einblenden" },
      { type: "separator" },
      { role: "quit", label: "Jeff beenden" },
    ],
  };
}

// A native notification with the standard macOS sound. Its subtitle is the Bereich; a click brings the window to
// the front and tells the page where to go (the session or Eingang item, shell:notify-open). Shown notifications
// are kept until clicked or closed: a garbage-collected Notification loses its click handler.
const shown = new Set();
function notify(title, body, opts) {
  if (!Notification.isSupported()) return false;
  const o = opts && typeof opts === "object" ? opts : {};
  const target = o.target && typeof o.target === "object" ? { session: typeof o.target.session === "string" ? o.target.session : undefined, item: typeof o.target.item === "string" ? o.target.item : undefined } : {};
  const n = new Notification({ title, body, subtitle: typeof o.subtitle === "string" && o.subtitle ? o.subtitle : undefined, silent: false });
  shown.add(n);
  const drop = () => shown.delete(n);
  n.on("click", () => {
    drop();
    if (!win) createWindow();
    win.show();
    win.focus();
    app.focus({ steal: true });
    page?.webContents.focus();
    send("shell:notify-open", target);
  });
  n.on("close", drop);
  n.show();
  // macOS keeps old ones in the Notification Center; the handler set must not grow without end.
  if (shown.size > 50) shown.delete(shown.values().next().value);
  return true;
}

// The Dock badge: the same "Braucht dich" count as the rail badge; 0 = no badge.
function setBadge(n) {
  const k = Math.max(0, Math.floor(Number(n) || 0));
  if (process.platform === "darwin") app.dock?.setBadge(k ? String(k) : "");
  else app.setBadgeCount(k);
}

function handle(name, fn) {
  ipcMain.handle(name, (e, ...a) => (isApp(e) ? fn(e, ...a) : null));
}

app.whenReady().then(() => {
  for (const [name, fn] of Object.entries(browserHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(clipboardHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(hexHandlers())) handle(name, fn);
  startClipboard();
  handle("shell:notify", (_e, title, body, opts) => notify(String(title), String(body), opts));
  handle("shell:badge", (_e, n) => setBadge(n));
  handle("shell:theme", (_e, mode) => (nativeTheme.themeSource = mode === "light" ? "light" : mode === "dark" ? "dark" : "system"));
  // ⌥J from any app: the floating quick panel (app/spotlight.cjs), before the menu, which shows the chosen key.
  // Not in a check run (JEFF_SHOT), which runs beside the open Jeff that holds the shortcut.
  if (!process.env.JEFF_SHOT) initSpotlight({ appUrl: APP_URL, origin: APP_ORIGIN, openMain });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      appMenu(),
      editMenu(),
      {
        label: "Ansicht",
        submenu: [
          // ⌘J in the Spotlight panel hands its session to this window (Spotlight.tsx), elsewhere it opens Jeff.
          { label: "Jeff", accelerator: "CmdOrCtrl+J", click: () => (spotlightFocused() ? spotlightKey("j") : send("shell:key", "j")) },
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
  // Jeff is the app's icon (icon.png, rendered from the live figure by scripts/app-icon.ts); a packaged app uses icon.icns.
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
app.on("will-quit", () => stopSpotlight());
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
