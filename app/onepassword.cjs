// 1Password in Jeff's browser: the real 1Password extension, loaded into the browser partition at run time.
//
// Electron loads Chrome extensions but has no native messaging, and the extension cannot live without it: it
// talks to the 1Password app through `chrome.runtime.connectNative("com.1password.1password")`. Jeff provides
// that channel itself:
//  - a service-worker preload (onepassword-sw.cjs) replaces connectNative/sendNativeMessage in the extension's
//    background worker and stubs the few extension APIs Electron lacks (contextMenus, notifications, …),
//  - this file starts the native host named in the host manifest (1Password-BrowserSupport) as Chrome would
//    (stdio, 4-byte length + JSON, origin as argument) and passes the messages through, nothing else.
// 1Password accepts the channel only from a browser it trusts: Jeff must be signed with a Developer ID
// (scripts/make-app.sh) and added once in 1Password → Settings → Browser → "Add browser" (ARCHITECTURE.md).
// The extension is never in the repo: it is copied from an installed browser profile into userData.
const { app, BrowserWindow, screen } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const EXT_ID = "aeblfdkhhhdcdjpifhhbdiojplfjncoa"; // 1Password – Password Manager (Chrome Web Store)
const HOST = "com.1password.1password";
const APP_SUPPORT = path.join(os.homedir(), "Library", "Application Support");
// Chromium browsers whose profiles may hold the extension / host manifest.
const BROWSERS = ["Google/Chrome", "Dia/User Data", "Arc/User Data", "BraveSoftware/Brave-Browser", "Microsoft Edge", "Chromium"];
const DEFAULT_HOST = "/Applications/1Password.app/Contents/Library/LoginItems/1Password Browser Helper.app/Contents/MacOS/1Password-BrowserSupport";
const MAX_MSG = 64 * 1024 * 1024;

const log = (...a) => {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "1password.log"), `${new Date().toISOString()} ${a.join(" ")}\n`);
  } catch {}
};

const vcmp = (a, b) => {
  const x = a.split(/[._]/).map(Number), y = b.split(/[._]/).map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const ls = (d) => {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
};

/** Newest installed copy of the extension: Jeff's own copy in userData, else any browser profile (then copied over). */
function findExtension() {
  const own = path.join(app.getPath("userData"), "extensions", "1password");
  const ownVersion = readJson(path.join(own, "manifest.json"))?.version ?? null;
  // Looking into other browsers' profiles at most once a day (macOS may ask about access to other apps' data).
  const stamp = path.join(app.getPath("userData"), "extensions", "1password-scan.json");
  if (ownVersion && Date.now() - (readJson(stamp)?.at ?? 0) < 24 * 3600 * 1000) return own;
  try {
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    fs.writeFileSync(stamp, JSON.stringify({ at: Date.now() }));
  } catch {}
  let best = null;
  for (const b of BROWSERS) {
    const root = path.join(APP_SUPPORT, b);
    for (const profile of ls(root)) {
      const dir = path.join(root, profile, "Extensions", EXT_ID);
      for (const v of ls(dir)) {
        const m = readJson(path.join(dir, v, "manifest.json"));
        if (m?.version && (!best || vcmp(m.version, best.version) > 0)) best = { dir: path.join(dir, v), version: m.version };
      }
    }
  }
  if (best && (!ownVersion || vcmp(best.version, ownVersion) > 0)) {
    try {
      fs.rmSync(own, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(own), { recursive: true });
      fs.cpSync(best.dir, own, { recursive: true, filter: (src) => path.basename(src) !== "_metadata" });
      log("extension copied", best.version, "from", best.dir.replace(os.homedir(), "~"));
      return own;
    } catch (err) {
      log("extension copy failed", err?.message ?? err);
    }
  }
  return ownVersion ? own : null;
}

/** The native host binary from a browser's host manifest (it must allow our extension), else 1Password's default. */
function findHost() {
  for (const b of BROWSERS) {
    const m = readJson(path.join(APP_SUPPORT, b.replace(/\/User Data$/, ""), "NativeMessagingHosts", `${HOST}.json`));
    if (m?.path && m.allowed_origins?.includes(`chrome-extension://${EXT_ID}/`) && fs.existsSync(m.path)) return m.path;
  }
  return fs.existsSync(DEFAULT_HOST) ? DEFAULT_HOST : null;
}

/** One native port: the host process and its framed stdio. */
function openPort(hostPath, onMessage, onClose) {
  const child = spawn(hostPath, [`chrome-extension://${EXT_ID}/`, "--parent-window=0"], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = Buffer.alloc(0);
  let closed = false;
  const close = (why) => {
    if (closed) return;
    closed = true;
    onClose(why);
  };
  child.stdout.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const n = buf.readUInt32LE(0);
      if (n > MAX_MSG) return child.kill(), close("message too large");
      if (buf.length < 4 + n) break;
      const body = buf.subarray(4, 4 + n).toString("utf8");
      buf = buf.subarray(4 + n);
      try {
        onMessage(JSON.parse(body));
      } catch {
        log("bad message from host");
      }
    }
  });
  child.stderr.on("data", () => {}); // the host logs to its own file; never into ours
  child.on("exit", (code, sig) => close(`host exited ${code ?? sig}`));
  child.on("error", (err) => close(`host error ${err.message}`));
  return {
    post(msg) {
      if (closed) return;
      const body = Buffer.from(JSON.stringify(msg), "utf8");
      const head = Buffer.alloc(4);
      head.writeUInt32LE(body.length, 0);
      child.stdin.write(Buffer.concat([head, body]));
    },
    close() {
      closed = true;
      try {
        child.kill();
      } catch {}
    },
  };
}

