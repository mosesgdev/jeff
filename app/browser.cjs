// Jeff's browser: real Chromium tabs inside the window.
//
// Design (from the predecessor, rewritten for Jeff):
//  - every tab is a WebContentsView on the main window; all tabs share one persistent session
//    ("persist:jeff-browser": one cookie jar, logins survive restarts),
//  - the web page draws the tab bar and address bar and tells us where the page area is
//    (browser:bounds); we place the active tab exactly there and send state back (browser:state),
//  - restored tabs stay unloaded until opened,
//  - hidden tabs move out of the window but keep their size (on macOS a hidden view still takes
//    clicks inside its old bounds; a 0×0 size makes sites re-lay out on every return),
//  - a plain Chrome user agent (Google and WhatsApp degrade "Electron"),
//  - RULE: a tab is visible only while a browser surface on the app page (the session's BrowserPane or the
//    Browser page) is mounted and reporting bounds. Every load of the app page (reload, deploy reload, ⌘R,
//    crash) calls hideAll() from main.cjs: an unmounted page never sends its cleanup, and a view left
//    standing would cover the new page and take every click. Tabs stay open, they are only hidden.
// Agent steps arrive from the server (browser.cmd) and run here; risky steps ask Alex first.
const { WebContentsView, session, shell, dialog, app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { createAnnotate } = require("./annotate.cjs");

const PARTITION = "persist:jeff-browser";
const UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const EXTERNAL = /^(mailto|tel|zoommtg|msteams|slack|tg|whatsapp|facetime):/i;
// Google refuses OAuth in embedded browsers ("This browser may not be secure"): that step goes to
// the system browser instead of failing inside the tab.
const GOOGLE_SIGNIN = /^https:\/\/accounts\.google\.com\/(o\/oauth2|signin\/oauth|v3\/signin|ServiceLogin|AccountChooser)/;

let win = null;
let toPage = () => {};
let tabs = []; // { id, url, title, favicon, loading, canBack, canForward, view|null }
let activeId = null;
let bounds = null; // page area on the app page; null = browser page not shown
let lastSize = { width: 1200, height: 800 };
let seq = 1;
let annotate = null; // annotate mode (annotate.cjs), made in initBrowser

const stateFile = () => path.join(app.getPath("userData"), "tabs.json");
const find = (id) => tabs.find((t) => t.id === id);
const active = () => find(activeId);

function changed() {
  toPage("browser:state", {
    active: activeId,
    tabs: tabs.map(({ id, url, title, favicon, loading, canBack, canForward }) => ({ id, url, title, favicon, loading: !!loading, canBack: !!canBack, canForward: !!canForward })),
  });
  save();
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(stateFile(), JSON.stringify({ active: activeId, tabs: tabs.map(({ id, url, title, favicon }) => ({ id, url, title, favicon })) }));
    } catch {}
  }, 500);
}

function restore() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    tabs = (s.tabs ?? []).filter((t) => /^https?:/.test(t.url)).map((t) => ({ ...t, id: seq++, view: null }));
    activeId = tabs.find((t, i) => i === s.tabs.findIndex((x) => x.id === s.active))?.id ?? tabs[0]?.id ?? null;
  } catch {}
}

/** What the user typed: a URL, a host, or a search. */
function toUrl(input) {
  const s = String(input ?? "").trim();
  if (!s) return "about:blank";
  if (/^[a-z][\w+.-]*:/i.test(s) && !/^localhost:/i.test(s)) return s;
  if (/^[^\s]+\.[a-z]{2,}(\/|$|:)/i.test(s) || /^localhost(:\d+)?/i.test(s)) return (/^localhost/i.test(s) ? "http://" : "https://") + s;
  return "https://www.google.com/search?q=" + encodeURIComponent(s);
}

function setupSession() {
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(UA);
  const allowed = new Set(["media", "display-capture", "fullscreen", "clipboard-sanitized-write", "clipboard-read", "notifications", "geolocation", "pointerLock"]);
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  ses.on("will-download", (_e, item) => item.setSavePath(path.join(app.getPath("downloads"), item.getFilename())));
}

