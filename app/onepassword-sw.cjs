// Service-worker preload for the 1Password extension (onepassword.cjs): gives its background worker the native
// channel Electron lacks and stubs the extension APIs Electron does not have. Runs in the 1Password
// extension's worker only (registered with an includeGlob on its origin); it also checks the extension id itself.
const { contextBridge, ipcRenderer } = require("electron");

const EXT_ID = "aeblfdkhhhdcdjpifhhbdiojplfjncoa";

{
  let listener = null;
  ipcRenderer.on("1p:msg", (_e, id, msg) => listener?.("msg", id, msg));
  ipcRenderer.on("1p:closed", (_e, id, why) => listener?.("closed", id, why));
  ipcRenderer.on("1p:active", (_e, id) => listener?.("active", id));
  ipcRenderer.on("1p:nav", (_e, event, details) => listener?.("nav", event, details));
  const bridge = {
    open: (id, name) => ipcRenderer.send("1p:open", Number(id), String(name)),
    post: (id, msg) => ipcRenderer.send("1p:post", Number(id), msg),
    close: (id) => ipcRenderer.send("1p:close", Number(id)),
    onEvent: (fn) => void (listener = fn),
  };

  // Runs in the worker's own world, before background.js.
  const install = (bridge, extId) => {
    if (globalThis.chrome?.runtime?.id !== extId) return false;
    const event = () => {
      const fns = new Set();
      return {
        addListener: (f) => void fns.add(f),
        removeListener: (f) => void fns.delete(f),
        hasListener: (f) => fns.has(f),
        hasListeners: () => fns.size > 0,
        fire: (...a) => fns.forEach((f) => {
          try {
            f(...a);
          } catch (err) {
            console.error(err);
          }
        }),
      };
    };
    // An API Electron lacks: every property is another stub (or a given value), every on* an event, every call
    // resolves undefined.
    const stub = (values = {}) => {
      const cache = { ...values };
      return new Proxy(function () {}, {
        get(_t, k) {
          if (typeof k !== "string" || k === "then") return undefined;
          if (!(k in cache)) cache[k] = /^on[A-Z]/.test(k) ? event() : stub();
          return cache[k];
        },
        apply(_t, _this, args) {
          const cb = args.findLast?.((a) => typeof a === "function");
          if (cb) setTimeout(cb, 0);
          return Promise.resolve(undefined);
        },
      });
    };
    const c = globalThis.chrome;
    // Which tab Jeff shows (Electron does not know: its tabs are views, not browser tabs). Set by the main process.
    let activeTab = null;
    const withActive = (t) => (t ? { ...t, active: t.id === activeTab } : t);
    const win = (args) => {
      const w = { id: 0, focused: true, alwaysOnTop: false, incognito: false, type: "normal", state: "normal" };
      args.findLast?.((a) => typeof a === "function")?.(w);
      return Promise.resolve(w);
    };
    const mainFrame = (tabId) => c.tabs.get(tabId).then((t) => ({ frameId: 0, parentFrameId: -1, url: t?.url ?? "", documentLifecycle: "active", frameType: "outermost_frame" }));
    const missing = {
      contextMenus: {},
      notifications: {},
      privacy: {},
      webNavigation: {
        getAllFrames: (d, cb) => mainFrame(d.tabId).then((f) => [f], () => []).then((r) => (cb?.(r), r)),
        getFrame: (d, cb) => (d.frameId ? Promise.resolve(null) : mainFrame(d.tabId).catch(() => null)).then((r) => (cb?.(r), r)),
      },
      downloads: {},
      // Jeff has one window; Electron's tabs report windowId 0.
      windows: {
        WINDOW_ID_NONE: -1,
        WINDOW_ID_CURRENT: -2,
        get: (_id, ...a) => win(a),
        getCurrent: (...a) => win(a),
        getLastFocused: (...a) => win(a),
        getAll: (...a) => win(a).then((w) => [w]),
      },
      commands: {},
      permissions: {},
    };
    // Chromium has `browser` as a second namespace beside `chrome`; the extension uses both.
    const spaces = [c, globalThis.browser].filter((x, i, a) => x && a.indexOf(x) === i);
    for (const [name, values] of Object.entries(missing)) {
      const api = c[name] ?? globalThis.browser?.[name] ?? stub(values);
      for (const ns of spaces) if (!ns[name]) Object.defineProperty(ns, name, { value: api, configurable: true, writable: true, enumerable: true });
    }

    const ports = new Map();
    let seq = 0;
    // tabs.query/get with Jeff's active tab: active, currentWindow and lastFocusedWindow mean the tab Jeff shows.
    if (c.tabs?.query) {
      const query = c.tabs.query.bind(c.tabs);
      const get = c.tabs.get.bind(c.tabs);
      const q2 = (q = {}, cb) => {
        const { active, currentWindow, lastFocusedWindow, highlighted, windowId, ...rest } = q;
        return query(rest).then((tabs) => {
          let r = tabs.map(withActive);
          const want = active ?? highlighted;
          if (want !== undefined) r = r.filter((t) => t.active === want);
          cb?.(r);
          return r;
        });
      };
      const g2 = (id, cb) => get(id).then((t) => (cb?.(withActive(t)), withActive(t)));
      for (const ns of spaces) {
        Object.defineProperty(ns.tabs, "query", { value: q2, configurable: true, writable: true });
        Object.defineProperty(ns.tabs, "get", { value: g2, configurable: true, writable: true });
      }
    }
    bridge.onEvent((type, id, payload) => {
      if (type === "active") return void (activeTab = id);
      if (type === "nav") return void c.webNavigation?.[id]?.fire?.(payload);
      const p = ports.get(id);
      if (!p) return;
      if (type === "msg") return p.onMessage.fire(payload, p);
      ports.delete(id);
      p.onDisconnect.fire(p);
    });
    const connectNative = (name) => {
      const id = ++seq;
      const p = {
        name: String(name),
        onMessage: event(),
        onDisconnect: event(),
        postMessage: (msg) => bridge.post(id, msg),
        disconnect: () => (ports.delete(id), bridge.close(id)),
      };
      ports.set(id, p);
      bridge.open(id, name);
      return p;
    };
    const sendNativeMessage = (name, msg, cb) =>
      new Promise((resolve) => {
        const p = connectNative(name);
        p.onMessage.addListener((reply) => (p.disconnect(), cb?.(reply), resolve(reply)));
        p.onDisconnect.addListener(() => (cb?.(undefined), resolve(undefined)));
        p.postMessage(msg);
      });
    for (const ns of spaces) {
      Object.defineProperty(ns.runtime, "connectNative", { value: connectNative, configurable: true, writable: true });
      Object.defineProperty(ns.runtime, "sendNativeMessage", { value: sendNativeMessage, configurable: true, writable: true });
    }
    return c.runtime.connectNative === connectNative;
  };

  let status = [false, "not run"];
  try {
    status = [!!contextBridge.executeInMainWorld({ func: install, args: [bridge, EXT_ID] })];
  } catch (err) {
    status = [false, String(err?.message ?? err).slice(0, 200)];
  }
  // The main process may start listening after this ran: answer its ping too.
  ipcRenderer.send("1p:ready", ...status);
  ipcRenderer.on("1p:ping", () => ipcRenderer.send("1p:ready", ...status));
}
