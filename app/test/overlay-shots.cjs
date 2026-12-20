// Browser pane vs. app overlays (20 Dec): headless captures of the real Jeff page with a browser tab in a session's
// pane, plus a geometry table. Never shows a window: the BaseWindow stays hidden, the screen picture is put together
// from the app page's capture and the tab's capture at the tab's real bounds (the native view lies over the page
// exactly there, so this is what the screen shows).
//
//   SHOT_SESSION=<session id> JEFF_URL=http://127.0.0.1:5173 app/node_modules/.bin/electron app/test/overlay-shots.cjs <out dir>
//
// Optional: SHOT_SIZES="1600x1000,1100x800", SHOT_THEMES="light,dark", SHOT_TAB=<url> (default: a local long page).
// Nothing the page writes reaches the server: every non-GET /api request is answered locally with {}.
const electron = require("electron");
const Module = require("node:module");
// Hidden windows paint nothing (capturePage fails): every view here, the tabs browser.cjs makes too, renders
// offscreen. Geometry (bounds, visibility) works as in the app; only the compositing differs, and that is redone below.
const RealView = electron.WebContentsView;
class WebContentsView extends RealView {
  constructor(o = {}) {
    super({ ...o, webPreferences: { ...(o.webPreferences ?? {}), offscreen: true, backgroundThrottling: false } });
    this.webContents.setFrameRate?.(30);
    this.tab = !o.webPreferences?.preload && !o.page;
    // An offscreen page keeps the window's size: its viewport is set to the bounds, its pictures cut to them.
    const wc = this.webContents;
    const cap = wc.capturePage.bind(wc);
    wc.capturePage = (rect) => cap(rect ?? { x: 0, y: 0, width: this.getBounds().width, height: this.getBounds().height });
  }
  setBounds(b) {
    super.setBounds(b);
    if (this.tab && b.x >= 0 && b.width > 0 && b.height > 0 && !this.webContents.isDestroyed() && this.webContents.getURL()) {
      const size = { width: b.width, height: b.height };
      this.webContents.enableDeviceEmulation({ screenPosition: "desktop", screenSize: size, viewSize: size, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, scale: 1 });
    }
  }
}
const patched = new Proxy(electron, { get: (t, k) => (k === "WebContentsView" ? WebContentsView : t[k]) });
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === "electron" ? patched : load.call(this, req, ...rest);
};
const { app, BaseWindow, ipcMain } = electron;
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

app.setPath("userData", path.join(os.tmpdir(), "jeff-overlay-shots"));
app.dock?.hide();

const APP_URL = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const ORIGIN = new URL(APP_URL).origin;
const SID = process.env.SHOT_SESSION ?? "";
const OUT = path.resolve(process.argv[2] ?? "overlay-shots");
const SIZES = (process.env.SHOT_SIZES ?? "1600x1000,1100x800").split(",").map((s) => s.split("x").map(Number));
const THEMES = (process.env.SHOT_THEMES ?? "light,dark").split(",");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => (console.error("FAIL", msg), app.exit(1));

const ARTICLE = `<!doctype html><meta charset=utf-8><title>Artefakt</title><style>body{font:16px/1.55 -apple-system,system-ui;margin:0;background:#f7f7f5;color:#1d1d1b}
header{position:sticky;top:0;background:#fff;border-bottom:1px solid #e4e4e0;padding:14px 24px;font-weight:600}main{padding:24px 40px;max-width:900px}
h1{font-size:28px}.row{display:flex;gap:10px;flex-wrap:wrap}.row span{border:1px solid #ccc;border-radius:10px;padding:8px 14px;background:#fff}</style>
<header>Session-Kopfzeile: Varianten (Testseite)</header><main><h1>Session-Kopfzeile: drei Varianten</h1><div class=row><span>Vorher</span><span>A · Ganze Breite</span><span>B · Drei Zonen</span><span>C · Ruhige Leiste</span></div>
${Array.from({ length: 30 }, (_, i) => `<p>Absatz ${i + 1}: Zurück, Bereich und Titel links am Rand, Werkzeuge rechts am Rand. Status als leiser Text. Erledigt und Wieder öffnen wandern ins Menü.</p>`).join("")}</main>`;

