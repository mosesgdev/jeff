// Jeff's window. Loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410;
// on the MacBook that is the tunnel to mini1) and owns the browser tabs (browser.cjs).
// Only the app page gets the shell API (preload.cjs) and only its IPC calls are answered.
const { app, BaseWindow, WebContentsView, ipcMain, Menu, shell, Notification, systemPreferences, nativeTheme, nativeImage, webContents, BrowserWindow, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { initBrowser, browserHandlers, watchAppPage } = require("./browser.cjs");
const { compress } = require("./annotate.cjs");
const { startClipboard, clipboardHandlers, copiedFiles } = require("./clipboard.cjs");
const { hexHandlers } = require("./hex.cjs");
const { lights } = require("./lights.cjs");
const { launcherLink, callLink } = require("./launcher.cjs");
const { callShell } = require("./callpanel.cjs");
const { viewOfLink } = require("./link.cjs");
const { attachContextMenu } = require("./contextmenu.cjs");
const { keepView } = require("./keepview.cjs");
const { allowScreenShare, screenShareHandlers } = require("./screenshare.cjs");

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
/** The traffic lights' place and visibility for the window (lights.cjs). */
let tl = null;
/** The phone with Jeff outside the window (callpanel.cjs). */
let phone = null;
let quitting = false;

const isApp = (e) => !!page && e.sender === page.webContents && new URL(e.senderFrame?.url ?? "about:blank").origin === APP_ORIGIN;
const send = (channel, payload) => page && !page.webContents.isDestroyed() && page.webContents.send(channel, payload);

/** `hidden`: made without showing it (a call started from the launcher while the window was closed). */
function createWindow(view, { hidden = false } = {}) {
  // acceptFirstMouse: while another app is in front (a call, a shared window) macOS would use the first click only to bring
  // Jeff forward; the button turned grey under the pointer but did nothing (Alex, 29 Dec).
  win = new BaseWindow({ acceptFirstMouse: true, show: !hidden, width: 1440, height: 920, minWidth: 900, minHeight: 600, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 }, backgroundColor: "#111113", title: "Jeff" });
  page = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, additionalArguments: [`--jeff-origin=${APP_ORIGIN}`] } });
  win.contentView.addChildView(page);
  // GPT Live's "Bildschirm teilen": macOS' own picker, for this page's session only (not the browser's partition).
  allowScreenShare(page.webContents.session);
  // The native right-click menu (contextmenu.cjs); "Einsetzen" pastes like the Edit menu (copied Finder files attach).
  attachContextMenu(page.webContents, { kind: "page", window: () => win, paste: pasteInto, files: copiedFiles });
  tl = lights(win);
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
  // A new app page (reload, deploy reload, ⌘R, crash) starts without any browser pane: hide the tabs, or the
  // native view stays over the new page and takes its clicks. The old page never ran its cleanup.
  watchAppPage(page.webContents);
  // Loads the page, and again with the view it showed when the server was gone or the page crashed (keepview.cjs).
  keepView(page.webContents, { url: APP_URL + "/?shell=mac", hash: hash ? "#" + hash : "" });
  initBrowser(win, send, () => page && !page.webContents.isDestroyed() && page.webContents.focus());
  // The call belongs to the page: closing the window while one runs only hides it, the panel stays to hang up.
  win.on("close", (e) => {
    if (!phone?.active() || quitting) return;
    e.preventDefault();
    win.hide();
  });
  for (const ev of ["focus", "blur", "show", "hide", "minimize", "restore"]) win.on(ev, () => phone?.focusChanged());
  const wc = page.webContents;
  wc.on("did-start-navigation", (d) => d.isMainFrame && !d.isSameDocument && phone?.gone());
  wc.on("render-process-gone", () => phone?.gone());
  win.on("closed", () => {
    win = null;
    page = null;
    tl = null;
    phone?.gone();
    // The page goes with its window: nothing of it (a microphone) may run on unseen.
    if (!wc.isDestroyed()) wc.close();
  });
}

