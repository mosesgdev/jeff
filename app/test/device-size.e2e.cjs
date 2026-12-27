// Device sizes in real Electron (27 Dec 2026): only browser:bounds decides how big a tab's native view is. Chromium's
// device emulation used to resize the view to the unscaled device (390×844) whenever it was applied and again on every
// navigation or reload; the page stayed scaled, the rest was a white area over the pane's edge.
//   app/node_modules/.bin/electron app/test/device-size.e2e.cjs          → exit 0 = pass
// view.getBounds() keeps reporting the wanted size meanwhile, so the size measured here is the picture Chromium really
// composites (capturePage without a rect), and its edges must show the page, not the view's white ground.
// Invisible window: transparent, no real clicks, never focused (macOS moves an off-screen one back); its own profile.
const { app, BaseWindow, WebContentsView, Menu, nativeImage, screen } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "jeff-device-test-"));
app.setPath("userData", PROFILE);
app.dock?.hide();

let failed = 0;
const check = (ok, msg) => (ok ? console.log("ok  ", msg) : (failed++, console.error("FAIL", msg)));
const fail = (msg) => (console.error("FAIL", msg), app.exit(1));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let popped = 0;
Menu.prototype.popup = () => void popped++;

const HTML = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title>
<style>html{background:#2563eb} body{margin:0;height:3000px} body>*{position:absolute;left:40px} #a{top:40px} #x{top:80px} #b{top:120px} #i{top:180px}</style>
<a id=a href="/b">Gleiche Domain</a><a id=x>Andere Domain</a><button id=b onclick="window.hits=(window.hits||0)+1">Knopf</button><input id=i>
<script>document.getElementById("x").href = "http://" + (location.hostname === "localhost" ? "127.0.0.1" : "localhost") + ":" + location.port + "/x"</script>`;

app.whenReady().then(async () => {
  const srv = http.createServer((_q, s) => (s.setHeader("content-type", "text/html; charset=utf-8"), s.end(HTML))).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { initBrowser, browserHandlers, DEVICES, _test } = require("../browser.cjs");
  const { fitDevice } = await import("../../web/src/lib/viewport.ts");
  const win = new BaseWindow({ show: false, width: 1200, height: 900, focusable: false });
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.showInactive();
  const page = new WebContentsView();
  win.contentView.addChildView(page);
  page.setBounds({ x: 0, y: 0, width: 1200, height: 900 });
  initBrowser(win, () => {});
  const h = browserHandlers();
  const id = h["browser:open"](null, base + "/", {});
  const tab = _test.tabs().find((t) => t.id === id);
  const wc = tab.view.webContents;
  const js = (code) => wc.executeJavaScript(code, true);
  const settled = async () => {
    for (let i = 0; i < 100 && wc.isLoading(); i++) await wait(50);
    await wait(350);
  };

  // What SessionPane does: the box and the scale from fitDevice, first the bounds, then the device.
  let want = null;
  const show = async (stage, device) => {
    const f = fitDevice(stage, device);
    want = { device, scale: f.scale, x: 20 + f.view.x, y: 20 + f.view.y, width: f.view.width, height: f.view.height };
    const { x, y, width, height } = want;
    h["browser:bounds"](null, { x, y, width, height });
    h["browser:device"](null, id, device === "desktop" ? null : { name: device, scale: f.scale });
    await tab.emu;
    await settled();
  };
  const isPage = (px, o) => px[o] > 200 && px[o + 1] < 130 && px[o + 2] < 70; // BGRA of #2563eb
  const measure = async (what) => {
    const img = await wc.capturePage();
    const { width, height } = img.getSize();
    const px = img.toBitmap();
    const k = screen.getDisplayMatching(win.getBounds()).scaleFactor; // the picture is in device pixels
    check(width === want.width * k && height === want.height * k, `${what}: real view ${width / k}×${height / k}, wanted ${want.width}×${want.height}`);
    // Right and bottom edge: the page's blue up to the last pixel.
    const at = (x, y) => (y * width + x) * 4;
    check(isPage(px, at(width - 1, height >> 1)) && isPage(px, at(width >> 1, height - 1)), `${what}: the page reaches the right and bottom edge`);
    const inner = await js("[innerWidth, innerHeight]");
    const d = DEVICES[want.device] ?? want;
    check(inner[0] === d.width && inner[1] === d.height, `${what}: the page lays out at ${inner.join("×")}`);
  };
  const click = (sel, button = "left") =>
    js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`).then(([x, y]) => {
      const at = { x: Math.round(x * want.scale), y: Math.round(y * want.scale), button, clickCount: 1 };
      wc.sendInputEvent({ type: "mouseMove", x: at.x, y: at.y });
      wc.sendInputEvent({ type: "mouseDown", ...at });
      wc.sendInputEvent({ type: "mouseUp", ...at });
    });

  await settled();
  const STAGE = { width: 620, height: 770 };
  for (const device of ["mobile", "tablet", "laptop"]) {
    await show(STAGE, device);
    check(want.scale < 1, `${device}: scaled down (${want.scale})`);
    await measure(`${device} on`);
    await click("#b");
    await wait(200);
    check((await js("window.hits")) === 1, `${device}: a click lands on the button`);
    await measure(`${device} button`);
    await click("#i");
    await wait(200);
    check((await js("document.activeElement.id")) === "i", `${device}: a click focuses the field`);
    await measure(`${device} field focused`);
    popped = 0;
    await click("#a", "right");
    for (let i = 0; i < 30 && !popped; i++) await wait(50);
    check(popped === 1, `${device}: right-click opens the native menu`);
    for (const [sel, name, end] of [["#a", "link, same site", "/b"], ["#x", "link, other site", "/x"]]) {
      await click(sel);
      await wait(150);
      await settled();
      check(new URL(wc.getURL()).pathname === end, `${device}: ${name} opened`);
      await measure(`${device} ${name}`);
    }
    h["browser:reload"](null, id);
    await wait(150);
    await settled();
    await measure(`${device} reload`);
    h["browser:back"](null, id);
    await wait(150);
    await settled();
    await measure(`${device} back`);
    h["browser:forward"](null, id);
    await wait(150);
    await settled();
    await measure(`${device} forward`);
    // Snapshot (the still under an overlay) and the agent's shot come in the device's aspect.
    const ratio = DEVICES[device].width / DEVICES[device].height;
    const aspect = (i) => Math.abs(i.getSize().width / i.getSize().height - ratio) < 0.01;
    check(aspect(nativeImage.createFromDataURL(await h["browser:snapshot"](null, id))), `${device}: snapshot in the device's aspect`);
    check(aspect(nativeImage.createFromBuffer(Buffer.from((await h["browser:agent"](null, "shot", { tab: id })).png, "base64"))), `${device}: agent shot in the device's aspect`);
    await measure(`${device} after the shots`);
    // Aside (divider drag, overlay) and back; then other pane sizes, each with a reload.
    h["browser:bounds"](null, null);
    await wait(100);
    for (const stage of [{ width: 380, height: 600 }, { width: 700, height: 771 }, { width: 1100, height: 850 }]) {
      await show(stage, device);
      await measure(`${device} in ${stage.width}×${stage.height}`);
      h["browser:reload"](null, id);
      await wait(150);
      await settled();
      await measure(`${device} in ${stage.width}×${stage.height}, reload`);
    }
  }
  // Back to Desktop: the whole stage, also after a reload and another size (Vollbild).
  for (const stage of [STAGE, { width: 1160, height: 860 }]) {
    await show(stage, "desktop");
    await measure(`desktop ${stage.width}×${stage.height}`);
    h["browser:reload"](null, id);
    await wait(150);
    await settled();
    await measure(`desktop ${stage.width}×${stage.height}, reload`);
  }
  check(!wc.debugger.isAttached(), "desktop: emulation is off");
  srv.close();
  console.log(failed ? `\n${failed} FAILED` : "\nPASS device sizes: the native view keeps the size of its box");
  app.exit(failed ? 1 : 0);
}).catch((e) => fail(e?.stack ?? e));