// The tab Jeff shows (webContents id), told to the extension's worker(s): Electron does not know which view is the
// active tab, and the extension needs it (inline menu, filling, popup).
let activeTab = null;
const workers = new Set();
function setActiveTab(id) {
  if (id === activeTab) return;
  activeTab = id;

  for (const w of workers) if (!w.isDestroyed()) w.send("1p:active", id);
}

/** A tab's main-frame navigations as webNavigation events for the extension (Electron has no webNavigation API; the
 *  extension starts its fill session for a tab on these). Subframes are not reported. */
function watchTab(wc) {
  const tell = (event, url) => {
    if (wc.isDestroyed()) return;
    const details = { tabId: wc.id, frameId: 0, parentFrameId: -1, url: url ?? wc.getURL(), timeStamp: Date.now(), documentLifecycle: "active", frameType: "outermost_frame" };
    for (const w of workers) if (!w.isDestroyed()) w.send("1p:nav", event, details);
  };
  wc.on("did-start-navigation", (d) => d.isMainFrame && !d.isSameDocument && tell("onBeforeNavigate", d.url));
  wc.on("did-navigate", (_e, url) => tell("onCommitted", url));
  wc.on("did-navigate-in-page", (_e, url, isMainFrame) => isMainFrame && tell("onHistoryStateUpdated", url));
  wc.on("dom-ready", () => tell("onDOMContentLoaded"));
  wc.on("did-finish-load", () => tell("onCompleted"));
}

/** Wires the bridge for a running service worker of the extension (once per worker version). */
function attachWorker(ses, versionId, hostPath, wired) {
  if (wired.has(versionId)) return;
  const worker = ses.serviceWorkers.getWorkerFromVersionID(versionId);
  if (!worker || !worker.scope.startsWith(`chrome-extension://${EXT_ID}/`)) return;
  wired.add(versionId);
  const ports = new Map();
  const send = (...a) => {
    try {
      if (!worker.isDestroyed()) worker.send(...a);
    } catch {}
  };
  worker.ipc.on("1p:ready", (_e, ok, why) => (log("bridge in worker", ok ? "installed" : `failed ${why ?? ""}`), send("1p:active", activeTab)));
  worker.ipc.on("1p:open", (_e, id, name) => {
    if (name !== HOST || !hostPath) return send("1p:closed", id, "Specified native messaging host not found.");
    log("port open", id);
    ports.set(id, openPort(hostPath, (msg) => send("1p:msg", id, msg), (why) => (ports.delete(id), log("port closed", id, why), send("1p:closed", id, ""))));
  });
  worker.ipc.on("1p:post", (_e, id, msg) => ports.get(id)?.post(msg));
  worker.ipc.on("1p:close", (_e, id) => (ports.get(id)?.close(), ports.delete(id)));
  workers.add(worker);
  log("worker wired", versionId);
  send("1p:ping");
  send("1p:active", activeTab);
}

