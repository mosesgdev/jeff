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
//  - the page's own overlays (menus, popovers, dialogs, toasts, tooltips) cannot lie over a native view: while one
//    overlaps the tab, the page shows a snapshot of it (browser:snapshot) in its place and sends bounds null
//    (web/src/ui/nativeView.ts); the tab keeps its scroll position and inputs, it is only moved aside.
//  - device sizes (the session's browser pane): a tab can render as Laptop, Tablet or Mobil, emulated through the
//    tab's own DevTools protocol client (Emulation.*), scaled down to the box the pane gives it. The page lays out
//    at device size; Chromium maps input back. Screenshots of such a tab come from Page.captureScreenshot
//    (capturePage cuts wrong under emulation). The normal Browser page never sees it: the pane resets it.
// Agent steps arrive from the server (browser.cmd) and run here; risky steps ask Alex first.
const { WebContentsView, session, shell, dialog, app, Menu, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { createAnnotate } = require("./annotate.cjs");
const { setupOnePassword, setActiveTab, watchTab, onePasswordReady, openOnePassword } = require("./onepassword.cjs");
const { attachContextMenu } = require("./contextmenu.cjs");

const PARTITION = "persist:jeff-browser";
const UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const EXTERNAL = /^(mailto|tel|zoommtg|msteams|slack|tg|whatsapp|facetime):/i;
// Google refuses OAuth in embedded browsers ("This browser may not be secure"): that step goes to
// the system browser instead of failing inside the tab.
const GOOGLE_SIGNIN = /^https:\/\/accounts\.google\.com\/(o\/oauth2|signin\/oauth|v3\/signin|ServiceLogin|AccountChooser)/;

// Device sizes; the same as web/src/lib/viewport.ts (the app page names one, the sizes live here).
const DEVICES = {
  laptop: { label: "Laptop", width: 1440, height: 900, mobile: false, touch: false },
  tablet: { label: "Tablet", width: 820, height: 1180, mobile: true, touch: true },
  mobile: { label: "Mobil", width: 390, height: 844, mobile: true, touch: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
};
const DEVICE_MENU = [["desktop", "Desktop"], ["laptop", "Laptop 1440×900"], ["tablet", "Tablet 820×1180"], ["mobile", "Mobil 390×844"]];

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

/** Tells 1Password's extension which tab is on screen (onepassword.cjs); none while no browser surface shows one. */
function tellActive() {
  const shown = bounds && active()?.view;
  setActiveTab(shown && !shown.webContents.isDestroyed() ? shown.webContents.id : null);
}

function changed() {
  tellActive();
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
  // The 1Password extension with Jeff's own native channel (onepassword.cjs). Only in the built app: 1Password trusts
  // only the signed bundle in ~/Applications; `electron .`, the tests and a check run (JEFF_SHOT) skip it.
  if (!process.defaultApp && !process.env.JEFF_SHOT) void setupOnePassword(ses);
}

function makeView(t) {
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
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
  watchTab(wc);
  wc.on("page-favicon-updated", (_e, icons) => {
    t.favicon = icons.find((u) => /^https?:/.test(u)) ?? t.favicon;
    changed();
  });
  // Real popups (OAuth windows) stay popups with an opener; target=_blank becomes a tab.
  wc.setWindowOpenHandler(({ url, features, disposition }) => {
    if (EXTERNAL.test(url)) return shell.openExternal(url), { action: "deny" };
    if (GOOGLE_SIGNIN.test(url)) return googleHandover(url), { action: "deny" };
    if (disposition === "new-window" || /width|height|popup/i.test(features ?? ""))
      return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, spellcheck: true } } };
    open(url, { after: t.id, background: disposition === "background-tab" });
    return { action: "deny" };
  });
  // The native right-click menu (contextmenu.cjs), in the tab and in the popups it may open (OAuth windows).
  // "Link in neuem Tab öffnen" and the Google search open a Jeff tab beside this one.
  const openTab = (url) => open(url, { after: t.id });
  attachContextMenu(wc, { kind: "tab", window: () => win, openTab });
  wc.on("did-create-window", (w) => attachContextMenu(w.webContents, { kind: "tab", window: () => w, openTab }));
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
  // ⌃1–⌃4: device size (the pane showing this tab decides).
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !input.control || input.meta || input.alt || input.shift) return;
    const n = (String(input.code ?? "").match(/^Digit([1-4])$/) ?? String(input.key).match(/^([1-4])$/))?.[1];
    if (n) e.preventDefault(), toPage("shell:key", "device:" + DEVICE_MENU[Number(n) - 1][0]);
  });
  // Right-click at a phone or tablet size: the mouse acts as touch there (touchMouse), and Chromium's touch emulation
  // turns a right press into a context menu at the page's corner (the menu then misses the link or field under the
  // pointer). The press goes in again as a real mouse press, with touch off for that moment.
  let rightAgain = false;
  wc.on("before-mouse-event", (e, m) => {
    if (rightAgain || m.button !== "right" || m.type !== "mouseDown" || !touchOn(t)) return;
    e.preventDefault();
    rightAgain = true;
    cdp(wc, "Emulation.setEmitTouchEventsForMouse", { enabled: false })
      .then(() => {
        if (wc.isDestroyed()) return;
        wc.sendInputEvent({ ...m, type: "mouseDown" });
        wc.sendInputEvent({ ...m, type: "mouseUp" });
      })
      .catch(() => {})
      .finally(() => ((rightAgain = false), void touchMouse(t)));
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
  tellActive();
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

// ---- device sizes ------------------------------------------------------------------------
/** The app page's call: (tab id, { name, scale } | null). Only known names, a sane scale. */
function checkDevice(id, d) {
  const tab = Number(id);
  if (!Number.isSafeInteger(tab) || tab <= 0) return null;
  if (d === null || d === undefined || d === "desktop") return { tab, device: null };
  if (typeof d !== "object" || !Object.hasOwn(DEVICES, d.name)) return null;
  const scale = typeof d.scale === "number" && Number.isFinite(d.scale) ? Math.max(0.05, Math.min(1, d.scale)) : null;
  return scale === null ? null : { tab, device: { name: d.name, scale } };
}

const cdp = (wc, method, params) => wc.debugger.sendCommand(method, params);
/** Mouse becomes touch on a phone or tablet, except while annotate mode is on (it needs hover). */
const touchOn = (t) => !!(t.device && DEVICES[t.device.name]?.touch) && !annotate?.on(t.id) && !!t.view?.webContents.debugger.isAttached();
const touchMouse = (t) => {
  const wc = t.view?.webContents;
  if (!wc || wc.isDestroyed() || !wc.debugger.isAttached()) return Promise.resolve();
  return cdp(wc, "Emulation.setEmitTouchEventsForMouse", { enabled: touchOn(t), configuration: "mobile" }).catch(() => {});
};

/** Puts the tab into that device size (or back to normal). Serialised per tab: the pane may resend quickly. */
function emulate(t, device) {
  t.device = device;
  t.emu = (t.emu ?? Promise.resolve()).then(async () => {
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed() || t.device !== device) return;
    if (!device) {
      if (!wc.debugger.isAttached()) return;
      for (const [m, p] of [["Emulation.clearDeviceMetricsOverride", {}], ["Emulation.setTouchEmulationEnabled", { enabled: false }], ["Emulation.setEmitTouchEventsForMouse", { enabled: false }], ["Emulation.setUserAgentOverride", { userAgent: UA }]])
        await cdp(wc, m, p).catch(() => {});
      try {
        wc.debugger.detach();
      } catch {}
      t.emuName = null;
      return;
    }
    const d = DEVICES[device.name];
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach("1.3");
      t.emuName = null;
    }
    // dontSetVisibleSize: only layout() sizes the native view. Without it Chromium sets the view to the unscaled device
    // on every navigation and reload, and getBounds() does not show it (app/test/device-size.e2e.cjs).
    await cdp(wc, "Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: 0, mobile: d.mobile, scale: device.scale, screenWidth: d.width, screenHeight: d.height, dontSetVisibleSize: true });
    if (t.emuName === device.name) return;
    t.emuName = device.name;
    await cdp(wc, "Emulation.setTouchEmulationEnabled", d.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await cdp(wc, "Emulation.setUserAgentOverride", d.ua ? { userAgent: d.ua, platform: "iPhone" } : { userAgent: UA });
    await touchMouse(t);
  }).catch((err) => console.error("[jeff] device:", err?.message ?? err));
  return t.emu;
}

/** A screenshot of the tab (or of a rect in CSS px of its viewport). Under emulation through the protocol, at device
 *  size; else capturePage. */
async function capture(wc, rect) {
  const t = tabs.find((x) => x.view?.webContents === wc);
  if (t?.device) await t.emu;
  if (!t?.device || !wc.debugger.isAttached()) return rect ? wc.capturePage(rect) : wc.capturePage();
  let clip;
  if (rect) {
    // The protocol's clip is in document coordinates: add the scroll offset.
    const m = await cdp(wc, "Page.getLayoutMetrics");
    const v = m.cssVisualViewport ?? {};
    clip = { x: rect.x + (v.pageX ?? 0), y: rect.y + (v.pageY ?? 0), width: rect.width, height: rect.height, scale: 1 };
  }
  const r = await cdp(wc, "Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
  return nativeImage.createFromBuffer(Buffer.from(r.data, "base64"));
}

/** The device menu, native (a page menu would sit under the tab's view). Resolves with the choice or null. */
function deviceMenu(current, at) {
  return new Promise((resolve) => {
    let picked = null;
    const menu = Menu.buildFromTemplate(
      DEVICE_MENU.map(([id, label], i) => ({ label, type: "radio", checked: id === current, accelerator: `Ctrl+${i + 1}`, registerAccelerator: false, click: () => (picked = id) })),
    );
    const x = Number(at?.x), y = Number(at?.y);
    menu.popup({ window: win, ...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}), callback: () => setImmediate(() => resolve(picked)) });
  });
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
    case "device": {
      const d = t.device ? DEVICES[t.device.name] : null;
      return { ok: true, device: d ? { name: t.device.name, label: d.label, width: d.width, height: d.height } : null };
    }
    case "read": {
      const text = await js(wc, "document.body ? document.body.innerText : ''");
      return { ok: true, url: wc.getURL(), title: wc.getTitle(), text: String(text).slice(0, 60_000) };
    }
    case "shot": {
      // In the pane's device size when one is set (the page then lays out as that device).
      const img = await capture(wc);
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
    /** Device size of that tab (checkDevice); the pane sends it again when its scale changes. */
    "browser:device": (_e, id, d) => {
      const a = checkDevice(id, d);
      const t = a && find(a.tab);
      if (!t?.view) return false;
      const same = a.device && t.device && a.device.name === t.device.name && Math.abs(a.device.scale - t.device.scale) < 1e-4;
      if (!same && (a.device || t.device)) void emulate(t, a.device);
      return true;
    },
    "browser:deviceMenu": (_e, current, at) => deviceMenu(String(current ?? ""), at),
    /** 1Password: whether its extension runs; its popup under the button (a rect of the app page, CSS px). */
    "browser:1passwordReady": () => onePasswordReady(),
    "browser:1password": (_e, at) => {
      const r = [at?.x, at?.y, at?.width, at?.height].map(Number);
      if (!win || r.some((n) => !Number.isFinite(n))) return false;
      const c = win.getContentBounds();
      return openOnePassword(win, { x: Math.round(c.x + r[0]), y: Math.round(c.y + r[1]), width: Math.round(r[2]), height: Math.round(r[3]) }, (url) => open(url));
    },
    /** A picture of the tab as it shows now (JPEG data URL, null when it has no page). The app page puts it where
     *  the tab is while one of its menus, popovers or dialogs lies over it, and hides the view meanwhile (a native
     *  view always lies over the page's HTML). Under a device size it is the device-size picture (capture). */
    "browser:snapshot": async (_e, id) => {
      const wc = find(Number(id))?.view?.webContents;
      if (!wc || wc.isDestroyed()) return null;
      const img = await capture(wc).catch(() => null);
      return img && !img.isEmpty() ? "data:image/jpeg;base64," + img.toJPEG(90).toString("base64") : null;
    },
    "browser:agent": (_e, action, args) => agentStep(String(action), args ?? {}).catch((err) => ({ ok: false, error: String(err?.message ?? err) })),
  };
}

/** `focusPage`: gives the keyboard to the app page (after a pick, for the note). */
function initBrowser(mainWin, send, focusPage) {
  win = mainWin;
  toPage = send;
  annotate = createAnnotate({
    find,
    // The mode switching on or off changes whether the mouse acts as touch in a phone or tablet view.
    toPage: (c, v) => (c === "browser:annotate" && !v.pick && find(v.tab) && void touchMouse(find(v.tab)), toPage(c, v)),
    focusPage,
    capture,
    deviceOf: (id) => {
      const d = find(id)?.device;
      return d ? { name: d.name, label: DEVICES[d.name].label } : null;
    },
  });
  setupSession();
  restore();
}

module.exports = { initBrowser, browserHandlers, hideAll, watchAppPage, toUrl, UA, checkDevice, DEVICES, _test: { tabs: () => tabs, bounds: () => bounds } };
