// The phone outside Jeff's window in real Electron, with invisible windows (opacity 0, no mouse, no focus):
//   app/node_modules/.bin/electron app/test/call.e2e.cjs      → exit 0 = pass; OUT=<dir>: pictures of the panel
// Real: preload.cjs, callpanel.cjs, launcher.cjs callLink over macOS' notification centre (a name of its own, the installed
// Jeff never hears it), the whole web app (web/test/telefon, made-up server and call). Nothing goes to OpenAI or Jeff.
const { app, BaseWindow, BrowserWindow, WebContentsView, ipcMain, nativeTheme, screen, systemPreferences } = require("electron");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { callShell } = require("../callpanel.cjs");
const { callLink } = require("../launcher.cjs");

const ROOT = path.join(__dirname, "../..");
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jeff-call-test-"));
const PREFIX = `dev.mosesgdev.jeff.call.e2e-${process.pid}`;
app.setPath("userData", path.join(DIR, "profile"));
app.dock?.hide();
app.on("window-all-closed", () => {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let web = null;
const end = (code) => (web?.kill(), fs.rmSync(DIR, { recursive: true, force: true }), app.exit(code));
process.on("unhandledRejection", (e) => (console.error("FAIL", e), end(1)));
setTimeout(() => (console.error("FAIL nach 80 s abgebrochen"), end(1)), 80_000);

app.whenReady().then(async () => {
  let bad = 0;
  const check = (label, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}${ok ? "" : ` (erwartet ${JSON.stringify(want)})`}`);
  };
  web = spawn("node", [path.join(ROOT, "web/test/telefon/serve.ts")], { stdio: ["pipe", "pipe", "inherit"] });
  const url = await new Promise((ok) => web.stdout.once("data", (d) => ok(String(d).trim())));

  let win = null;
  let page = null;
  const unseen = (w) => (w.setOpacity(0), w.setIgnoreMouseEvents(true), w.showInactive());
  const open = () => {
    win = new BaseWindow({ show: false, width: 1440, height: 900, focusable: false });
    page = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "../preload.cjs"), contextIsolation: true, sandbox: true, additionalArguments: [`--jeff-origin=${url}`] } });
    win.contentView.addChildView(page);
    page.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    void page.webContents.loadURL(url + "/?fake=1#heute");
  };
  let place = null;
  const shell = callShell({ BrowserWindow, ipcMain, screen, win: () => win, page: () => page, openWindow: open, store: { get: () => place, set: (p) => (place = p) }, onChange: () => link.changed(), visible: unseen });
  const link = callLink(systemPreferences, { on: () => shell.active(), run: (x) => shell.run(x), prefix: PREFIX });
  const src = fs.readFileSync(path.join(__dirname, "../preload.cjs"), "utf8");
  for (const c of new Set([...src.matchAll(/invoke\("([^"]+)"/g)].map((m) => m[1]))) ipcMain.handle(c, (_e, s) => (c === "shell:call" ? shell.report(s) : null));

  // The launcher's side.
  const states = [];
  systemPreferences.subscribeNotification(`${PREFIX}.state`, (_e, i) => states.push(i));
  const ask = (what) => systemPreferences.postNotification(`${PREFIX}.request`, { id: randomUUID(), do: what }, true);
  const js = (s, gesture) => page.webContents.executeJavaScript(s, gesture);
  const until = async (label, f, ms = 15_000) => {
    for (const t = Date.now(); Date.now() - t < ms; await wait(60)) if (await Promise.resolve(f()).catch(() => false)) return;
    check(label, "nie", "ja");
  };
  const panel = () => shell._panel();
  const pjs = (s) => panel().webContents.executeJavaScript(s);
  const label = () => pjs(`document.getElementById("label").textContent`);
  const press = async (id) => {
    const p = await pjs(`(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ["mouseDown", "mouseUp"]) panel().webContents.sendInputEvent({ type, ...p, button: "left", clickCount: 1 });
    await wait(250);
  };

  // Jeff's window is closed: the launcher's start opens it unseen and calls once the page is there.
  ask("start");
  ask("start");
  await until("der Anruf läuft", () => shell.active() && js(`!!document.querySelector(".rd-live.listening")`));
  await until("das Panel ist da", () => panel()?.isVisible() && label());
  check("ein Anruf", await js(`window.posts.filter((p) => p.path === "/api/voice/live").length`), 1);
  check("die Ansicht bleibt", await js(`location.hash`), "#heute");
  check("Panel: Zustand", await label(), "Hört zu");
  check("Fenster von Jeff bleibt unsichtbar", win.isVisible(), false);
  check("nichts hat den Tastaturfokus", [panel().isFocused(), panel().isFocusable(), BrowserWindow.getFocusedWindow()], [false, false, null]);
  check("Launcher weiß es", states.at(-1)?.on, true);

  await press("mute");
  check("Stumm im Panel wirkt in der Seite", [await js(`document.querySelector(".rd-live .mute").getAttribute("aria-pressed")`), await label()], ["true", "Stumm"]);
  await press("mute");
  await js(`(() => { const g = navigator.mediaDevices.getDisplayMedia; navigator.mediaDevices.getDisplayMedia = (...a) => ((window.gesture = navigator.userActivation.isActive), g(...a)); })()`);
  await press("share");
  await until("teilt", () => js(`!!document.querySelector(".rd-live .share.on")`));
  check("Teilen aus dem Panel mit Nutzergeste", [await js(`window.gesture`), await label()], [true, "Hört zu\nTeilt Bildschirm"]);
  // The browser's own rules for a hidden, unfocused page (its real getDisplayMedia; the picture is this page's own).
  page.webContents.session.setDisplayMediaRequestHandler((_r, cb) => cb({ video: page.webContents.mainFrame }));
  const real = `MediaDevices.prototype.getDisplayMedia.call(navigator.mediaDevices, { video: true }).then((s) => (s.getTracks().forEach((t) => t.stop()), "ok"), (e) => e.name)`;
  check("echtes getDisplayMedia aus dem Hintergrund", await js(real, true), "ok");

  // In the background: timers at full speed while the call runs.
  const rate = () => js(`new Promise((ok) => { let n = 0; const t = setInterval(() => n++, 50); setTimeout(() => (clearInterval(t), ok(n)), 3000); })`);
  const during = await rate();
  check("Zeitgeber im Hintergrund ungebremst", during > 45, true);

  if (process.env.OUT) {
    fs.mkdirSync(process.env.OUT, { recursive: true });
    const shot = async (name) => {
      for (const mode of ["light", "dark"]) {
        nativeTheme.themeSource = mode;
        await wait(350);
        const img = await panel().webContents.capturePage();
        fs.writeFileSync(path.join(process.env.OUT, `panel-${name}-${mode === "dark" ? "dunkel" : "hell"}.png`), img.toPNG());
      }
    };
    await shot("teilt");
    await press("share");
    await shot("hoert-zu");
    await press("mute");
    await shot("stumm");
    await press("mute");
    await js(`window.live.emit({ type: "error", error: { message: "Die Verbindung zu GPT Live ist abgerissen." } })`);
    await wait(200);
    await shot("fehler");
    await press("close");
    await until("Fehler geschlossen", () => !panel().isVisible());
    ask("toggle");
    await until("neuer Anruf", () => shell.active() && js(`!!document.querySelector(".rd-live.listening")`));
  }
  panel().setPosition(200, 200);
  await wait(300);
  check("Platz gemerkt", place, { x: 200, y: 200 });
  await press("end");
  await until("aufgelegt", () => !shell.active());
  check("Panel weg, Seite ohne Leiste", [panel().isVisible(), await js(`document.querySelectorAll(".rd-live").length`)], [false, 0]);
  await wait(200);
  check("Launcher weiß es wieder", states.at(-1)?.on, false);
  ask("toggle");
  await until("Kürzel startet", () => shell.active());
  ask("toggle");
  await until("Kürzel legt auf", () => !shell.active());
  console.log(bad ? `${bad} FEHLER` : "ok");
  end(bad ? 1 : 0);
});
