// The floating call panel (callpanel.cjs): it hears the call's state and says which button was pressed, nothing else.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("call", {
  onState: (fn) => ipcRenderer.on("call:state", (_e, s) => fn(s)),
  press: (what) => ipcRenderer.send("call:press", String(what)),
});