function makeView(t) {
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.setBackgroundColor("#ffffff");
  const wc = view.webContents;
  wc.setUserAgent(UA);
  const sync = () => {
    if (wc.isDestroyed()) return;
    t.url = wc.getURL() || t.url;
    t.title = wc.getTitle() || t.title;
    t.loading = wc.isLoading();
    t.canBack = wc.navigationHistory.canGoBack();
    t.canForward = wc.navigationHistory.canGoForward();
    changed();
  };
  for (const ev of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"]) wc.on(ev, sync);
  wc.on("page-favicon-updated", (_e, icons) => {
    t.favicon = icons.find((u) => /^https?:/.test(u)) ?? t.favicon;
    changed();
  });
  // Real popups (OAuth windows) stay popups with an opener; target=_blank becomes a tab.
  wc.setWindowOpenHandler(({ url, features, disposition }) => {
    if (EXTERNAL.test(url)) return shell.openExternal(url), { action: "deny" };
    if (GOOGLE_SIGNIN.test(url)) return googleHandover(url), { action: "deny" };
    if (disposition === "new-window" || /width|height|popup/i.test(features ?? ""))
      return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true } } };
    open(url, { after: t.id, background: disposition === "background-tab" });
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (EXTERNAL.test(url)) return e.preventDefault(), shell.openExternal(url);
    if (GOOGLE_SIGNIN.test(url)) return e.preventDefault(), googleHandover(url);
  });
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !input.meta || input.alt) return;
    const k = input.key.toLowerCase();
    if (k === "[" && wc.navigationHistory.canGoBack()) e.preventDefault(), wc.navigationHistory.goBack();
    else if (k === "]" && wc.navigationHistory.canGoForward()) e.preventDefault(), wc.navigationHistory.goForward();
    else if (!input.shift && ["k", "l", "t", "w"].includes(k)) e.preventDefault(), toPage("shell:key", k);
    // ⌘D: annotate mode on or off (the pane showing this tab decides).
    else if (!input.shift && k === "d") e.preventDefault(), toPage("shell:key", "annotate");
  });
  wc.on("render-process-gone", () => ((t.title = "Abgestürzt, neu laden"), changed()));
  win.contentView.addChildView(view);
  view.setBounds(away());
  view.setVisible(false);
  t.view = view;
  return view;
}

function googleHandover(url) {
  shell.openExternal(url);
  toPage("browser:notice", { text: "Google-Anmeldung im normalen Browser geöffnet. Google erlaubt sie nicht in eingebetteten Browsern." });
}

const away = () => ({ x: -(lastSize.width + 200), y: 0, ...lastSize });
function layout() {
  if (bounds) lastSize = { width: bounds.width, height: bounds.height };
  for (const t of tabs) {
    if (!t.view) continue;
    const show = !!bounds && t.id === activeId;
    t.view.setBounds(show ? bounds : away());
    t.view.setVisible(show);
  }
}

/** The app page (re)loads or crashed: nothing on it shows a tab any more. Tabs stay, only hidden. */
function hideAll() {
  annotate?.stopAll();
  bounds = null;
  layout();
}

/** Wires the rule above to the app page: every new document and every crash hides the tabs. At the start of a
 *  load (pre-commit) and again at the commit, in case the old page still reported bounds in between. */
function watchAppPage(wc) {
  wc.on("did-start-navigation", (d) => d.isMainFrame && !d.isSameDocument && hideAll());
  wc.on("did-navigate", hideAll);
  wc.on("render-process-gone", hideAll);
}

function load(t) {
  if (!t.view) makeView(t).webContents.loadURL(t.url).catch(() => {});
}

function open(url, { after, background } = {}) {
  const t = { id: seq++, url: toUrl(url), title: "", favicon: null, view: null };
  const i = after ? tabs.findIndex((x) => x.id === after) : -1;
  tabs.splice(i >= 0 ? i + 1 : tabs.length, 0, t);
  if (!background) activeId = t.id;
  load(t);
  layout();
  changed();
  return t.id;
}

function activate(id) {
  const t = find(id);
  if (!t) return;
  activeId = id;
  load(t);
  layout();
  changed();
}

function close(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [t] = tabs.splice(i, 1);
  annotate?.stop(id);
  if (t.view) win.contentView.removeChildView(t.view), t.view.webContents.close();
  if (activeId === id) activeId = (tabs[i] ?? tabs[i - 1])?.id ?? null;
  if (activeId) load(find(activeId));
  layout();
  changed();
}

// ---- agent steps -------------------------------------------------------------------------
// Anything that sends, posts, buys or submits needs Alex's yes in a native dialog first.
const RISKY = /\b(send|senden|post|posten|submit|absenden|buy|kaufen|bestellen|order|pay|bezahlen|delete|löschen|publish|veröffentlichen)\b/i;

async function confirmStep(what) {
  const r = await dialog.showMessageBox(win, { type: "question", buttons: ["Erlauben", "Ablehnen"], defaultId: 1, cancelId: 1, message: "Jeff möchte im Browser etwas tun", detail: what });
  return r.response === 0;
}

