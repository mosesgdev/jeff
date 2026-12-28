// The shell API for the Jeff page (window.jeffShell). Only the app's own origin gets it; the main
// process checks the sender again on every call.
const { contextBridge, ipcRenderer } = require("electron");

const origin = (process.argv.find((a) => a.startsWith("--jeff-origin=")) ?? "").split("=")[1];

const on = (channel) => (fn) => {
  const h = (_e, v) => fn(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.off(channel, h);
};

// Only plain values cross into the main process: subtitle, where a click leads, the notice's id, sound, and the
// actions it offers (a reply to the session, or Freigeben / Ablehnen).
const text = (v) => (v == null ? undefined : String(v));
function notifyOpts(o) {
  if (!o || typeof o !== "object") return {};
  const act = o.act && typeof o.act === "object" ? { session: text(o.act.session), reply: o.act.reply === "answer" || o.act.reply === "send" ? o.act.reply : undefined, approve: !!o.act.approve } : undefined;
  return { subtitle: String(o.subtitle ?? ""), id: text(o.id), sound: o.sound !== false, target: { session: o.target?.session ? String(o.target.session) : undefined, item: o.target?.item ? String(o.target.item) : undefined }, act };
}

if (origin && location.origin === origin) {
  contextBridge.exposeInMainWorld("jeffShell", {
    kind: "electron",
    // opts: { subtitle, target: { session, item } }; a click on it arrives at onNotifyOpen(target).
    notify: (title, body, opts) => ipcRenderer.invoke("shell:notify", String(title ?? ""), String(body ?? ""), notifyOpts(opts)),
    // A click that came while the page was closed or loading is handed over once the page listens.
    onNotifyOpen: (fn) => {
      const off = on("shell:notify-open")((t) => (ipcRenderer.invoke("shell:notify-pending"), fn(t)));
      void ipcRenderer.invoke("shell:notify-pending").then((t) => t && fn(t));
      return off;
    },
    /** The notices still open on the server: the others are closed. */
    syncNotify: (open) => ipcRenderer.invoke("shell:notify-sync", Array.isArray(open) ? open.map(String) : []),
    setBadge: (n) => ipcRenderer.invoke("shell:badge", Number(n) || 0),
    setTheme: (mode) => ipcRenderer.invoke("shell:theme", String(mode)),
    setNav: (mode) => ipcRenderer.invoke("shell:nav", mode === "top" ? "top" : "left"),
    setFocusMode: (on) => ipcRenderer.invoke("shell:focus", !!on),
    /** A picture of that part of the app page (CSS px), for a place marked in an HTML preview (MarkLayer.tsx). */
    capture: (r) => ipcRenderer.invoke("shell:capture", { x: Number(r?.x), y: Number(r?.y), width: Number(r?.width), height: Number(r?.height) }),
    /** Sharing the screen in GPT Live (app/screenshare.cjs): macOS refuses it, and the settings page that allows it. */
    screenBlocked: () => ipcRenderer.invoke("shell:screen-blocked"),
    screenSettings: () => ipcRenderer.invoke("shell:screen-settings"),
    /** The phone with Jeff (app/callpanel.cjs): how the page's call stands (null = none); orders come as "jeff-call" events. */
    call: (s) => ipcRenderer.invoke("shell:call", s && typeof s === "object" ? { on: !!s.on, error: !!s.error, label: String(s.label ?? ""), viz: String(s.viz ?? ""), muted: !!s.muted, share: String(s.share ?? "none") } : null),
    onKey: on("shell:key"),
    onOpen: on("shell:open"),
    /** The native Mac launcher (app/launcher.cjs). */
    launcher: {
      status: () => ipcRenderer.invoke("launcher:status"),
      open: () => ipcRenderer.invoke("launcher:open"),
    },
    clipboard: {
      list: () => ipcRenderer.invoke("clipboard:list"),
      get: (id) => ipcRenderer.invoke("clipboard:get", String(id)),
      remove: (id) => ipcRenderer.invoke("clipboard:remove", String(id)),
      clear: () => ipcRenderer.invoke("clipboard:clear"),
      pasteFiles: () => ipcRenderer.invoke("clipboard:pasteFiles"),
      onPasteFiles: on("shell:paste-files"),
    },
    hex: {
      available: () => ipcRenderer.invoke("hex:available"),
      start: () => ipcRenderer.invoke("hex:start"),
      stop: () => ipcRenderer.invoke("hex:stop"),
      cancel: () => ipcRenderer.invoke("hex:cancel"),
    },
    browser: {
      list: () => ipcRenderer.invoke("browser:list"),
      open: (url, opts) => ipcRenderer.invoke("browser:open", String(url ?? ""), opts ?? {}),
      activate: (id) => ipcRenderer.invoke("browser:activate", Number(id)),
      close: (id) => ipcRenderer.invoke("browser:close", Number(id)),
      navigate: (id, url) => ipcRenderer.invoke("browser:navigate", Number(id), String(url)),
      back: (id) => ipcRenderer.invoke("browser:back", Number(id)),
      forward: (id) => ipcRenderer.invoke("browser:forward", Number(id)),
      reload: (id) => ipcRenderer.invoke("browser:reload", Number(id)),
      setBounds: (b) => ipcRenderer.invoke("browser:bounds", b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null),
      agent: (action, args) => ipcRenderer.invoke("browser:agent", String(action), args ?? {}),
      /** Annotate mode in a tab: picks arrive at onAnnotate({ tab, on, pick? }). */
      annotate: (id, on) => ipcRenderer.invoke("browser:annotate", Number(id), !!on),
      onAnnotate: on("browser:annotate"),
      /** Device size of a tab ({ name, scale } or null = normal); the menu is native (resolves with the choice). */
      device: (id, d) => ipcRenderer.invoke("browser:device", Number(id), d && typeof d === "object" ? { name: String(d.name), scale: Number(d.scale) } : null),
      /** A picture of the tab as it shows now (data URL or null): stands in for it while a page overlay covers it. */
      snapshot: (id) => ipcRenderer.invoke("browser:snapshot", Number(id)),
      deviceMenu: (current, at) => ipcRenderer.invoke("browser:deviceMenu", String(current ?? ""), at ? { x: Number(at.x), y: Number(at.y) } : null),
      /** 1Password's extension runs in the browser (app/onepassword.cjs); its popup opens under a rect of the app page. */
      onePasswordReady: () => ipcRenderer.invoke("browser:1passwordReady"),
      onePassword: (at) => ipcRenderer.invoke("browser:1password", { x: Number(at?.x), y: Number(at?.y), width: Number(at?.width), height: Number(at?.height) }),
      onState: on("browser:state"),
      onNotice: on("browser:notice"),
    },
  });
}