app.whenReady().then(async () => {
  if (!SID) return fail("SHOT_SESSION missing");
  fs.mkdirSync(OUT, { recursive: true });
  const srv = http.createServer((_q, s) => (s.setHeader("content-type", "text/html; charset=utf-8"), s.end(ARTICLE))).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const TAB = process.env.SHOT_TAB ?? `http://127.0.0.1:${srv.address().port}/artefakt`;

  const { initBrowser, browserHandlers, watchAppPage, _test } = require("../browser.cjs");
  const win = new BaseWindow({ show: false, width: SIZES[0][0], height: SIZES[0][1] });
  const page = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "..", "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, additionalArguments: [`--jeff-origin=${ORIGIN}`] } });
  win.contentView.addChildView(page);
  const fit = () => {
    const { width, height } = win.getContentBounds();
    page.setBounds({ x: 0, y: 0, width, height });
  };
  fit();
  // Read-only: the page's writes stay here.
  page.webContents.session.webRequest.onBeforeRequest({ urls: [`${ORIGIN}/api/*`] }, (d, cb) => cb(d.method === "GET" ? {} : { redirectURL: "data:application/json,{}" }));
  // The server's guard knows the dev origin :5173; a check run on another port says it is that one (reads only).
  page.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${ORIGIN}/api/*`, `${ORIGIN.replace("http", "ws")}/api/*`] }, (d, cb) => cb({ requestHeaders: { ...d.requestHeaders, ...(d.requestHeaders.Origin ? { Origin: "http://127.0.0.1:5173" } : {}) } }));
  initBrowser(win, (c, v) => !page.webContents.isDestroyed() && page.webContents.send(c, v), () => page.webContents.focus());
  watchAppPage(page.webContents);
  const isApp = (e) => e.sender === page.webContents;
  for (const [name, fn] of Object.entries(browserHandlers())) ipcMain.handle(name, (e, ...a) => (isApp(e) ? fn(e, ...a) : null));
  for (const n of ["shell:notify", "shell:notify-sync", "shell:notify-pending", "shell:badge", "shell:nav", "shell:focus", "shell:theme", "clipboard:list", "hex:available"]) ipcMain.handle(n, () => null);

  const js = (code) => page.webContents.executeJavaScript(code, true);
  const visibleTab = () => _test.tabs().find((t) => t.view && t.view.getVisible() && t.view.getBounds().x >= 0) ?? null;

  // A helper page composes the screen: the app page, the tab view on top at its bounds.
  const comp = new WebContentsView({ page: true });
  await comp.webContents.loadURL("data:text/html,<canvas id=c></canvas>");
  async function shot(name) {
    await wait(Number(process.env.SHOT_WAIT ?? 600));
    const base = await page.webContents.capturePage();
    const t = visibleTab();
    const top = t ? await t.view.webContents.capturePage() : null;
    const b = t?.view.getBounds();
    const size = page.getBounds();
    const data = await comp.webContents.executeJavaScript(`(async () => {
      const load = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = u; });
      const a = await load(${JSON.stringify(base.toDataURL())});
      const c = document.getElementById("c"); c.width = a.width; c.height = a.height;
      const k = a.width / ${size.width};
      const g = c.getContext("2d"); g.drawImage(a, 0, 0);
      ${top ? `const v = await load(${JSON.stringify(top.toDataURL())}); g.drawImage(v, ${b.x} * k, ${b.y} * k, ${b.width} * k, ${b.height} * k);` : ""}
      return c.toDataURL("image/png");
    })()`);
    const file = path.join(OUT, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(data.split(",")[1], "base64"));
    const geo = await js(`(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const q = e.getBoundingClientRect(); return { left: Math.round(q.left), right: Math.round(q.right), width: Math.round(q.width) }; };
      const se = document.scrollingElement;
      const scrolled = [...document.querySelectorAll("*")].filter((e) => e.scrollLeft > 0).map((e) => e.className || e.tagName).slice(0, 5);
      return { chat: r(".rd-ses-row > .rd-ses-col"), pane: r(".rd-ses-row > .rd-pane"), stage: r(".rd-pane-web"), scrollWidth: se.scrollWidth, clientWidth: se.clientWidth, scrolledX: scrolled,
        cover: !!document.querySelector(".rd-pane-cover, .rd-bstage-cover"),
        overlay: (() => { const st = document.querySelector(".rd-pane-web, .rd-bstage"); if (!st) return null; const b = st.getBoundingClientRect();
          const sel = "[role=menu],[role=dialog],[role=tooltip],[role=status].rd-toast,.rd-pop,.rd-tt,.rd-lbox,.rd-livefs,.rd-doc-over";
          return [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return !st.contains(e) && r.width > 0 && r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom && cs.visibility !== "hidden" && +cs.opacity > 0.05; }).length > 0; })(), menu: !!document.querySelector("[role=menu]"), dark: document.body.classList.contains("rd-dark") };
    })()`);
    const row = { name, view: t ? b : null, ...geo };
    console.log(JSON.stringify(row));
    return row;
  }


  // ---- inventory (SHOT_INVENTORY=1): every overlay kind of the app, one capture each ----------------------------
  // Real components where they can be opened over a browser here; the rest (they only exist in views without a
  // browser, or need a microphone or a picture in the chat) as an element with the component's own class, role and
  // CSS put into the live page. The label says which.
  const outside = `document.querySelector(".rd-ses-col, .rd-btabs")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`;
  const inject = (where, html) => js(`(() => { const t = document.createElement("template"); t.innerHTML = ${JSON.stringify(html)}; const n = t.content.firstElementChild; n.dataset.inv = "1"; document.querySelector(${JSON.stringify(where)}).appendChild(n); })()`);
  const drop = () => js(`document.querySelectorAll("[data-inv]").forEach((n) => n.remove())`);
  const stageLeft = () => js(`Math.round(document.querySelector(".rd-pane-web, .rd-bstage")?.getBoundingClientRect().left ?? 400)`);
  async function setNav(nav) {
    // The rail folded: Alex's main view (DESIGN.md).
    await js(`localStorage.setItem("jeff.nav", ${JSON.stringify(nav)}); localStorage.setItem("jeff.rail", "c")`);
    // A new query string: a hash-only change would not reload the page.
    await page.webContents.loadURL(APP_URL + `/?shell=mac&r=${Date.now()}#` + encodeURIComponent("session:" + SID));
    await wait(6000);
  }
  async function inventory(w, h, theme) {
    win.setContentSize(w, h);
    fit();
    const out = [];
    const tag = (n) => `inv-${w}-${theme}-${n}`;
    const step = async (n, kind, run, undo) => {
      await run();
      const r = await shot(tag(n));
      out.push({ ...r, kind });
      await (undo ?? drop)();
      await wait(400);
    };
    // Navbar on top: the session with its browser pane.
    await setNav("top");
    const x = (await stageLeft()) - 90;
    await step("01-projekt-dropdown", "echt", () => js(`document.querySelector(".tb-sel")?.click()`), () => js(outside));
    await step("03-fokus-karte", "eingefügt", () => inject(".rd-root", `<article class="rd-card rd-fcard" role="dialog" aria-modal="true" aria-label="Fokus (Test)" style="position:fixed;left:200px;right:200px;top:90px;bottom:90px;z-index:90;padding:24px">Fokus-Karte (Testeintrag)</article>`));
    await step("05-dokument-sheet", "eingefügt", () => inject("body", `<div class="rd rd-doc-over"><div class="rd-doc-sheet" role="dialog" aria-label="Dokument (Test)"><div style="padding:24px">Dokument-Viewer (Testeintrag)</div></div></div>`));
    await step("06-lightbox", "eingefügt", () => inject("body", `<div class="rd rd-lbox"><img src="/brand/jeff.png" alt="" style="width:320px"></div>`));
    await step("07-gpt-live", "eingefügt", () => inject(".rd-root", `<div class="rd-livefs" role="dialog" aria-modal="true" aria-label="GPT Live (Test)"><div class="rd-livefs-top">GPT Live (Testeintrag)</div></div>`));
    await step("08-toast", "eingefügt", () => inject(".rd-root", `<div class="rd-toast float" role="status">Hinweis (Testeintrag): Toast über dem Browser</div>`));
    await step("09-tooltip", "echt", () => js(`document.querySelector(".rd-pane-h [data-tip]")?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))`), () => js(outside));
    await step("10a-format-link", "eingefügt", () => inject(".rd-root", `<div class="rd-ftb-pop" role="dialog" aria-label="Link" style="position:fixed;left:${x}px;top:220px;z-index:80;padding:10px;background:var(--raise);border-radius:10px;box-shadow:0 8px 24px rgb(0 0 0/.2)">Link: <input value="https://example.com" style="width:200px"></div>`));
    await step("10b-bereich-portal-menu", "eingefügt", () => inject(".rd-root", `<div style="position:fixed;left:${x}px;bottom:240px;z-index:80"><div class="rd-pop rd-menu rd-hmenu" role="menu" aria-label="Wo die Session läuft"><button class="rd-mi" role="menuitem">Hermes</button><button class="rd-mi" role="menuitem">T3 · jeff</button><button class="rd-mi" role="menuitem">T3 · No project</button></div></div>`));
    // The full Browser page (⌘L) with a tab: the navbar's dropdown over it.
    page.webContents.send("shell:key", "l");
    await wait(1500);
    await js(`window.jeffShell.browser.open(${JSON.stringify(TAB)})`);
    await wait(2500);
    await step("11-browserseite-ohne", "echt", async () => {});
    await step("11-browserseite-dropdown", "echt", () => js(`document.querySelector(".tb-sel")?.click()`), () => js(outside));
    // Rail on the left: the context menu of the session's own Bereich (right click; another Bereich would navigate),
    // its settings, Aussehen.
    await setNav("left");
    const y = 300;
    const rx = (await stageLeft()) - 60;
    const ctx = `(() => { const b = (document.querySelector(".rd-rgrp :is(.rd-ri, .rd-nv).on") ?? document.querySelector(".rd-rgrp :is(.rd-ri, .rd-nv)")); b?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: ${rx}, clientY: ${y} })); })()`;
    await step("02-kontextmenue", "echt", () => js(ctx), () => js(outside));
    await step("04a-bereich-einstellungen", "echt", async () => {
      await js(ctx);
      await wait(300);
      await js(`[...document.querySelectorAll("[role=menu] .rd-mi")].find((b) => b.textContent.includes("Einstellungen"))?.click()`);
    }, () => js(outside));
    await step("04b-aussehen", "echt", async () => {
      await js(`document.querySelector(".rd-ruser .rd-me, .rd-ruser .rd-ubtn")?.click()`);
      await wait(300);
      await js(`document.querySelector("[data-looks-open]")?.click()`);
    }, () => js(outside));
    await js(`localStorage.setItem("jeff.nav", "top")`);
    return out;
  }

  const rows = [];
  // First load: the device's settings (navbar on top, the session's browser pane open on the test page, the theme).
  await page.webContents.loadURL(APP_URL + "/?shell=mac");
  for (const theme of THEMES) {
    await js(`(async () => {
      localStorage.setItem("jeff.nav", "top");
      ${process.env.SHOT_CHATW ? `localStorage.setItem("jeff-pane-chat", ${JSON.stringify(process.env.SHOT_CHATW)});` : `localStorage.removeItem("jeff-pane-chat");`}
      localStorage.setItem(${JSON.stringify("jeff-pane:" + SID)}, JSON.stringify({ show: "browser", url: ${JSON.stringify(TAB)}, term: false, doc: null, btw: null, vp: "desktop" }));
      const d = await new Promise((res) => { const r = indexedDB.open("jeff-app", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); });
      const look = { dark: ${theme === "dark"} };
      const all = {}; for (const k of ["global", "jeff", "immoautomation", "archisell", "privat", "mosesgdev"]) all[k] = look;
      await new Promise((res) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").put(JSON.stringify(all), "settings"); t.oncomplete = res; });
    })()`);
    if (process.env.SHOT_INVENTORY) {
      for (const [w, h] of SIZES) rows.push(...(await inventory(w, h, theme)));
      continue;
    }
    for (const [w, h] of SIZES) {
      win.setContentSize(w, h);
      fit();
      await page.webContents.loadURL(APP_URL + "/?shell=mac#" + encodeURIComponent("session:" + SID));
      await wait(6000);
      const tag = `${w}-${theme}`;
      rows.push(await shot(`${tag}-base`));
      // The Bereich dropdown in the navbar.
      await js(`document.querySelector(".tb-sel")?.click()`);
      rows.push(await shot(`${tag}-dropdown`));
      await js(`document.querySelector(".rd-ses-col")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); document.querySelector(".rd-ses-col")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
      await wait(300);
      // The session's actions menu (a context menu at its "…" button).
      await js(`[...document.querySelectorAll(".rd-ses-col button[aria-haspopup=menu]")].pop()?.click()`);
      rows.push(await shot(`${tag}-ctxmenu`));
      await js(`document.querySelector(".rd-ses-col")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); document.querySelector(".rd-ses-col")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
      await wait(300);
      rows.push(await shot(`${tag}-closed`));
      // A tooltip under the pane's own toolbar (it hangs into the page area).
      await js(`(() => { const b = document.querySelector(".rd-pane-h [data-tip]"); b?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); })()`);
      rows.push(await shot(`${tag}-tooltip`));
      await js(`document.querySelector(".rd-ses-col")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
      // ⌘J: Jeff's page (the menu entry sends shell:key "j").
      page.webContents.send("shell:key", "j");
      rows.push(await shot(`${tag}-cmdj`));
      // Back to the session: the pane and its tab come back in the right place.
      await js(`history.back()`);
      await wait(2500);
      rows.push(await shot(`${tag}-back`));
      // Focus at the pane's right end (address field, then the close button): nothing may scroll the page sideways.
      await js(`document.querySelector(".rd-pane-h input")?.focus(); [...document.querySelectorAll(".rd-pane-h button")].pop()?.focus()`);
      rows.push(await shot(`${tag}-focus`));
    }
  }
  fs.writeFileSync(path.join(OUT, "geometry.json"), JSON.stringify(rows, null, 2));
  srv.close();
  app.exit(0);
}).catch((e) => fail(e?.stack ?? e));
