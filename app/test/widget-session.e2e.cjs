// A session with a widget (::preview) stays open (Alex, 28 Dec: after about three seconds he was thrown out of the
// session and the widget was gone). The real main.cjs and the built web app against a stand-in server (stub-jeff.cjs),
// in an invisible window (ghost-main.cjs). Needs `pnpm build` first.
//   app/node_modules/.bin/electron app/test/widget-session.e2e.cjs          → exit 0 = pass
// An older state on purpose: JEFF_MAIN_SRC=<folder with main.cjs and its siblings>, JEFF_DIST=<built web app>.
// JEFF_SHOTS=<folder>: pictures of the session, light and dark, 1440 and 955px. JEFF_ONLY=<regex>: only these checks.
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { stubJeff, SID, OTHER } = require("./stub-jeff.cjs");
const { ghostMain } = require("./ghost-main.cjs");

const DIST = path.resolve(process.env.JEFF_DIST ?? path.join(__dirname, "../../web/dist"));
const SHOTS = process.env.JEFF_SHOTS;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** The app writes the view of a session in a Bereich like this, whatever link led there. */
const HASH = "#" + encodeURIComponent("bereich:muster|" + SID);

async function until(what, fn, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
  }
  throw new Error("nicht eingetreten: " + what);
}
const same = (a, b, what) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} statt ${JSON.stringify(b)}`);
};

(async () => {
  const jeff = stubJeff(DIST);
  const url = await jeff.start();
  const g = ghostMain({ url, hash: "session:" + SID, ...(process.env.JEFF_MAIN_SRC ? { src: path.resolve(process.env.JEFF_MAIN_SRC) } : {}) });
  const wc = await until("Fenster", () => g.page());
  /** Failed or aborted loads of any frame; document loads of the app page. */
  const fails = [];
  let seen = []; // those of the check before
  let docs = 0;
  const events = ["did-fail-load", "did-fail-provisional-load"];
  for (const ev of events) wc.on(ev, (_e, code, _d, u, main) => fails.push(`${ev} ${code} ${main ? "main" : "frame"} ${u.slice(0, 60)}`));
  wc.on("did-navigate", () => docs++);
  const js = (code) => wc.executeJavaScript(code);
  const hash = () => js("location.hash");
  const height = () => js(`document.querySelector(".rd-wdg:has(iframe)")?.getBoundingClientRect().height ?? 0`);
  const frame = () => wc.mainFrame.frames.find((f) => f.url === "about:srcdoc");
  const inFrame = (code) => frame().executeJavaScript(code);
  const ready = () => until("Widget in der Session", async () => (await hash()) === HASH && (await height()) > 160 && (await inFrame("!!window.loadedAt")), 25_000);
  /** Nothing moves the session for `ms`: same hash, the widget there, no new document, no failed load. */
  const stays = async (ms, shown = true) => {
    const at = [docs, jeff.pages];
    for (const end = Date.now() + ms; Date.now() < end; await wait(250)) {
      same(await hash(), HASH, "Hash");
      same([docs, jeff.pages], at, "Seite neu geladen");
    }
    const h = await height();
    if (shown && h <= 160) throw new Error(`Widget ${h}px hoch`);
  };
  const theme = async (dark) => {
    await js(`dispatchEvent(new KeyboardEvent("keydown",{key:",",metaKey:true}))`);
    await until("Aussehen", () => js(`(() => { const b=[...document.querySelectorAll("button,[role=radio]")].find((x)=>x.textContent.trim()===${JSON.stringify(dark ? "Dunkel" : "Hell")}); b?.click(); return !!b })()`));
    await until("Farbschema", () => js(`!!document.querySelector(".rd-wdg").closest(".rd.dark")===${dark}`));
    await js(`dispatchEvent(new KeyboardEvent("keydown",{key:",",metaKey:true}))`);
    await wait(400);
  };

  let red = 0;
  const only = process.env.JEFF_ONLY ? new RegExp(process.env.JEFF_ONLY) : null;
  const check = async (name, fn) => {
    if (only && !only.test(name)) return;
    seen = fails.splice(0);
    try {
      await fn();
      console.log("ok  ", name);
    } catch (e) {
      if (!jeff.server.listening) await jeff.start();
      red++;
      console.log("ROT ", name, "·", e.message, fails.length ? "· " + fails.slice(0, 4).join(" | ") : "");
    }
  };
  if (process.env.JEFF_TRACE) setInterval(async () => console.log(frame() && (await inFrame("JSON.stringify([document.readyState,!!window.loadedAt,document.body&&document.body.scrollHeight,innerWidth,innerHeight,document.visibilityState])").catch(String)), "·", docs, await hash().catch(String), await height().catch(String), wc.mainFrame.frames.map((f) => f.url), await js("document.body.innerText.slice(0,300).replace(/\\n/g,' ')").catch(String)), 1000);
  const back = () => js(`location.hash=${JSON.stringify(HASH)}`).catch(() => {}).then(ready);

  await check("0 Navbar oben", async () => {
    await until("Seite", () => js("!!document.querySelector('.tb, .rd-rail')"));
    await js(`localStorage.setItem("jeff.nav","top")`);
    wc.reload();
    await wait(300);
    await until("Navbar", () => js("!!document.querySelector('header.tb') && !document.querySelector('.rd-rail')"));
  });
  await check("1 Session mit Widget 10 s offen: sie bleibt", async () => {
    await js(`location.hash=${JSON.stringify(HASH)}`);
    await until("Widget-Rahmen", () => js(`!!document.querySelector(".rd-wdg iframe")`));
    await stays(10_000, false);
  });
  await check("1b das Widget ist zu sehen, kein Ladevorgang wurde abgebrochen", async () => {
    const failed = [...seen];
    await back();
    await stays(1000);
    same([...failed, ...fails], [], "abgebrochene Ladevorgänge");
  });
  await check("2 alle Knöpfe im Widget", async () => {
    await back();
    const states = await inFrame(`(() => { const out=[]; const n=()=>[...document.querySelectorAll("figure")].filter((f)=>!f.hidden).length;
      for (const s of ["innen","aussen","alle"]) { document.querySelector('[data-set='+s+']').click(); out.push(n()); }
      for (const t of ["big","plain"]) { const b=document.querySelector('[data-t='+t+']'); b.click(); out.push(g.classList.contains(t)&&b.getAttribute("aria-pressed")); b.click(); out.push(!g.classList.contains(t)); }
      out.push([...document.images].every((i)=>i.complete&&i.naturalWidth===84)&&document.images.length); return out })()`);
    same(states, [3, 8, 11, "true", true, "true", true, 11], "Zustände");
  });
  await check("3 Themenwechsel lädt das Widget nicht neu", async () => {
    await back();
    const id = await inFrame("window.loadedAt");
    const ink = () => inFrame(`getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim()+getComputedStyle(document.documentElement).colorScheme`);
    await theme(false);
    const light = await ink();
    await theme(true);
    const dark = await ink();
    if (light === dark) throw new Error("Farben kamen nicht an: " + dark);
    await theme(false);
    same(await ink(), light, "zurück auf hell");
    same(await inFrame("window.loadedAt"), id, "Dokument");
    await stays(4000);
    same(fails, [], "abgebrochene Ladevorgänge");
  });
  await check("4 Epoche (Datei neu nach einem Turn), Sessionwechsel hin und zurück", async () => {
    await back();
    const first = await inFrame("window.loadedAt");
    jeff.turn("Ohne Änderung.");
    await wait(800);
    same(await inFrame("window.loadedAt"), first, "gleiche Datei, gleiches Dokument");
    jeff.version = 2;
    jeff.turn("Stand 2 liegt da.");
    await until("neuer Stand", () => inFrame(`document.querySelector("h3").textContent.includes("Stand 2")`));
    for (let i = 0; i < 4; i++) {
      await js(`location.hash=${JSON.stringify("#" + encodeURIComponent("bereich:muster|" + OTHER))}`);
      await wait(i * 120);
      await js(`location.hash=${JSON.stringify(HASH)}`);
      await wait(i * 120);
    }
    await ready();
    await stays(4000);
    same(fails, [], "abgebrochene Ladevorgänge");
  });
  await check("4b Datei neu, während das Widget noch auf ein Script vom CDN wartet", async () => {
    let go = null;
    wc.session.webRequest.onBeforeRequest({ urls: ["https://cdn.jsdelivr.net/*"] }, (_d, cb) => (go = () => cb({ cancel: true })));
    await js(`location.hash=${JSON.stringify("#" + encodeURIComponent("bereich:muster|" + OTHER))}`);
    await wait(300);
    Object.assign(jeff, { version: 3, cdn: true });
    await js(`location.hash=${JSON.stringify(HASH)}`);
    await until("Script angefragt", () => go);
    Object.assign(jeff, { version: 4, cdn: false });
    jeff.turn("Stand 4 liegt da.");
    await wait(1000);
    same(fails, [], "abgebrochene Ladevorgänge");
    go();
    await until("neuer Stand", () => inFrame(`document.querySelector("h3").textContent.includes("Stand 4")`));
    wc.session.webRequest.onBeforeRequest(null);
    await stays(4000);
    same(fails, [], "abgebrochene Ladevorgänge");
  });
  await check("4c Mail mit hängendem Bild: andere Mail, andere Ansicht", async () => {
    await js(`location.hash="#mail"`);
    const rows = () => js(`document.querySelectorAll(".mo-from").length`);
    await until("Mails", rows);
    for (const i of [0, 1, 0]) {
      await js(`document.querySelectorAll(".mo-from")[${i}].click()`);
      await until("Mail offen", () => js(`!!document.querySelector("iframe.mframe")?.contentDocument?.querySelector("img")`));
      await wait(300);
    }
    await js(`location.hash="#eingang"`);
    await wait(4000);
    same(await hash(), "#eingang", "Hash");
    same(fails, [], "abgebrochene Ladevorgänge");
  });
  await check("4d HTML-Dokument mit hängendem Bild: Quelltext und schließen", async () => {
    const other = "#" + encodeURIComponent("bereich:muster|" + OTHER);
    await js(`location.hash=${JSON.stringify(other)}`);
    await until("Datei", () => js(`(document.querySelector(".rd-mfile-open")?.click(), !!document.querySelector("iframe.rd-doc-html"))`));
    await wait(500);
    const click = (label) => js(`[...document.querySelectorAll(".rd-doc button, .rd-doc [role=radio], .rd-doc [role=tab]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim().startsWith(${JSON.stringify(label)})).click()`);
    await click("Quelltext");
    await wait(300);
    if (await js(`!!document.querySelector(".rd-doc iframe") || !document.querySelector(".rd-doc-pre")`)) throw new Error("Quelltext nicht zu sehen");
    await click("Vorschau");
    await until("Vorschau", () => js(`!!document.querySelector(".rd-doc iframe")`));
    await wait(300);
    await click("Schließen");
    await wait(4000);
    same(await hash(), other, "Hash");
    same(fails, [], "abgebrochene Ladevorgänge");
  });
  // (the mail frames that still wait for their picture are gone with the page)
  wc.reload();
  await wait(1000);
  await check("5 ein abgebrochener iframe wirft niemanden hinaus (altes Widget)", async () => {
    await back();
    await js(`(() => { const f=document.createElement("iframe"); f.srcdoc="<p>a<img src=/hang>"; f.id="twice"; f.style.position="fixed"; document.body.append(f); setTimeout(() => f.setAttribute("srcdoc","<p>b"), 300); })()`);
    await wait(1000);
    if (!fails.some((f) => f.includes("-3 frame"))) throw new Error("kein Abbruch ausgelöst, der Test prüft nichts");
    await stays(5000);
    await js(`document.getElementById("twice")?.remove()`);
  });
  await check("6 Server fort (Deploy) und wieder da: dieselbe Session", async () => {
    await back();
    await jeff.stop();
    await js("location.reload()").catch(() => {});
    await wait(7500);
    if (!fails.some((f) => f.includes("main"))) throw new Error("kein Ladefehler, der Test prüft nichts");
    const n = fails.filter((f) => f.startsWith("did-fail-load") && f.includes("main")).length;
    await jeff.start();
    await ready();
    await stays(4500);
    if (n > 4) throw new Error(`${n} Ladeversuche in 7,5 s (doppelte Timer)`);
  });
  await check("7 Renderer-Absturz: dieselbe Session", async () => {
    await back();
    wc.forcefullyCrashRenderer();
    await wait(300);
    await ready();
    await stays(4500);
  });
  await check("8 Absturz, während der Server fort ist, nach einem Wechsel der Ansicht", async () => {
    await js(`location.hash="#eingang"`);
    await wait(300);
    await back();
    await jeff.stop();
    wc.forcefullyCrashRenderer();
    await wait(5000);
    await jeff.start();
    await ready();
    await stays(4500);
  });
  await check("9 Datei nicht erreichbar, dann ist der Server wieder da: das Widget kommt von selbst", async () => {
    jeff.missing = true;
    wc.reload();
    await until("Zeile statt Widget", () => js(`document.querySelector(".rd-wdg-bad")?.textContent.includes("nicht erreichbar")`));
    jeff.missing = false;
    await jeff.stop();
    await jeff.start();
    await ready();
  });
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const w of [1440, 955])
      for (const dark of [false, true]) {
        g.wins[0].setContentSize(w, 860);
        await back();
        await theme(dark);
        await wait(900);
        same(await js("[!!document.querySelector('header.tb'), !!document.querySelector('.rd-rail'), innerWidth]"), [true, false, w], "Navbar oben, keine Rail, Breite");
        const f = path.join(SHOTS, `widget-${dark ? "dunkel" : "hell"}-${w}.png`);
        fs.writeFileSync(f, (await wc.capturePage()).toPNG());
        console.log("Bild", f);
      }
  }
  console.log(red ? `FAIL ${red} rot` : "PASS widget-session");
  app.exit(red ? 1 : 0);
})().catch((e) => (console.error("FAIL", e?.stack ?? e), app.exit(1)));