// ---- the popup (the toolbar button) ----------------------------------------------------------
let loaded = null; // { ses, ext } once the extension runs
let popup = null;
const POPUP = { width: 400, height: 600 };

/** Whether the extension runs (the app page shows the 1Password button only then). */
const onePasswordReady = () => !!loaded;

/** Opens the extension's popup in a small window under the button (`anchor`: the button in screen coordinates),
 *  as Chrome shows it at its toolbar icon. It closes when it loses focus or on Esc. Links it opens become Jeff tabs. */
function openOnePassword(parent, anchor, openTab) {
  if (!loaded) return false;
  if (popup && !popup.isDestroyed() && popup.isVisible()) return popup.hide(), true;
  if (!popup || popup.isDestroyed()) {
    popup = new BrowserWindow({
      parent,
      ...POPUP,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: true,
      roundedCorners: true,
      backgroundColor: "#ffffff",
      webPreferences: { session: loaded.ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    popup.on("blur", () => popup && !popup.isDestroyed() && popup.hide());
    popup.webContents.on("before-input-event", (e, i) => i.type === "keyDown" && i.key === "Escape" && (e.preventDefault(), popup.hide()));
    popup.webContents.setWindowOpenHandler(({ url }) => (/^https?:/.test(url) && (openTab(url), popup.hide()), { action: "deny" }));
  }
  const area = screen.getDisplayMatching(anchor).workArea;
  const x = Math.max(area.x + 8, Math.min(anchor.x + anchor.width - POPUP.width, area.x + area.width - POPUP.width - 8));
  const below = anchor.y + anchor.height + 6;
  const y = below + POPUP.height <= area.y + area.height ? below : Math.max(area.y + 8, anchor.y - POPUP.height - 6);
  popup.setBounds({ x, y, ...POPUP });
  popup.webContents.loadURL(`chrome-extension://${EXT_ID}/popup/index.html`).catch(() => {});
  popup.show();
  popup.focus();
  return true;
}

/** Loads the extension into the browser session and provides its native channel. Never throws. */
async function setupOnePassword(ses) {
  try {
    const dir = findExtension();
    const hostPath = findHost();
    if (!dir) return log("no 1Password extension found in any browser profile"), null;
    if (!hostPath) log("no native host found");
    ses.registerPreloadScript({ type: "service-worker", id: "jeff-1password", includeGlobs: [`chrome-extension://${EXT_ID}/*`], filePath: path.join(__dirname, "onepassword-sw.cjs") });
    const wired = new Set();
    // Errors of the extension's worker go to 1password.log (first 300 chars; the extension redacts its own data).
    ses.serviceWorkers.on("console-message", (_e, d) => {
      const scope = ses.serviceWorkers.getWorkerFromVersionID(d.versionId)?.scope ?? "";
      if (scope.startsWith(`chrome-extension://${EXT_ID}/`) && d.level === "error") log("worker error", String(d.message).slice(0, 300));
    });
    ses.serviceWorkers.on("running-status-changed", ({ versionId, runningStatus }) => {
      if (runningStatus === "starting" || runningStatus === "running") attachWorker(ses, versionId, hostPath, wired);
    });
    const ext = await ses.extensions.loadExtension(dir, { allowFileAccess: false });
    for (const [versionId] of Object.entries(ses.serviceWorkers.getAllRunning())) attachWorker(ses, Number(versionId), hostPath, wired);
    log("extension loaded", ext.version, "host", hostPath ? "found" : "missing");
    loaded = { ses, ext };
    return ext;
  } catch (err) {
    log("setup failed", err?.message ?? err);
    return null;
  }
}

module.exports = { setupOnePassword, setActiveTab, watchTab, onePasswordReady, openOnePassword, EXT_ID, _test: { vcmp } };
