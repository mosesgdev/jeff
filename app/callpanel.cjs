// The phone with Jeff outside Jeff's window (Alex, 28 Dec): while a call runs and Jeff is not in front, a small floating
// panel shows its state with Stumm, Bildschirm teilen and Auflegen. A remote control only: the one call lives in the
// Jeff page (web/src/lib/gptlive.ts), which reports its state here (`shell:call`) and gets each button as an order.
// The panel never takes the keyboard (a non-activating NSPanel), can be dragged and keeps its place.
const path = require("node:path");

const W = 316;
const H = 60;
/** Room around the island for its shadow, inside the transparent window. */
const PAD = 12;
const ORDERS = ["start", "hangup", "toggle", "mute", "share"];

/** What the page reports, checked: null = no call. */
function cleanState(s) {
  if (!s || typeof s !== "object") return null;
  return { on: !!s.on, error: !!s.error, label: String(s.label ?? "").slice(0, 160), viz: String(s.viz ?? "").slice(0, 20), muted: !!s.muted, share: s.share === "on" || s.share === "none" ? s.share : "off" };
}
/** The panel shows: there is something to say and Jeff's window is not the one Alex works in. */
const wanted = (state, inFront) => !!state && !inFront;
/** The remembered place if a screen still holds it whole, else top right of the main screen, under the menu bar. */
function placeOf(saved, areas) {
  const w = W + 2 * PAD;
  const h = H + 2 * PAD;
  const fits = (a) => saved.x >= a.x - PAD && saved.y >= a.y - PAD && saved.x + w <= a.x + a.width + PAD && saved.y + h <= a.y + a.height + PAD;
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) && areas.some(fits)) return { x: saved.x, y: saved.y, width: w, height: h };
  const a = areas[0];
  return { x: a.x + a.width - w, y: a.y, width: w, height: h };
}

