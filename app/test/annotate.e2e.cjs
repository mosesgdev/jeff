// Annotate mode in real Electron (Dec 2026): the picker in a tab's isolated world picks an element and an area,
// sends checked page data and a small screenshot, swallows the clicks, ends on Esc, and leaves the page no API.
//   app/node_modules/.bin/electron app/test/annotate.e2e.cjs          → exit 0 = pass
// The page under test has its own probe: it watches its globals, postMessage and its own click handler.
const { app, BaseWindow, WebContentsView } = require("electron");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

app.setPath("userData", path.join(os.tmpdir(), "jeff-annotate-test"));
app.dock?.hide();

const fail = (msg) => (console.error("FAIL", msg), app.exit(1));
const once = (wc, ev) => new Promise((r) => wc.once(ev, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>probe</title>
<style>body{margin:0;font:16px system-ui} header{padding:24px;background:#eef} button{font-size:18px;padding:10px 18px;border-radius:8px;background:#2563eb;color:#fff;border:0} .box{margin:24px;padding:24px;height:220px;background:#fde68a;display:grid;place-items:center}</style>
<header data-astro-source-file="/repo/src/components/Header.astro" data-astro-source-loc="12:3"><button id="go">Jetzt starten</button></header>
<section class="box"><p>Ein Bereich</p></section>
<script>
  // A React-like fiber on the button, as React keeps it (an expando in the page's world).
  function Header() {}
  const go = document.getElementById("go");
  go.__reactFiber$test = { _debugOwner: { type: Header, _debugOwner: null }, return: null };
  // The probe: globals before, every message, every click the page gets.
  const before = new Set(Object.getOwnPropertyNames(window));
  window.__probe = { clicks: 0, messages: [], before };
  addEventListener("message", (e) => __probe.messages.push(String(e.data).slice(0, 80)));
  go.addEventListener("click", () => __probe.clicks++);
</script>`;

const PROBE = `(() => {
  const added = Object.getOwnPropertyNames(window).filter((k) => !__probe.before.has(k) && k !== "__probe");
  const hits = ["__jeffAnn", "jeffShell", "jeffAnnotate", "__jeff"].filter((k) => k in window);
  const host = document.querySelector("jeff-annotate");
  return { added, hits, messages: __probe.messages, clicks: __probe.clicks, shadow: host ? host.shadowRoot : "none" };
})()`;

app.whenReady().then(async () => {
  const srv = http.createServer((_q, s) => (s.setHeader("Content-Type", "text/html; charset=utf-8"), s.end(PAGE))).listen(0, "127.0.0.1");
  await once(srv, "listening");
  const base = `http://127.0.0.1:${srv.address().port}`;

  const { initBrowser, browserHandlers, _test } = require("../browser.cjs");
  // Invisible: macOS moves an off-screen window back onto the screen, so it is transparent, takes no real clicks and
  // no focus.
  const win = new BaseWindow({ show: false, width: 1000, height: 760, focusable: false });
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.showInactive();
  const page = new WebContentsView();
  win.contentView.addChildView(page);
  page.setBounds({ x: 0, y: 0, width: 1000, height: 760 });
  const events = [];
  let waiter = null;
  initBrowser(win, (channel, v) => {
    if (channel !== "browser:annotate") return;
    events.push(v);
    waiter?.(v);
  });
  const next = (pred, ms = 8000) =>
    new Promise((ok, bad) => {
      const hit = events.find(pred);
      if (hit) return events.splice(events.indexOf(hit), 1), ok(hit);
      const t = setTimeout(() => bad(new Error("timeout waiting for annotate event")), ms);
      waiter = (v) => pred(v) && (clearTimeout(t), events.splice(events.indexOf(v), 1), (waiter = null), ok(v));
    });
  const h = browserHandlers();
  const id = h["browser:open"](null, base + "/", {});
  h["browser:bounds"](null, { x: 0, y: 0, width: 1000, height: 760 });
  const tab = _test.tabs().find((t) => t.id === id);
  const wc = tab.view.webContents;
  if (wc.isLoading()) await once(wc, "did-finish-load");

  // Bad arguments from the app page do nothing.
  for (const [a, b] of [[id, "yes"], [-1, true], [9999, true], ["x", true]]) if (h["browser:annotate"](null, a, b) !== false) return fail(`accepted bad args ${a} ${b}`);

  if (h["browser:annotate"](null, id, true) !== true) return fail("annotate did not start");
  await next((e) => e.tab === id && e.on && !e.pick);
  await wait(300);

  // Hover, then a click on the button: an element pick.
  const r = await wc.executeJavaScript("(() => { const b = document.getElementById('go').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()");
  const mouse = (type, x, y, extra = {}) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1, ...extra });
  mouse("mouseMove", r.x - 5, r.y);
  await wait(80);
  mouse("mouseMove", r.x, r.y);
  await wait(150);
  mouse("mouseDown", r.x, r.y);
  mouse("mouseUp", r.x, r.y);
  const e1 = await next((e) => e.tab === id && e.pick);
  const p1 = e1.pick;
  if (p1.kind !== "element" || p1.el?.tag !== "button") return fail(`element pick: ${JSON.stringify(p1).slice(0, 300)}`);
  if (p1.components.join() !== "Header") return fail(`component: ${p1.components}`);
  if (p1.el.source?.file !== "/repo/src/components/Header.astro" || p1.el.source.loc !== "12:3") return fail(`astro source: ${JSON.stringify(p1.el.source)}`);
  if (!p1.image?.startsWith("data:image/jpeg;base64,")) return fail("no image");
  const bytes = Buffer.from(p1.image.split(",")[1], "base64").length;
  if (bytes > 100 * 1024) return fail(`image too big: ${bytes}`);
  if (!p1.frame?.startsWith("data:image/jpeg;base64,")) return fail("no frame");
  if (!p1.el.styles["background-color"] || !p1.el.styles["border-radius"]) return fail(`styles: ${JSON.stringify(p1.el.styles)}`);
  if (p1.url !== base + "/") return fail(`url: ${p1.url}`);
  console.log(`element ok: ${p1.el.tag} <${p1.components}> ${p1.el.source.file}:${p1.el.source.loc}, image ${bytes} B, styles ${Object.keys(p1.el.styles).length}`);

  // A drag inside the yellow box: an area pick with the box around it.
  const b = await wc.executeJavaScript("(() => { const b = document.querySelector('.box').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })()");
  await wait(200);
  mouse("mouseMove", b.x + 40, b.y + 40);
  mouse("mouseDown", b.x + 40, b.y + 40);
  for (let i = 1; i <= 6; i++) (mouse("mouseMove", b.x + 40 + i * 30, b.y + 40 + i * 15, { modifiers: ["leftButtonDown"] }), await wait(20));
  mouse("mouseUp", b.x + 220, b.y + 130);
  const p2 = (await next((e) => e.tab === id && e.pick)).pick;
  if (p2.kind !== "area" || p2.el?.tag !== "section") return fail(`area pick: ${JSON.stringify({ kind: p2.kind, el: p2.el?.tag, rect: p2.rect })}`);
  if (Math.abs(p2.rect.width - 180) > 2 || Math.abs(p2.rect.height - 90) > 2) return fail(`area rect: ${JSON.stringify(p2.rect)}`);
  console.log(`area ok: ${Math.round(p2.rect.width)}×${Math.round(p2.rect.height)} in <${p2.el.tag}>, image ${Buffer.from(p2.image.split(",")[1], "base64").length} B`);

  // The page: no API, no globals, no messages; its button never saw the click.
  const probe = await wc.executeJavaScript(PROBE);
  if (probe.added.length || probe.hits.length) return fail(`page sees picker globals: ${JSON.stringify(probe)}`);
  if (probe.messages.length) return fail(`page got messages: ${probe.messages}`);
  if (probe.clicks !== 0) return fail(`the page got ${probe.clicks} clicks`);
  if (probe.shadow !== null) return fail("overlay shadow root is reachable");
  console.log("page ok: no globals, no messages, no clicks, closed overlay");

  // A page trying to fake a pick through postMessage changes nothing.
  await wc.executeJavaScript(`postMessage({ t: "element", x: 1, y: 1 }, "*"); window.dispatchEvent(new CustomEvent("jeff-annotate", { detail: { t: "esc" } }))`);
  await wait(300);
  if (events.some((e) => e.pick)) return fail("a page message became a pick");

  // Esc in the page ends the mode.
  wc.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  wc.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await next((e) => e.tab === id && e.on === false);
  const gone = await wc.executeJavaScript("!!document.querySelector('jeff-annotate')");
  if (gone) return fail("overlay still in the page after Esc");
  mouse("mouseDown", r.x, r.y);
  mouse("mouseUp", r.x, r.y);
  await wait(150);
  if ((await wc.executeJavaScript("__probe.clicks")) !== 1) return fail("clicks do not reach the page after the mode ended");
  console.log("esc ok: mode off, overlay gone, clicks reach the page again");

  // On again, then a new document in the tab: the picker comes back by itself.
  h["browser:annotate"](null, id, true);
  await next((e) => e.tab === id && e.on);
  wc.reload();
  await once(wc, "did-finish-load");
  await wait(400);
  if (!(await wc.executeJavaScript("!!document.querySelector('jeff-annotate')"))) return fail("picker not back after reload");
  await next((e) => e.tab === id && e.on && !e.pick).catch(() => {});

  // Device size Mobil at 50 %: the page lays out at 390×844, the view is half that; a click in view pixels picks the
  // right element, the crop shows it, the pick names the device. Then back to normal.
  const { nativeImage } = require("electron");
  if (h["browser:device"](null, id, { name: "phone", scale: 0.5 }) !== false) return fail("accepted an unknown device");
  const S = 0.5;
  h["browser:bounds"](null, { x: 100, y: 20, width: 390 * S, height: 844 * S });
  h["browser:device"](null, id, { name: "mobile", scale: S });
  await tab.emu;
  await wait(400);
  const dims = await wc.executeJavaScript("[innerWidth, innerHeight, matchMedia('(pointer: coarse)').matches, navigator.userAgent]");
  if (dims[0] !== 390 || dims[1] !== 844 || !dims[2] || !/iPhone/.test(dims[3])) return fail(`mobile emulation: ${JSON.stringify(dims)}`);
  const m = await wc.executeJavaScript("(() => { const b = document.getElementById('go').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()");
  mouse("mouseMove", m.x * S - 3, m.y * S);
  await wait(80);
  mouse("mouseMove", m.x * S, m.y * S);
  await wait(150);
  mouse("mouseDown", m.x * S, m.y * S);
  mouse("mouseUp", m.x * S, m.y * S);
  const p3 = (await next((e) => e.tab === id && e.pick)).pick;
  if (p3.kind !== "element" || p3.el?.tag !== "button") return fail(`mobile pick: ${JSON.stringify({ kind: p3.kind, tag: p3.el?.tag, rect: p3.rect })}`);
  if (p3.viewport.width !== 390 || p3.viewport.device !== "Mobil") return fail(`mobile viewport: ${JSON.stringify(p3.viewport)}`);
  if (Math.abs(p3.rect.x + p3.rect.width / 2 - m.x) > 2 || Math.abs(p3.rect.y + p3.rect.height / 2 - m.y) > 2) return fail(`mobile rect: ${JSON.stringify(p3.rect)} vs ${JSON.stringify(m)}`);
  const crop = nativeImage.createFromDataURL(p3.image);
  const cs = crop.getSize();
  const px = crop.crop({ x: Math.floor(cs.width / 2), y: Math.floor(cs.height / 2), width: 1, height: 1 }).toBitmap(); // BGRA
  // The button is blue (#2563eb) and fills the middle of the crop.
  if (!(px[0] > 180 && px[2] < 90)) return fail(`mobile crop centre is not the button: ${[...px]}`);
  const frame = nativeImage.createFromDataURL(p3.frame).getSize();
  if (Math.abs(frame.width / frame.height - 390 / 844) > 0.01) return fail(`mobile frame: ${JSON.stringify(frame)}`);
  const shot = await h["browser:agent"](null, "shot", { tab: id });
  const ss = nativeImage.createFromBuffer(Buffer.from(shot.png, "base64")).getSize();
  if (Math.abs(ss.width / ss.height - 390 / 844) > 0.01) return fail(`agent shot not in device size: ${JSON.stringify(ss)}`);
  const dv = await h["browser:agent"](null, "device", { tab: id });
  if (dv.device?.width !== 390) return fail(`agent device: ${JSON.stringify(dv)}`);
  console.log(`device ok: Mobil 390×844 at 50 %, pick ${Math.round(p3.rect.width)}×${Math.round(p3.rect.height)}, crop ${cs.width}×${cs.height} centre blue, frame ${frame.width}×${frame.height}, agent shot ${ss.width}×${ss.height}`);
  h["browser:device"](null, id, null);
  h["browser:bounds"](null, { x: 0, y: 0, width: 1000, height: 760 });
  await tab.emu;
  await wait(300);
  const back = await wc.executeJavaScript("[innerWidth, navigator.userAgent]");
  if (back[0] !== 1000 || /iPhone/.test(back[1]) || wc.debugger.isAttached()) return fail(`reset: ${JSON.stringify(back)} attached=${wc.debugger.isAttached()}`);
  console.log("device reset ok: 1000 wide, desktop UA, debugger detached");

  h["browser:close"](null, id);
  await next((e) => e.tab === id && e.on === false);
  console.log("PASS annotate: element, area, page sees no API, Esc, reload, device size, close");
  app.exit(0);
}).catch((e) => fail(e?.stack ?? e));