// A jeff:// link (the native Mac launcher, mac/) hands a view to the main window: it comes forward (opened again
// if it was closed) and shows it.
// No view: it only comes forward.
function openMain(view) {
  if (!win) return createWindow(view || undefined), app.focus({ steal: true });
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
  if (view) send("shell:open", view);
}

let pendingLink = null;
const openLink = (link) => {
  const view = viewOfLink(link);
  if (view == null) return;
  if (app.isReady()) openMain(view);
  else pendingLink = view;
};
// macOS hands the link here (also before ready, when the link started the app).
app.on("open-url", (e, link) => (e.preventDefault(), openLink(link)));
if (!process.env.JEFF_SHOT) app.setAsDefaultProtocolClient("jeff");

// Paste into a view. On the Jeff page with copied Finder files they go to the page, which attaches them (Chromium
// alone would paste only the file name). The Edit menu and the right-click menu (contextmenu.cjs) both use it.
async function pasteInto(w) {
  if (w && page && w === page.webContents && (await copiedFiles().catch(() => [])).length) return send("shell:paste-files", null);
  w?.paste();
}

// The Edit menu acts on whichever view has focus (the Jeff page or a browser tab). A BaseWindow has no
// webContents of its own, so the stock roles are not relied on. Paste: pasteInto.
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
      item("Einsetzen", "CmdOrCtrl+V", pasteInto),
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

// A native notification. Its subtitle is the Bereich; sound unless the notice is passive (Fertig). One per session:
// a newer notice about the same session replaces the older one (same id) and they group by session. A click brings
// the window to the front and tells the page where to go (shell:notify-open). In the notice itself: a text reply
// (hasReply) or Freigeben / Ablehnen, sent straight to the server's session endpoints (the page may be reloading).
// Shown notifications are kept until clicked or closed: a garbage-collected Notification loses its handlers.
const shown = new Map();
/** The server's notice id of each shown notification (key → id), so a notice that is over can be closed. */
const noticeOf = new Map();
const str = (v) => (typeof v === "string" && v ? v : undefined);
/** A click the page has not taken yet (it was closed, loading or reloading): it asks for it once ready. */
let pendingOpen = null;

/** A click on a notice: the window in front and the page at the session (or item). A closed window opens right on
 *  the session; a page that is still loading asks for the click itself (shell:notify-pending). */
function openFromNotice(target) {
  pendingOpen = { target, at: Date.now() };
  if (!win) {
    createWindow(target.session ? `session:${target.session}` : undefined);
  } else {
    if (win.isMinimized()) win.restore();
    win.show();
  }
  win.focus();
  app.focus({ steal: true });
  page?.webContents.focus();
  if (page && !page.webContents.isLoading()) send("shell:notify-open", target);
}

/** The server's list of notices still open: every other one of Jeff's is closed (it is answered or done). */
function syncNotices(open) {
  const keep = new Set((Array.isArray(open) ? open : []).map(String));
  for (const [key, id] of noticeOf) {
    if (keep.has(id)) continue;
    noticeOf.delete(key);
    const n = shown.get(key);
    shown.delete(key);
    n?.removeAllListeners();
    n?.close();
  }
}

/** The server call for an action (web/src/lib/notify.ts actionRequest is the same rule, with tests). */
function actionRequest(act, action, text) {
  const base = `/api/sessions/${encodeURIComponent(act.session)}`;
  if (action === "allow" || action === "deny") return { path: `${base}/answer`, body: { choice: action === "allow" ? "once" : "deny" } };
  return { path: `${base}/${act.reply === "answer" ? "answer" : "send"}`, body: { text } };
}

async function runAction(act, action, text) {
  const post = (r) => fetch(APP_URL + r.path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r.body) });
  try {
    let res = await post(actionRequest(act, action, text));
    // An open question that is gone meanwhile (a restart): the words go in as the next message.
    if (!res.ok && action === "reply" && act.reply === "answer") res = await post(actionRequest({ ...act, reply: "send" }, action, text));
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
  } catch (e) {
    new Notification({ title: "Nicht angekommen", body: `${action === "reply" ? "Deine Antwort" : action === "allow" ? "Die Freigabe" : "Die Ablehnung"} ging nicht an die Session: ${e.message}`, silent: false }).show();
  }
}

