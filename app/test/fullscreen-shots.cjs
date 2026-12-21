// Browser-Vollbild (21 Dec): headless captures of the real Jeff page with a browser tab in a session's pane, normal,
// in Vollbild (⌘⇧↩) and in Vollbild + Fokusmodus, plus asserts: the tab's native view lies flush with the content area,
// no sideways overflow, it takes its new box in the same commit, the composer keeps its text, Esc goes Vollbild → pane,
// and Vollbild survives a reload. Never shows a window: the BaseWindow stays hidden, the screen picture is put together
// from the app page's capture and the tab's capture at the tab's real bounds (the native view lies over the page
// exactly there, so this is what the screen shows).
//
//   SHOT_SESSION=<session id> JEFF_URL=http://127.0.0.1:5173 app/node_modules/.bin/electron app/test/fullscreen-shots.cjs <out dir>
//
// Optional: SHOT_SIZES="1440x900,1100x800", SHOT_THEMES="light,dark", SHOT_TAB=<url> (default: a local long page).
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

app.setPath("userData", path.join(os.tmpdir(), "jeff-fullscreen-shots"));
app.dock?.hide();

const APP_URL = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const ORIGIN = new URL(APP_URL).origin;
const SID = process.env.SHOT_SESSION ?? "";
const OUT = path.resolve(process.argv[2] ?? "fullscreen-shots");
const SIZES = (process.env.SHOT_SIZES ?? "1440x900,1100x800").split(",").map((s) => s.split("x").map(Number));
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
  // Every bounds report, with its arrival time (the switch must land in one report, at once).
  const sent = [];
  for (const [name, fn] of Object.entries(browserHandlers())) ipcMain.handle(name, (e, ...a) => (isApp(e) ? (name === "browser:bounds" && sent.push({ at: Date.now(), b: a[0] }), fn(e, ...a)) : null));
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
      return { chat: r(".rd-ses-row > .rd-ses-col"), pane: r(".rd-ses-row > .rd-pane"), stage: r(".rd-pane-web"), area: r(".rd-split-r"), row: r(".rd-ses-row"), full: !!document.querySelector(".rd-pane.is-full"), chatShown: !!document.querySelector(".rd-ses-col")?.getClientRects().length, winW: innerWidth, scrollWidth: se.scrollWidth, clientWidth: se.clientWidth, scrolledX: scrolled,
        cover: !!document.querySelector(".rd-pane-cover, .rd-bstage-cover"),
        overlay: (() => { const st = document.querySelector(".rd-pane-web, .rd-bstage"); if (!st) return null; const b = st.getBoundingClientRect();
          const sel = "[role=menu],[role=dialog],[role=tooltip],[role=status].rd-toast,.rd-pop,.rd-tt,.rd-lbox,.rd-livefs,.rd-doc-over";
          return [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return !st.contains(e) && r.width > 0 && r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom && cs.visibility !== "hidden" && +cs.opacity > 0.05; }).length > 0; })(), menu: !!document.querySelector("[role=menu]"), dark: document.body.classList.contains("rd-dark") };
    })()`);
    const row = { name, view: t ? b : null, ...geo };
    console.log(JSON.stringify(row));
    return row;
  }


  const assert = (ok, msg) => (ok ? console.log("ok  ", msg) : (failures.push(msg), console.log("FAIL", msg)));
  const failures = [];
  const near = (a, b) => Math.abs(a - b) <= 1;
  const key = (keyCode, modifiers = []) => {
    page.webContents.focus();
    page.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    page.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  };
  const paneSaved = () => js(`JSON.parse(localStorage.getItem(${JSON.stringify("jeff-pane:" + SID)}) ?? "null")`);
  const stageRect = () => js(`(() => { const q = document.querySelector(".rd-pane-web")?.getBoundingClientRect(); return q ? { x: Math.round(q.left), y: Math.round(q.top), width: Math.round(q.width), height: Math.round(q.height) } : null; })()`);
  // The view's box against the page area (Desktop size: the whole stage), and nothing wider than the window.
  function checkGeo(row, label, edge) {
    const v = row.view;
    assert(!!v, `${label}: tab visible`);
    if (!v || !row.stage) return;
    assert(near(v.x, row.stage.left) && near(v.x + v.width, row.stage.right), `${label}: view on the page area (${v.x}..${v.x + v.width} vs ${row.stage.left}..${row.stage.right})`);
    assert(row.scrollWidth <= row.clientWidth && row.scrolledX.length === 0, `${label}: no horizontal overflow (${row.scrollWidth}/${row.clientWidth}, scrolled ${row.scrolledX.join(",") || "none"})`);
    if (edge === "area") assert(near(v.x, row.area.left) && near(v.x + v.width, row.area.right), `${label}: view flush with the content area (${v.x}..${v.x + v.width} vs ${row.area.left}..${row.area.right})`);
    if (edge === "window") assert(v.x === 0 && near(v.x + v.width, row.winW), `${label}: view flush with the window (${v.x}..${v.x + v.width} of ${row.winW})`);
  }
  // Toggles with the real key and measures when the view got its new box: one report, right after the key.
  async function toggle(label, how = "key") {
    const n = sent.length;
    const t0 = Date.now();
    if (how === "key") key("Enter", ["meta", "shift"]);
    else page.webContents.send("shell:key", "pane-full");
    await wait(400);
    const after = sent.slice(n).filter((s) => s.b);
    const want = await stageRect();
    const first = after[0];
    const ms = first ? first.at - t0 : -1;
    console.log(JSON.stringify({ toggle: label, how, reports: after.length, firstMs: ms, first: first?.b, want }));
    assert(!!first && JSON.stringify(first.b) === JSON.stringify(want), `${label}: the first bounds report after the switch is already the new box`);
  }

  const rows = [];
  await page.webContents.loadURL(APP_URL + "/?shell=mac");
  for (const theme of THEMES) {
    for (const [w, h] of SIZES) {
      // Alex's main view: collapsed rail on the left, Fokusmodus off, the session's browser pane open on the test page.
      await js(`(async () => {
        localStorage.setItem("jeff.nav", "left"); localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.focus", "0"); localStorage.setItem("jeff.focus.hinted", "1");
        localStorage.removeItem("jeff-pane-chat");
        localStorage.setItem(${JSON.stringify("jeff-pane:" + SID)}, JSON.stringify({ show: "browser", url: ${JSON.stringify(TAB)}, term: false, doc: null, btw: null, vp: "desktop" }));
        const d = await new Promise((res) => { const r = indexedDB.open("jeff-app", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); });
        const look = { dark: ${theme === "dark"} };
        const all = {}; for (const k of ["global", "jeff", "immoautomation", "archisell", "privat", "mosesgdev"]) all[k] = look;
        await new Promise((res) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").put(JSON.stringify(all), "settings"); t.oncomplete = res; });
      })()`);
      win.setContentSize(w, h);
      fit();
      await page.webContents.loadURL(APP_URL + `/?shell=mac&r=${Date.now()}#` + encodeURIComponent("session:" + SID));
      await wait(6000);
      const tag = `${w}-${theme}`;
      const normal = await shot(`${tag}-1-normal`);
      rows.push(normal);
      checkGeo(normal, `${tag} normal`);
      assert(normal.chatShown && !normal.full, `${tag} normal: chat shown`);
      // A half-written message in the composer: it must survive the switch both ways.
      await js(`(() => { const t = document.querySelector(".rd-scomp textarea"); if (!t) return; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(t, "Entwurf bleibt"); t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await toggle(`${tag} on`);
      const full = await shot(`${tag}-2-vollbild`);
      rows.push(full);
      assert(full.full && !full.chatShown, `${tag} vollbild: chat hidden`);
      checkGeo(full, `${tag} vollbild`, "area");
      assert((await paneSaved())?.full === true, `${tag} vollbild: kept for the session`);
      // Fokusmodus on top: only the browser is left.
      page.webContents.send("shell:key", "focus");
      await wait(900);
      const both = await shot(`${tag}-3-vollbild-fokus`);
      rows.push(both);
      checkGeo(both, `${tag} vollbild+fokus`, "window");
      page.webContents.send("shell:key", "focus");
      await wait(900);
      if (w === SIZES[0][0]) {
        // Reload: Vollbild comes back with the session.
        await page.webContents.loadURL(APP_URL + `/?shell=mac&r=${Date.now()}#` + encodeURIComponent("session:" + SID));
        await wait(6000);
        const back = await shot(`${tag}-4-nach-reload`);
        assert(back.full && !back.chatShown, `${tag} reload: Vollbild still on`);
        checkGeo(back, `${tag} reload`, "area");
        // The menu's way (shell:key from the accelerator) switches too.
        await toggle(`${tag} off via menu`, "menu");
        await toggle(`${tag} on via menu`, "menu");
        await js(`(() => { const t = document.querySelector(".rd-scomp textarea"); if (!t) return; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(t, "Entwurf bleibt"); t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      }
      await toggle(`${tag} off`);
      const off = await shot(`${tag}-5-zurueck`);
      checkGeo(off, `${tag} zurück`);
      assert(off.chatShown && !off.full, `${tag} zurück: chat shown again`);
      const draft = await js(`document.querySelector(".rd-scomp textarea")?.value ?? null`);
      assert(draft === "Entwurf bleibt", `${tag}: composer kept its text (${JSON.stringify(draft)})`);
      // Esc: Vollbild first, then the pane. Focus on the page body.
      await toggle(`${tag} on again`);
      await js(`document.activeElement?.blur()`);
      key("Escape");
      await wait(500);
      let g = await js(`({ full: !!document.querySelector(".rd-pane.is-full"), pane: !!document.querySelector(".rd-pane"), ses: !!document.querySelector(".rd-ses-row") })`);
      assert(!g.full && g.pane, `${tag} Esc 1: Vollbild ends, pane stays`);
      key("Escape");
      await wait(500);
      g = await js(`({ full: !!document.querySelector(".rd-pane.is-full"), pane: !!document.querySelector(".rd-pane"), ses: !!document.querySelector(".rd-ses-row") })`);
      assert(!g.pane && g.ses, `${tag} Esc 2: pane closes, session stays`);
      // Without a pane the key does nothing.
      key("Enter", ["meta", "shift"]);
      await wait(300);
      g = await js(`({ full: !!document.querySelector(".rd-pane.is-full"), pane: !!document.querySelector(".rd-pane") })`);
      assert(!g.full && !g.pane, `${tag}: ⌘⇧↩ without a pane does nothing`);
    }
  }
  fs.writeFileSync(path.join(OUT, "geometry.json"), JSON.stringify(rows, null, 2));
  srv.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL OK");
  app.exit(failures.length ? 1 : 0);
}).catch((e) => fail(e?.stack ?? e));