const icon = (...d) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d.map((x) => `<path d="${x}"/>`).join("")}</svg>`;
// The same Hugeicons as the app's bar (web/src/ui/ui.tsx ICON: mic, micOff, share, phone, x).
const ICONS = {
  mic: icon("M7 6.5C7 4.01472 9.01472 2 11.5 2C13.9853 2 16 4.01472 16 6.5V11.5C16 13.9853 13.9853 16 11.5 16C9.01472 16 7 13.9853 7 11.5V6.5Z", "M11.5 19H11.0828C7.57267 19 4.57706 16.4623 4 13M11.5 19H11.9172C15.4273 19 18.4229 16.4623 19 13M11.5 19V22"),
  micOff: icon("M8.1572 4.1572C8.94761 2.86349 10.373 2 12 2C14.4853 2 16.5 4.01472 16.5 6.5V11.5C16.5 11.8111 16.4684 12.1149 16.4083 12.4083M7.5 7.5V11.5C7.5 13.9853 9.51472 16 12 16C13.1154 16 14.136 15.5942 14.9222 14.9222", "M2 2L22 22", "M12 19H11.5828C8.07267 19 5.07706 16.4623 4.5 13M12 19H12.4172C14.2325 19 15.9102 18.3213 17.1869 17.1869M12 19V22M19.5 13C19.3878 13.6733 19.1841 14.3116 18.903 14.903"),
  share: icon("M14 21H16M14 21C13.1716 21 12.5 20.3284 12.5 19.5V17L12 17M14 21H10M10 21H8M10 21C10.8284 21 11.5 20.3284 11.5 19.5V17L12 17M12 17V21", "M16 3H8C5.17157 3 3.75736 3 2.87868 3.87868C2 4.75736 2 6.17157 2 9V11C2 13.8284 2 15.2426 2.87868 16.1213C3.75736 17 5.17157 17 8 17H16C18.8284 17 20.2426 17 21.1213 16.1213C22 15.2426 22 13.8284 22 11V9C22 6.17157 22 4.75736 21.1213 3.87868C20.2426 3 18.8284 3 16 3Z", "M13.5 12C13.5 12 16 10.1588 16 9.49998C16 8.84118 13.5 7 13.5 7M15.5 9.49998H12.5C11.0955 9.49998 10.3933 9.49998 9.88885 9.83705C9.67048 9.98296 9.48298 10.1705 9.33707 10.3888C9 10.8933 9 11.5955 9 13"),
  phone: icon("M8.04253 9.89057L8.32962 9.54607C9.13196 8.58326 9.53312 8.10186 9.67708 7.56536C9.79932 7.10976 9.79165 6.62904 9.65494 6.17757C9.49394 5.64593 9.07762 5.17757 8.24498 4.24085C7.64122 3.56162 7.33933 3.222 6.97835 3.09096C6.67272 2.98002 6.33952 2.97023 6.0279 3.06303C5.65985 3.17264 5.33854 3.49395 4.69593 4.13656L3.87514 4.95736C3.42449 5.408 3.19917 5.63332 3.08405 5.94695C2.96892 6.26057 2.99192 6.54106 3.03791 7.10204C3.64253 14.477 9.52318 20.3577 16.8981 20.9623C17.4591 21.0083 17.7396 21.0313 18.0532 20.9161C18.3669 20.801 18.5922 20.5757 19.0428 20.125L19.8636 19.3043C20.5062 18.6616 20.8275 18.3403 20.9371 17.9723C21.03 17.6607 21.0202 17.3275 20.9092 17.0218C20.7782 16.6608 20.4386 16.359 19.7593 15.7552C18.8226 14.9226 18.3542 14.5062 17.8226 14.3452C17.3711 14.2085 16.8904 14.2009 16.4348 14.3231C15.8983 14.4671 15.4169 14.8682 14.4541 15.6706L14.1096 15.9577C11.2048 14.9894 9.00786 12.7866 8.04253 9.89057Z"),
  x: icon("M18.9991 19L5 5.00098", "M19 5L5.00092 18.999"),
};

const PAGE = `<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Anruf mit Jeff</title>
<style>
  :root { --bg: #fff; --ink: #1c1c1c; --ink2: #5f5f5f; --ink4: #a3a3a3; --hover: rgba(0,0,0,.05); --red: #dc2626; --err: #dc2626; --rim: rgba(0,0,0,.08); color-scheme: light dark }
  @media (prefers-color-scheme: dark) { :root { --bg: #242424; --ink: #f2f2f2; --ink2: #b0b0b0; --ink4: #757575; --hover: rgba(255,255,255,.08); --red: #d93a31; --err: #f25f58; --rim: rgba(255,255,255,.13) } }
  * { box-sizing: border-box; margin: 0 }
  body { padding: ${PAD}px; overflow: hidden; background: transparent; font: 500 13px/1.3 -apple-system, system-ui; color: var(--ink); -webkit-font-smoothing: antialiased; user-select: none; cursor: default }
  main { display: flex; align-items: center; gap: 4px; height: ${H}px; padding: 10px; border-radius: 20px; background: var(--bg); box-shadow: 0 0 0 .5px var(--rim), 0 1px 2px rgba(0,0,0,.08), 0 4px 10px rgba(0,0,0,.16); -webkit-app-region: drag }
  .viz { display: flex; gap: 3px; padding: 0 4px 0 6px; flex: none }
  .viz i { width: 3px; height: 3px; border-radius: 3px; background: var(--ink4); transition: height .15s, background-color .15s }
  .viz.listening i { background: var(--ink2) }
  .viz.speaking i { background: var(--ink); animation: talk .9s ease-in-out infinite alternate; animation-delay: calc(var(--i) * -.23s) }
  .viz:is(.connecting, .asking) i { animation: sweep 1.2s infinite; animation-delay: calc(var(--i) * .11s) }
  .viz.error i { background: var(--err) }
  @keyframes talk { from { height: 3px } to { height: 14px } }
  @keyframes sweep { 0%, 60%, 100% { background: var(--ink4) } 25% { background: var(--ink) } }
  @media (prefers-reduced-motion: reduce) { .viz i { animation: none !important } }
  #label { flex: 1; min-width: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; padding: 0 4px; white-space: pre-line }
  .error #label { color: var(--err); font-size: 12px }
  button { flex: none; display: grid; place-items: center; width: 40px; height: 40px; border: 0; border-radius: 10px; background: transparent; color: var(--ink2); -webkit-app-region: no-drag; transition: background-color .12s, color .12s, scale .12s }
  button:hover { background: var(--hover) }
  button:active { scale: .96 }
  button.on { background: var(--ink); color: var(--bg) }
  #end { background: var(--red); color: #fff }
  #end svg { rotate: 135deg }
  [hidden] { display: none !important }
</style>
<main id="box" role="group" aria-label="Anruf mit Jeff">
  <span class="viz" id="viz" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i style="--i:${i}"></i>`).join("")}</span>
  <span id="label" role="status"></span>
  <button id="share" data-do="share">${ICONS.share}</button>
  <button id="mute" data-do="mute"></button>
  <button id="end" data-do="hangup" title="Auflegen" aria-label="Auflegen">${ICONS.phone}</button>
  <button id="close" data-do="hangup" title="Schließen" aria-label="Schließen">${ICONS.x}</button>
</main>
<script>
  const el = (id) => document.getElementById(id);
  const MIC = ${JSON.stringify(ICONS.mic)}, OFF = ${JSON.stringify(ICONS.micOff)};
  const say = (b, t, on) => { b.title = t; b.setAttribute("aria-label", t); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on) };
  document.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) call.press(b.dataset.do) });
  call.onState((s) => {
    const sharing = s.share === "on";
    el("box").classList.toggle("error", s.error);
    el("viz").className = "viz " + s.viz;
    el("label").textContent = sharing && !s.error ? s.label + "\\nTeilt Bildschirm" : s.label;
    el("share").hidden = !s.on || s.share === "none";
    el("mute").hidden = el("end").hidden = !s.on;
    el("close").hidden = s.on;
    say(el("share"), sharing ? "Bildschirm nicht mehr teilen" : "Bildschirm teilen", sharing);
    if (el("mute").classList.contains("on") !== s.muted || !el("mute").innerHTML) el("mute").innerHTML = s.muted ? OFF : MIC;
    say(el("mute"), s.muted ? "Mikrofon an" : "Stumm", s.muted);
  });
</script>`;

/**
 * `win()` / `page()`: Jeff's window and its page (null while closed). `openWindow()`: makes the window without bringing it
 * forward (a call started from outside while it is closed). `store`: { get, set } of the panel's place. `onChange(on)`: a
 * call began or ended (the launcher is told). `panelOptions`: only for the test (invisible).
 */
function callShell({ BrowserWindow, ipcMain, screen, win, page, openWindow, store, onChange = () => {}, panelOptions = {}, visible = (p) => p.showInactive() }) {
  let state = null;
  let ready = false;
  let waiting = null;
  let panel = null;
  /** The panel's own page is there (isLoading() still says yes while did-finish-load runs). */
  let loaded = false;

  const inFront = () => {
    const w = win();
    return !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused();
  };
  const make = () => {
    const bounds = placeOf(store.get(), screen.getAllDisplays().sort((a, b) => (b.id === screen.getPrimaryDisplay().id) - (a.id === screen.getPrimaryDisplay().id)).map((d) => d.workArea));
    panel = new BrowserWindow({
      ...bounds, type: "panel", show: false, frame: false, transparent: true, hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, acceptFirstMouse: true, alwaysOnTop: true, skipTaskbar: true, title: "Anruf mit Jeff",
      webPreferences: { preload: path.join(__dirname, "callpanel-preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, partition: "jeff-call-panel", backgroundThrottling: false },
      ...panelOptions,
    });
    panel.setAlwaysOnTop(true, "floating");
    // On every space and over a full-screen app. Without skipTransformProcessType Jeff would lose its Dock icon.
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    panel.on("moved", () => panel && store.set({ x: panel.getBounds().x, y: panel.getBounds().y }));
    panel.on("closed", () => ((panel = null), (loaded = false)));
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (e) => e.preventDefault());
    panel.webContents.on("did-finish-load", () => ((loaded = true), update()));
    void panel.loadURL("data:text/html;charset=utf-8;base64," + Buffer.from(PAGE).toString("base64"));
  };
  function update() {
    if (!wanted(state, inFront())) return void (panel?.isVisible() && panel.hide());
    if (!panel) return make();
    if (!loaded) return;
    panel.webContents.send("call:state", state);
    if (!panel.isVisible()) visible(panel);
  }
  // Clicking from one of Jeff's views to another loses the focus for a moment: no flicker.
  let soon;
  const focusChanged = () => (clearTimeout(soon), (soon = setTimeout(update, 120)));

  /** An order for the page: fixed words only, with a user gesture (the screen picker asks for one). */
  const order = (what) => {
    const p = page();
    if (!p || p.webContents.isDestroyed()) return;
    void p.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("jeff-call", { detail: ${JSON.stringify(what)} }))`, true).catch(() => {});
  };
  function run(what) {
    if (!ORDERS.includes(what)) return false;
    if (ready && page()) return order(what), true;
    // The page is closed or still loading: a start waits for it, anything else has nothing to act on.
    if (what === "start" || what === "toggle") {
      waiting = { what: "start", at: Date.now() };
      if (!page()) openWindow();
      return true;
    }
    return false;
  }
  function set(next) {
    const was = !!state?.on;
    state = next;
    const on = !!next?.on;
    if (on !== was) {
      // The call goes on while Jeff's window is covered or hidden: its timers must not be slowed down.
      const p = page();
      if (p && !p.webContents.isDestroyed()) p.webContents.setBackgroundThrottling(!on);
      onChange(on);
    }
    update();
  }

  ipcMain.on("call:press", (e, what) => panel && e.sender === panel.webContents && run(String(what)));
  return {
    /** The page's report (main.cjs `handle("shell:call")`): the first one says that it listens. */
    report(s) {
      ready = true;
      set(cleanState(s));
      const w = waiting;
      waiting = null;
      if (w && !state?.on && Date.now() - w.at < 30_000) order(w.what);
    },
    /** The page reloads, crashed or closed: whatever call it had is over. */
    gone() {
      ready = false;
      set(null);
    },
    run,
    active: () => !!state?.on,
    focusChanged,
    /** Quitting, or the test. */
    close: () => panel?.destroy(),
    _panel: () => panel,
  };
}

module.exports = { callShell, _test: { cleanState, wanted, placeOf, W, H, PAD } };