function notify(title, body, opts) {
  if (!Notification.isSupported()) return false;
  const o = opts && typeof opts === "object" ? opts : {};
  const target = o.target && typeof o.target === "object" ? { session: str(o.target.session), item: str(o.target.item) } : {};
  const a = o.act && typeof o.act === "object" && str(o.act.session) ? { session: o.act.session, reply: o.act.reply === "answer" || o.act.reply === "send" ? o.act.reply : undefined, approve: !!o.act.approve } : null;
  const key = target.session ? `jeff-s-${target.session}` : `jeff-${str(o.id) ?? Date.now()}`;
  shown.get(key)?.removeAllListeners();
  const n = new Notification({
    id: key,
    groupId: target.session ?? (target.item ? "eingang" : "jeff"),
    title,
    body,
    subtitle: str(o.subtitle),
    silent: o.sound === false,
    hasReply: !!a?.reply,
    replyPlaceholder: "Antwort an die Session",
    actions: a?.approve ? [{ type: "button", text: "Freigeben" }, { type: "button", text: "Ablehnen" }] : [],
  });
  shown.set(key, n);
  if (str(o.id)) noticeOf.set(key, o.id);
  else noticeOf.delete(key);
  const drop = () => shown.get(key) === n && (shown.delete(key), noticeOf.delete(key));
  n.on("click", () => {
    drop();
    openFromNotice(target);
  });
  n.on("reply", (e, legacy) => {
    drop();
    const text = String(e?.reply ?? legacy ?? "").trim();
    if (a?.reply && text) void runAction(a, "reply", text);
  });
  n.on("action", (e, legacy) => {
    drop();
    const i = typeof e?.actionIndex === "number" ? e.actionIndex : legacy;
    if (a?.approve && (i === 0 || i === 1)) void runAction(a, i === 0 ? "allow" : "deny");
  });
  n.on("close", drop);
  n.show();
  // macOS keeps old ones in the Notification Center; the handler map must not grow without end.
  if (shown.size > 50) {
    const k = shown.keys().next().value;
    shown.delete(k);
    noticeOf.delete(k);
  }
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
  // The accessibility tree stays on: 1Password's autofill for Mac apps (⌘\, the fallback when its extension cannot
  // connect, ARCHITECTURE.md "Browser") finds the fields of a web page only through it; Chromium would turn it off.
  app.setAccessibilitySupportEnabled(true);
  for (const [name, fn] of Object.entries(browserHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(clipboardHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(hexHandlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(launcherLink(systemPreferences).handlers())) handle(name, fn);
  for (const [name, fn] of Object.entries(screenShareHandlers(systemPreferences, shell))) handle(name, fn);
  startClipboard();
  handle("shell:notify", (_e, title, body, opts) => notify(String(title), String(body), opts));
  handle("shell:notify-sync", (_e, open) => syncNotices(open));
  // A page that just came up takes a click that arrived while it loaded (at most 30 s old), once.
  handle("shell:notify-pending", () => {
    const p = pendingOpen;
    pendingOpen = null;
    return p && Date.now() - p.at < 30_000 ? p.target : null;
  });
  // The phone with Jeff: the page says how its call stands; the panel and the launcher only give it orders.
  const placeFile = path.join(app.getPath("userData"), "call-panel.json");
  phone = callShell({
    BrowserWindow,
    ipcMain,
    screen,
    win: () => win,
    page: () => page,
    openWindow: () => createWindow(undefined, { hidden: true }),
    store: {
      get: () => {
        try {
          return JSON.parse(fs.readFileSync(placeFile, "utf8"));
        } catch {
          return null;
        }
      },
      set: (p) => fs.writeFile(placeFile, JSON.stringify(p), () => {}),
    },
    onChange: () => link?.changed(),
  });
  // Not a check run (JEFF_SHOT): it stands beside the real Jeff and would answer for it.
  const link = process.env.JEFF_SHOT ? null : callLink(systemPreferences, { on: () => phone.active(), run: (what) => phone.run(what) });
  handle("shell:call", (_e, s) => phone.report(s));
  handle("shell:badge", (_e, n) => setBadge(n));
  // The traffic lights follow the navigation form: in the navbar's left island (on its middle line), else the corner.
  handle("shell:nav", (_e, mode) => tl?.nav(mode));
  // Fokusmodus (web/src/ui/index.tsx): no traffic lights while it is on; the top edge stays a drag zone (the page's).
  // Shown again, they go back to the navigation form's place (lights.cjs), not Electron's default.
  handle("shell:focus", (_e, on) => tl?.focus(on));
  // The page's own picture, cut to `r` (its window coordinates): the HTML preview is sealed, only this can see it.
  handle("shell:capture", async (e, r) => {
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width < 1 || r.height < 1) return null;
    const rect = { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.round(r.width), height: Math.round(r.height) };
    return compress(await e.sender.capturePage(rect));
  });
  handle("shell:theme", (_e, mode) => (nativeTheme.themeSource = mode === "light" ? "light" : mode === "dark" ? "dark" : "system"));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      appMenu(),
      editMenu(),
      {
        label: "Ansicht",
        submenu: [
          // The page takes the keyboard too (a browser tab may have it): the cursor goes into Jeff's text field.
          { label: "Jeff", accelerator: "CmdOrCtrl+J", click: () => (page?.webContents.focus(), send("shell:key", "j")) },
          { label: "Eingang", accelerator: "CmdOrCtrl+K", click: () => send("shell:key", "k") },
          { label: "Browser", accelerator: "CmdOrCtrl+L", click: () => send("shell:key", "l") },
          { type: "separator" },
          // The navigation form (web/src/lib/navMode.ts): collapsed rail on the left or the navbar on top, per device.
          { label: "Navigation oben/links", accelerator: "CmdOrCtrl+Shift+S", click: () => send("shell:key", "nav") },
          // Fokusmodus: navigation and side columns hidden, the content takes the window (index.tsx).
          { label: "Fokusmodus", accelerator: "CmdOrCtrl+Shift+F", click: () => send("shell:key", "focus") },
          // Browser-Vollbild: the pane beside a session (browser, terminal, document) takes the content area, the chat
          // hides (web/src/ui/views/SessionPane.tsx). The menu fires while a browser tab has the focus too.
          { label: "Browser Vollbild", accelerator: "CmdOrCtrl+Shift+Enter", click: () => send("shell:key", "pane-full") },
          // The Nebenbereich beside a session (web/src/ui/views/SessionPane.tsx): that section, or closed when it is in
          // front. Here so they also work while a browser tab has the focus.
          { type: "separator" },
          { label: "Unter-Sessions", accelerator: "Alt+CmdOrCtrl+U", click: () => send("shell:key", "side:unter") },
          { label: "Browser neben der Session", accelerator: "Alt+CmdOrCtrl+B", click: () => send("shell:key", "side:browser") },
          { label: "Terminal neben der Session", accelerator: "Alt+CmdOrCtrl+T", click: () => send("shell:key", "side:terminal") },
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
  createWindow(pendingLink || undefined);
  pendingLink = null;
  // JEFF_SHOT=<file.png>: capture the window after it settled, then quit (checks and the icon render).
  if (process.env.JEFF_SHOT)
    setTimeout(async () => {
      // On the icon page the page draws the icon itself (window.__icon), with a transparent outside.
      const icon = process.env.JEFF_HASH === "icon-render" ? await page.webContents.executeJavaScript("window.__icon?.()") : null;
      const png = icon ? Buffer.from(icon.split(",")[1], "base64") : (await page.webContents.capturePage()).toPNG();
      fs.writeFileSync(process.env.JEFF_SHOT, png);
      app.quit();
    }, Number(process.env.JEFF_SHOT_WAIT ?? 5000));
  app.on("activate", () => (win ? win.isVisible() || win.show() : createWindow()));
});

app.on("second-instance", () => (win?.show(), win?.focus()));
// Quitting closes Jeff's notices: one clicked after a restart would only bring the app up, not its session.
app.on("before-quit", () => ((quitting = true), syncNotices([])));
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
