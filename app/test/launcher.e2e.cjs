// The navbar's search field, ⌘J and back / forward in the real shell, with a hidden window (never shown):
//   JEFF_URL=http://127.0.0.1:5199 app/node_modules/.bin/electron app/test/launcher.e2e.cjs     → exit 0 = pass
// Real: preload.cjs, launcher.cjs, macOS' notification centre and the launcher's own ShellLink.swift, compiled into a
// small responder under a name of its own (so the installed launcher never hears it, and no panel opens). JEFF_URL is
// this checkout's web app; everything but GET is blocked, nothing is written into Jeff.
const { app, BrowserWindow, ipcMain, session, systemPreferences } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launcherLink } = require("../launcher.cjs");

const URL_ = (process.env.JEFF_URL ?? "http://127.0.0.1:5199").replace(/\/$/, "");
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jeff-launcher-test-"));
const PREFIX = `dev.mosesgdev.jeff.launcher.e2e-${process.pid}`;
app.setPath("userData", path.join(DIR, "profile"));
app.dock?.hide();
app.on("window-all-closed", () => {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let responder = null;
const end = (code) => (responder?.kill(), fs.rmSync(DIR, { recursive: true, force: true }), app.exit(code));
process.on("unhandledRejection", (e) => (console.error("FAIL", e), end(1)));

app.whenReady().then(async () => {
  let bad = 0;
  const check = (label, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}${ok ? "" : ` (erwartet ${JSON.stringify(want)})`}`);
  };
  fs.writeFileSync(path.join(DIR, "main.swift"), `
import Foundation
setvbuf(stdout, nil, _IONBF, 0)
let link = MainActor.assumeIsolated { ShellLink(prefix: "${PREFIX}", shortcut: { "⌘Space" }, open: { print("open") }) }
print("ready")
RunLoop.main.run()
`);
  execFileSync("swiftc", ["-swift-version", "6", "-o", path.join(DIR, "responder"), path.join(DIR, "main.swift"), path.join(__dirname, "../../mac/JeffLauncher/Platform/ShellLink.swift")], { stdio: "inherit" });

  // every channel of the preload answers null, except the launcher's
  const src = fs.readFileSync(path.join(__dirname, "../preload.cjs"), "utf8");
  for (const c of new Set([...src.matchAll(/invoke\("([^"]+)"/g)].map((m) => m[1]))) if (!c.startsWith("launcher:")) ipcMain.handle(c, () => null);
  for (const [c, fn] of Object.entries(launcherLink(systemPreferences, { prefix: PREFIX }).handlers())) ipcMain.handle(c, () => fn());
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: d.method !== "GET" }));

  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { preload: path.join(__dirname, "../preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, additionalArguments: [`--jeff-origin=${URL_}`] } });
  const wc = win.webContents;
  const js = (s) => wc.executeJavaScript(s);
  const key = () => js(`document.querySelector(".tb-search kbd, .tb-search .rd-kbd")?.textContent ?? null`);
  const at = () => js(`decodeURIComponent(location.hash.slice(1))`);
  const cursor = () => js(`document.activeElement?.matches(".rd-cw textarea") ? "Textfeld" : document.activeElement?.className || document.activeElement?.tagName`);
  const click = async (sel) => {
    const p = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, ...p, button: "left", clickCount: 1 });
    await wait(900);
  };
  await wc.loadURL(URL_ + "/?shell=mac#eingang");
  await js(`localStorage.setItem("jeff.nav", "top")`);
  wc.reload();
  for (let i = 0; i < 60 && !(await js(`!!document.querySelector(".tb-search")`).catch(() => false)); i++) await wait(250);
  await wait(1200);

  check("ohne Launcher zeigt das Feld", await key(), "⌘J");
  await click(".tb-search");
  check("ohne Launcher: Klick führt zu", [await at(), await cursor()], ["jeff", "Textfeld"]);
  await js(`document.activeElement.blur()`);
  await click(".tb-search");
  check("auf Jeffs Seite noch einmal: Cursor", await cursor(), "Textfeld");
  await js(`document.activeElement.blur()`);
  wc.send("shell:key", "j");
  await wait(400);
  check("⌘J auf Jeffs Seite: Cursor", await cursor(), "Textfeld");
  wc.sendInputEvent({ type: "char", keyCode: "x" });
  await wait(200);
  check("Getipptes kommt an", await js(`document.activeElement.value`), "x");

  await click('.tb-ib[aria-label^="Zurück"]');
  check("Zurück", await at(), "eingang");
  await click('.tb-ib[aria-label^="Vor"]');
  check("Vor", await at(), "jeff");
  await click('.tb-ib[aria-label^="Zurück"]');

  let heard = "";
  responder = spawn(path.join(DIR, "responder"));
  responder.stdout.on("data", (d) => (heard += d));
  for (let i = 0; i < 40 && !heard.includes("ready"); i++) await wait(100);
  await js(`window.dispatchEvent(new Event("focus"))`);
  await wait(700);
  check("mit Launcher zeigt das Feld", await key(), "⌘Space");
  check("die Abfrage öffnet nichts", heard.includes("open"), false);
  await click(".tb-search");
  check("mit Launcher: Klick öffnet ihn einmal, die Seite bleibt", [heard.match(/open/g)?.length ?? 0, await at()], [1, "eingang"]);
  wc.send("shell:key", "j");
  await wait(900);
  check("⌘J bleibt Jeffs Seite", [await at(), await cursor()], ["jeff", "Textfeld"]);
  responder.kill();
  await wait(200);
  await click('.tb-ib[aria-label^="Zurück"]');
  await click(".tb-search");
  check("Launcher inzwischen beendet: Klick wie ⌘J", [await at(), await cursor()], ["jeff", "Textfeld"]);
  end(bad ? 1 : 0);
});
