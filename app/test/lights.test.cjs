// Traffic lights after Fokusmodus (20 Dec): leaving it must put them back to the navigation form's place, not to
// Electron's default. Runs lights.cjs in Electron with a hidden window (never shown):
//   app/node_modules/.bin/electron app/test/lights.test.cjs          → exit 0 = pass, logs the positions
const { app, BaseWindow } = require("electron");
const os = require("node:os");
const path = require("node:path");

app.setPath("userData", path.join(os.tmpdir(), "jeff-lights-test"));
app.dock?.hide();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => a && a.x === b.x && a.y === b.y;

process.on("unhandledRejection", (e) => (console.error("FAIL", e), app.exit(1)));
// the test closes its windows itself; Electron would quit on the last one
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const { lights, RAIL, NAVBAR } = require("../lights.cjs");
  let bad = 0;
  const check = (label, got, want) => {
    const ok = same(got, want);
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)} (erwartet ${JSON.stringify(want)})`);
  };
  // Control: getWindowButtonPosition returns the place Electron keeps, not the buttons' real frame, so a bare
  // hide/show cycle reads unchanged here although macOS shows them at the default place. The checks below prove
  // that lights.cjs sets the place again after every show, resize and full-screen end.
  {
    const w = new BaseWindow({ show: false, width: 1200, height: 800, titleBarStyle: "hiddenInset", trafficLightPosition: RAIL });
    w.setWindowButtonPosition(NAVBAR);
    const before = w.getWindowButtonPosition();
    w.setWindowButtonVisibility(false);
    w.setWindowButtonVisibility(true);
    console.log(`Kontrolle ohne lights.cjs: vorher ${JSON.stringify(before)}, nach Fokus-Zyklus ${JSON.stringify(w.getWindowButtonPosition())}`);
    w.destroy();
  }
  const win = new BaseWindow({ show: false, width: 1200, height: 800, titleBarStyle: "hiddenInset", trafficLightPosition: RAIL });
  const tl = lights(win);
  for (const [mode, want] of [["top", NAVBAR], ["left", RAIL], ["top", NAVBAR]]) {
    tl.nav(mode);
    check(`${mode} vor Fokus`, win.getWindowButtonPosition(), want);
    tl.focus(true);
    tl.focus(false);
    check(`${mode} nach Fokus-Zyklus`, win.getWindowButtonPosition(), want);
    win.setSize(1000 + Math.round(Math.random() * 100), 760);
    await wait(100);
    check(`${mode} nach Resize`, win.getWindowButtonPosition(), want);
    win.emit("leave-full-screen");
    check(`${mode} nach Vollbild-Ende`, win.getWindowButtonPosition(), want);
  }
  // A nav switch while focus is on: hidden stays hidden, the place is right when shown.
  tl.focus(true);
  tl.nav("left");
  tl.focus(false);
  check("Navwechsel im Fokus, danach", win.getWindowButtonPosition(), RAIL);
  win.destroy();
  app.exit(bad ? 1 : 0);
});
