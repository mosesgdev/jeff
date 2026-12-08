// The shell API for the Jeff page (window.jeffShell). Only the app's own origin gets it; the main
// process checks the sender again on every call.
const { contextBridge, ipcRenderer } = require("electron");

const origin = (process.argv.find((a) => a.startsWith("--jeff-origin=")) ?? "").split("=")[1];

// window.origin is the real origin: "null" for a sandboxed page (an agent's HTML) even on Jeff's address.
if (origin && location.origin === origin && window.origin === origin && !location.pathname.startsWith("/api/")) {
  const on = (channel) => (fn) => {
    const h = (_e, v) => fn(v);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.off(channel, h);
  };
  contextBridge.exposeInMainWorld("jeffShell", {
    kind: "electron",
    notify: (title, body) => ipcRenderer.invoke("shell:notify", String(title ?? ""), String(body ?? "")),
    setTheme: (mode) => ipcRenderer.invoke("shell:theme", String(mode)),
    onKey: on("shell:key"),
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
    files: {
      reveal: (url, name) => ipcRenderer.invoke("files:reveal", String(url ?? ""), String(name ?? "")),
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
      onState: on("browser:state"),
      onNotice: on("browser:notice"),
    },
  });
}