const js = (wc, code) => wc.executeJavaScript(code, true);
const labelOf = (wc, selector) => js(wc, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').trim().slice(0, 80) : null })()`);

async function agentStep(action, a = {}) {
  if (action === "tabs") return { ok: true, active: activeId, tabs: tabs.map(({ id, url, title }) => ({ id, url, title })) };
  if (action === "open") return { ok: true, tab: open(a.url, { background: !!a.background }) };
  const t = a.tab ? find(Number(a.tab)) : active();
  if (!t) return { ok: false, error: "no tab" };
  load(t);
  const wc = t.view.webContents;
  switch (action) {
    case "read": {
      const text = await js(wc, "document.body ? document.body.innerText : ''");
      return { ok: true, url: wc.getURL(), title: wc.getTitle(), text: String(text).slice(0, 60_000) };
    }
    case "shot": {
      const img = await wc.capturePage();
      return { ok: true, png: img.resize({ width: Math.min(1280, img.getSize().width) }).toPNG().toString("base64") };
    }
    case "navigate":
      await wc.loadURL(toUrl(a.url));
      return { ok: true, url: wc.getURL() };
    case "click": {
      const label = await labelOf(wc, a.selector);
      if (label === null) return { ok: false, error: "element not found" };
      if (RISKY.test(label) && !(await confirmStep(`Klick auf „${label}" auf ${new URL(wc.getURL()).host}`))) return { ok: false, error: "Alex hat abgelehnt" };
      await js(wc, `document.querySelector(${JSON.stringify(a.selector)}).click()`);
      return { ok: true };
    }
    case "type": {
      const ok = await js(wc, `(() => { const el = document.querySelector(${JSON.stringify(a.selector)}); if (!el) return false; el.focus(); return true })()`);
      if (!ok) return { ok: false, error: "element not found" };
      await wc.insertText(String(a.text ?? ""));
      return { ok: true };
    }
    case "press": {
      const key = String(a.key ?? "");
      if (key === "Enter" && !(await confirmStep(`Enter auf ${new URL(wc.getURL()).host} (kann ein Formular absenden)`))) return { ok: false, error: "Alex hat abgelehnt" };
      wc.sendInputEvent({ type: "keyDown", keyCode: key });
      wc.sendInputEvent({ type: "keyUp", keyCode: key });
      return { ok: true };
    }
    case "scroll":
      await js(wc, `window.scrollBy(0, ${Number(a.dy ?? 600)})`);
      return { ok: true };
    case "wait":
      await new Promise((r) => setTimeout(r, Math.min(10_000, Number(a.ms ?? 1000))));
      return { ok: true };
    case "close":
      close(t.id);
      return { ok: true };
  }
  return { ok: false, error: `unknown action ${action}` };
}

/** IPC from the app page (main.cjs checks the sender is the app). */
function browserHandlers() {
  return {
    "browser:list": () => ({ active: activeId, tabs: tabs.map(({ id, url, title, favicon }) => ({ id, url, title, favicon })) }),
    "browser:open": (_e, url, opts) => open(url, opts ?? {}),
    "browser:activate": (_e, id) => activate(Number(id)),
    "browser:close": (_e, id) => close(Number(id)),
    "browser:navigate": (_e, id, url) => find(Number(id))?.view?.webContents.loadURL(toUrl(url)).catch(() => {}),
    "browser:back": (_e, id) => find(Number(id))?.view?.webContents.navigationHistory.goBack(),
    "browser:forward": (_e, id) => find(Number(id))?.view?.webContents.navigationHistory.goForward(),
    "browser:reload": (_e, id) => find(Number(id))?.view?.webContents.reload(),
    "browser:bounds": (_e, b) => {
      bounds = b && b.width > 0 && b.height > 0 ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : null;
      if (bounds && activeId) load(active());
      layout();
    },
    /** Annotate mode in that tab (annotate.cjs checks the arguments); its picks arrive as browser:annotate. */
    "browser:annotate": (_e, id, on) => annotate?.set(id, on) ?? false,
    "browser:agent": (_e, action, args) => agentStep(String(action), args ?? {}).catch((err) => ({ ok: false, error: String(err?.message ?? err) })),
  };
}

/** `focusPage`: gives the keyboard to the app page (after a pick, for the note). */
function initBrowser(mainWin, send, focusPage) {
  win = mainWin;
  toPage = send;
  annotate = createAnnotate({ find, toPage: (c, v) => toPage(c, v), focusPage });
  setupSession();
  restore();
}

module.exports = { initBrowser, browserHandlers, hideAll, watchAppPage, toUrl, UA, _test: { tabs: () => tabs, bounds: () => bounds } };
