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

const PAGE = `<!doctype html><meta charset="utf-8"><title>probe</title>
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
  const win = new BaseWindow({ show: true, x: -3000, y: 0, width: 1000, height: 760 });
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
  h["browser:close"](null, id);
  await next((e) => e.tab === id && e.on === false);
  console.log("PASS annotate: element, area, page sees no API, Esc, reload, close");
  app.exit(0);
}).catch((e) => fail(e?.stack ?? e));
