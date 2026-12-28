// A stand-in for the Jeff server, for tests of the whole Mac app (widget-session.e2e.cjs): the built web app and one
// made-up session whose answer holds an HTML widget. Nothing real behind it: no Hermes, no Buzz, no mail; every write
// is answered with {} and only counted. It can go away and come back on the same port (a deploy).
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { WebSocketServer } = require("ws");

const NATIVE = "widget-demo-0001";
const SID = "hermes~" + NATIVE;
const FILE = "/Users/demo/projects/muster/varianten.html";
const DOC = "/Users/demo/projects/muster/bericht.html";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

/** A PNG of `w`×`h` with a gradient and noise (so it does not shrink), as a data: URL. */
function png(w, h, seed) {
  const crc = (b) => zlib.crc32(b) >>> 0;
  const chunk = (t, d) => {
    const body = Buffer.concat([Buffer.from(t), d]);
    const len = Buffer.alloc(4);
    const sum = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let r = seed * 7919 + 1;
  for (let y = 0, i = 0; y < h; y++) {
    raw[i++] = 0;
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) (r = (r * 1103515245 + 12345) & 0x7fffffff), (raw[i++] = 70 + ((seed * 37 * (c + 1)) % 110) + ((x + y) >> 2) + ((r >> 16) & 31));
  }
  return "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

const NAMES = ["Fassade", "Eingang", "Küche", "Bad", "Wohnen", "Garten", "Balkon", "Keller", "Dach", "Garage", "Lageplan"];
/** About 200 KB: eleven data: pictures and buttons that switch what shows. `v` changes its headline (a rewritten file). */
const widget = (v = 1, cdn = false) => `<!doctype html><html><head><meta charset="utf-8"><title>Varianten</title><style>
.bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
button{font:inherit;font-size:13px;min-height:32px;color:var(--foreground);background:var(--card);border:1px solid var(--border);border-radius:8px;padding:5px 12px;cursor:pointer}
button[aria-pressed=true]{background:var(--accent);color:var(--card);border-color:var(--accent)}
.g{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.g.big{grid-template-columns:repeat(2,1fr)}
figure{margin:0}img{display:block;width:100%;border-radius:8px}figcaption{font-size:12px;color:var(--muted-foreground);padding-top:4px}
.plain figcaption{display:none}h3{font-size:14px;font-weight:600;margin:0 0 10px}[hidden]{display:none}
</style></head><body><h3>Bilder je Variante · Stand ${v}</h3>
<div class="bar"><button data-set="alle" aria-pressed="true">Alle</button><button data-set="innen" aria-pressed="false">Innen</button><button data-set="aussen" aria-pressed="false">Außen</button><button data-t="big" aria-pressed="false">Groß</button><button data-t="plain" aria-pressed="false">Ohne Titel</button></div>
<div class="g" id="g">${NAMES.map((n, i) => `<figure data-k="${i > 1 && i < 5 ? "innen" : "aussen"}"><img alt="${n}" src="${png(84, 66, i + 1)}"><figcaption>${n}</figcaption></figure>`).join("")}</div>
<script>window.loadedAt=Math.random();
document.querySelectorAll("[data-set]").forEach(function(b){b.onclick=function(){document.querySelectorAll("[data-set]").forEach(function(x){x.setAttribute("aria-pressed",x===b)});document.querySelectorAll("figure").forEach(function(f){f.hidden=b.dataset.set!=="alle"&&f.dataset.k!==b.dataset.set})}});
document.querySelectorAll("[data-t]").forEach(function(b){b.onclick=function(){b.setAttribute("aria-pressed",g.classList.toggle(b.dataset.t))}});
</script>${cdn ? `<script src="https://cdn.jsdelivr.net/npm/muster.js"></script>` : ""}</body></html>`;

/** `dist`: the built web app. start() listens (the same port again after stop()), stop() cuts everything off. */
function stubJeff(dist) {
  const now = Date.now();
  const session = (native, title) => ({ id: "hermes~" + native, harness: "hermes", native, profile: "default", area: "muster", project: null, title, titleSource: "user", state: "done", stateAt: now - 60_000, createdAt: now - 3_600_000, updatedAt: now - 60_000, item: null, buzz: null, preview: "Varianten" });
  const sessions = [session(NATIVE, "Varianten für das Exposé"), session("widget-demo-0002", "Andere Session")];
  const answer = `Hier sind die Bilder je Variante:\n::preview{file="${FILE}"}\nSag mir, welche ins Exposé soll.`;
  const history = (native) => [
    { role: "user", content: "Zeig mir die Bilder der drei Varianten nebeneinander.", timestamp: (now - 3_500_000) / 1000 },
    { role: "assistant", content: native === NATIVE ? answer : `Der Bericht:\nMEDIA:${DOC}`, timestamp: (now - 3_400_000) / 1000 },
  ];
  const mails = ["Angebot", "Termin"].map((subject, i) => ({ box: "box", id: "t" + i, subject, last_at: now - i * 60_000, last_from: "Erika Muster", last_addr: "erika@example.com", snippet: "Hallo Alex", area: "muster", msg_count: 1, unread: 0, starred: 0, in_inbox: 1, has_attach: 0, labels: "[]", last_is_me: 0 }));
  const html = (res, body) => (res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }), res.end(body));
  const s = { port: 0, version: 1, pages: 0, writes: [], slow: 0, cdn: false, missing: false, sockets: new Set(), gw: new Set(), server: null };
  const get = {
    "/api/config": () => ({ user: { name: "Alex" }, agent: { name: "Jeff", avatar: "/brand/jeff.png" }, areas: [{ id: "muster", label: "Muster" }] }),
    "/api/mail/status": () => [{ id: "box", label: "Muster", email: "alex@example.com", area: "muster", mode: "live", ready: true, error: null, counts: { inbox: 2, unread: 0 } }],
    "/api/mail/threads": () => mails,
    "/api/mail/eingang": () => ({ items: [], quiet: 0 }),
    "/api/build": () => ({ build: "stub" }),
    "/api/sessions": () => ({ sessions, harnesses: [{ id: "hermes", label: "Hermes", online: true }] }),
  };
  function onReq(req, res) {
    const u = new URL(req.url, "http://x");
    const json = (code, v) => (res.writeHead(code, { "Content-Type": "application/json" }), res.end(JSON.stringify(v)));
    if (req.method !== "GET") return s.writes.push(req.method + " " + u.pathname), req.resume(), json(200, {});
    if (u.pathname === "/api/live") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      for (const e of [{ t: "hello", build: "stub" }, { t: "session.list", ...get["/api/sessions"]() }]) res.write(`data: ${JSON.stringify(e)}\n\n`);
      return;
    }
    if (u.pathname === "/api/media" && u.searchParams.get("path") === FILE)
      return void setTimeout(() => (s.missing ? json(404, { error: "not found" }) : html(res, widget(s.version, s.cdn))), s.slow);
    // A document and a mail whose picture never arrives: their frames keep loading.
    if (u.pathname === "/hang") return;
    if (u.pathname === "/api/media" && u.searchParams.get("path") === DOC) return html(res, `<h1>Bericht</h1><img src="/hang">`);
    if (u.pathname.startsWith("/api/mail/box/html/")) return html(res, `<p>Hallo Alex</p><img src="/hang">`);
    if (u.pathname.startsWith("/api/mail/box/thread/")) return json(200, { thread: mails[0], messages: [{ id: "m-" + u.pathname.split("/").pop(), at: now, from_name: "Erika Muster", from_addr: "erika@example.com", to_addrs: "", cc_addrs: "", reply_to: null, subject: "Angebot", body_text: "Hallo Alex", labels: "[]", is_me: 0, auto: 0, has_html: 1, attachments: [] }], jeff: { working: [] } });
    if (get[u.pathname]) return json(200, get[u.pathname]());
    if (u.pathname.startsWith("/api/")) return json(404, { error: "not found" });
    let f = path.join(dist, path.normalize(u.pathname));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) (f = path.join(dist, "index.html")), s.pages++;
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] ?? "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  }
  s.start = () =>
    new Promise((ok, no) => {
      const srv = (s.server = http.createServer(onReq));
      const wss = new WebSocketServer({ noServer: true });
      srv.on("connection", (c) => (s.sockets.add(c), c.on("close", () => s.sockets.delete(c))));
      srv.on("upgrade", (req, sock, head) => {
        if (!req.url.startsWith("/api/gw")) return sock.destroy();
        wss.handleUpgrade(req, sock, head, (ws) => {
          s.gw.add(ws);
          ws.on("close", () => s.gw.delete(ws));
          ws.on("message", (m) => {
            const f = JSON.parse(String(m));
            const native = f.params?.session_id;
            ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, result: f.method === "session.resume" ? { session_id: "rt-" + native, messages: history(native) } : {} }));
          });
        });
      });
      srv.on("error", no);
      srv.listen(s.port, "127.0.0.1", () => ((s.port = srv.address().port), ok(`http://127.0.0.1:${s.port}`)));
    });
  s.stop = () => {
    const done = new Promise((r) => s.server.close(r));
    for (const c of s.sockets) c.destroy();
    return done;
  };
  /** A whole turn of the session, as the gateway tells it: afterwards the widget reads its file again. */
  s.turn = (text) => {
    for (const [type, payload] of [["message.start", {}], ["message.delta", { text }], ["message.complete", { text }]])
      for (const ws of s.gw) ws.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: "rt-" + NATIVE, payload } }));
  };
  return s;
}

module.exports = { stubJeff, widget, SID, OTHER: "hermes~widget-demo-0002", FILE };
