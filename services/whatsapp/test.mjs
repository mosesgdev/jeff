// node --test test.mjs
// Boots the service in --fake mode on an ephemeral port with a throwaway WA_DATA and checks the HTTP + SSE contract
// server/wab.ts and web/src/wab.ts rely on; then the Baileys message mapping and ingestion without a socket.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ANNA = "4915112345678@s.whatsapp.net";
const BEN = "4915198765432@s.whatsapp.net";
const GROUP = "120363000000000001@g.us";

let proc;
let data;
let sendDir;
let base;
let token;
let logs = "";

before(async () => {
  data = mkdtempSync(join(tmpdir(), "jeff-wa-test-"));
  sendDir = mkdtempSync(join(tmpdir(), "jeff-wa-send-"));
  proc = spawn(process.execPath, ["index.ts", "--fake"], {
    cwd: here,
    env: { ...process.env, WA_DATA: data, WA_PORT: "0", WA_HOST: "127.0.0.1", WA_SEND_DIRS: sendDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  base = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("service did not start:\n" + logs)), 20_000);
    const onData = (c) => {
      logs += c;
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(logs);
      if (m) (clearTimeout(t), resolve(m[1]));
    };
    proc.stderr.on("data", onData);
    proc.stdout.on("data", onData);
    proc.on("exit", (code) => reject(new Error(`service exited early (${code}):\n${logs}`)));
  });
  token = readFileSync(join(data, "token"), "utf8").trim();
});

after(async () => {
  if (proc && proc.exitCode === null) {
    const exited = new Promise((r) => proc.once("exit", r));
    proc.kill("SIGTERM");
    await exited;
  }
  if (data) rmSync(data, { recursive: true, force: true });
  if (sendDir) rmSync(sendDir, { recursive: true, force: true });
});

async function api(path, { method = "GET", body, headers = {}, auth = true, raw } = {}) {
  const h = { ...headers };
  if (auth) h.Authorization = `Bearer ${token}`;
  let payload = raw;
  if (body !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers: h, body: payload });
  const type = res.headers.get("content-type") ?? "";
  const j = type.includes("json") ? await res.json() : undefined;
  return { status: res.status, json: j, res };
}
const get = (p) => api(p);
const post = (p, body) => api(p, { method: "POST", body });

/** One SSE connection to /events; `waitFor` resolves with the first matching event at or after `from`. */
async function openEvents() {
  const ac = new AbortController();
  const res = await fetch(base + "/events", { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const seen = [];
  const waiters = new Set();
  (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = block.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        const ev = JSON.parse(line.slice(6));
        seen.push(ev);
        for (const w of [...waiters]) w();
      }
    }
  })().catch(() => {});
  return {
    seen,
    mark: () => seen.length,
    waitFor(pred, from = 0, ms = 4000) {
      return new Promise((resolve, reject) => {
        const look = () => seen.slice(from).find(pred);
        const t = setTimeout(() => (waiters.delete(check), reject(new Error("no matching event; saw " + JSON.stringify(seen.slice(from))))), ms);
        const check = () => {
          const ev = look();
          if (ev) (clearTimeout(t), waiters.delete(check), resolve(ev));
        };
        waiters.add(check);
        check();
      });
    },
    close: () => ac.abort(),
  };
}

const msgIn = async (chat, id) => (await get(`/messages?id=${encodeURIComponent(chat)}&limit=200`)).json.messages.find((m) => m.id === id);
const chatIn = async (id) => (await get("/chats")).json.chats.find((c) => c.id === id);

describe("state dir and auth", () => {
  test("state dir 0700, token 32 random bytes as hex 0600, wa.db created", () => {
    assert.equal(statSync(data).mode & 0o777, 0o700);
    assert.equal(statSync(join(data, "auth")).mode & 0o777, 0o700);
    assert.match(readFileSync(join(data, "token"), "utf8").trim(), /^[0-9a-f]{64}$/);
    assert.equal(statSync(join(data, "token")).mode & 0o777, 0o600);
    assert.ok(existsSync(join(data, "wa.db")));
    for (const d of ["media", "avatars", "uploads"]) assert.ok(existsSync(join(data, d)), d);
  });

  test("401 without a token, with a wrong token and with the wrong scheme, on every kind of route", async () => {
    const routes = [
      ["GET", "/health"],
      ["GET", "/chats"],
      ["GET", `/messages?id=${ANNA}`],
      ["GET", "/search?q=a"],
      ["GET", `/members?id=${GROUP}`],
      ["GET", `/avatar?id=${ANNA}`],
      ["GET", "/media?id=FAKEB1"],
      ["GET", "/events"],
      ["POST", "/upload"],
      ["POST", "/send"],
      ["POST", "/react"],
      ["POST", "/edit"],
      ["POST", "/delete"],
      ["POST", "/unread"],
      ["POST", "/seen"],
    ];
    for (const [method, path] of routes) {
      for (const headers of [{}, { Authorization: "Bearer nope" }, { Authorization: "Basic " + token }, { Authorization: token }]) {
        const r = await api(path, { method, headers, auth: false, body: method === "POST" && path !== "/upload" ? {} : undefined });
        assert.equal(r.status, 401, `${method} ${path} with ${JSON.stringify(headers)}`);
        assert.equal(r.json.error, "unauthorized");
      }
    }
  });

  test("unknown routes are 404 JSON (with a token)", async () => {
    const r = await get("/nope");
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "not found");
  });
});

describe("reads", () => {
  test("/health", async () => {
    const { status, json } = await get("/health");
    assert.equal(status, 200);
    assert.equal(json.state, "ready");
    assert.equal(json.ok, true);
    assert.equal(json.mode, "fake");
    assert.equal(json.paired, true);
    assert.ok(json.me.id.endsWith("@s.whatsapp.net"));
    assert.ok(json.chats >= 3 && json.messages >= 10);
  });

  test("/chats has the WabChat shape, newest first, without contact-only entries", async () => {
    const { status, json } = await get("/chats");
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(json).sort(), ["chats", "me"]);
    assert.deepEqual(Object.keys(json.me).sort(), ["id", "name"]);
    for (const c of json.chats) {
      assert.equal(typeof c.id, "string");
      assert.equal(typeof c.name, "string");
      assert.equal(typeof c.group, "boolean");
      assert.equal(typeof c.pinned, "boolean");
      assert.equal(typeof c.unread, "number");
      assert.equal(typeof c.at, "number");
      assert.ok(c.last === null || ["body", "fromMe", "type", "author"].every((k) => k in c.last));
      assert.ok(!c.contactOnly);
    }
    const ats = json.chats.map((c) => c.at);
    assert.deepEqual(ats, [...ats].sort((a, b) => b - a));
    const anna = json.chats.find((c) => c.id === ANNA);
    assert.equal(anna.name, "Anna Beispiel");
    assert.equal(anna.pinned, true);
    assert.equal(anna.unread, 2);
    assert.equal(anna.last.body, "Kannst du bis morgen antworten?");
    assert.equal(anna.last.fromMe, false);
    const group = json.chats.find((c) => c.id === GROUP);
    assert.equal(group.group, true);
    assert.equal(group.name, "Projekt Jeff");
    assert.equal(group.markedUnread, true);
    assert.equal(group.last.fromMe, true);
    assert.equal((await get("/chats?fresh=1")).status, 200);
  });

  test("/messages: chat + messages oldest first, quoted, ack, reactions, media flags", async () => {
    const { status, json } = await get(`/messages?id=${encodeURIComponent(ANNA)}&limit=60`);
    assert.equal(status, 200);
    assert.equal(json.chat.id, ANNA);
    const ids = json.messages.map((m) => m.id);
    assert.deepEqual(ids.slice(0, 4), ["FAKEA1", "FAKEA2", "FAKEA3", "FAKEA4"]);
    const m4 = json.messages[3];
    assert.deepEqual(m4.quoted, { body: "Klar, was gibt's?", author: "You" });
    assert.equal(m4.fromMe, false);
    assert.equal(m4.hasMedia, false);
    assert.equal(m4.authorId, ANNA);
    const m2 = json.messages[1];
    assert.equal(m2.fromMe, true);
    assert.equal(m2.ack, 3);
    for (const m of json.messages) {
      for (const k of ["id", "at", "fromMe", "type", "body", "hasMedia", "filename", "author", "authorId", "quoted"]) assert.ok(k in m, k);
    }

    const g = (await get(`/messages?id=${encodeURIComponent(GROUP)}`)).json;
    const thumbs = g.messages.find((m) => m.id === "FAKEG2");
    assert.equal(thumbs.author, "Chris");
    assert.deepEqual(thumbs.reactions, [{ emoji: "👍", n: 2, mine: true, who: ["Ben Test", "You"] }]);

    const ben = (await get(`/messages?id=${encodeURIComponent(BEN)}`)).json.messages;
    assert.equal(ben.find((m) => m.id === "FAKEB1").type, "image");
    assert.equal(ben.find((m) => m.id === "FAKEB1").hasMedia, true);
    assert.equal(ben.find((m) => m.id === "FAKEB2").type, "ptt");
    assert.equal(ben.find((m) => m.id === "FAKEB3").filename, "plan.pdf");
  });

  test("/messages honours limit (the newest ones) and rejects bad ids", async () => {
    const full = (await get(`/messages?id=${encodeURIComponent(ANNA)}&limit=200`)).json.messages.map((m) => m.id);
    const { json } = await get(`/messages?id=${encodeURIComponent(ANNA)}&limit=2`);
    assert.equal(json.messages.length, 2);
    assert.deepEqual(json.messages.map((m) => m.id), full.slice(-2));
    assert.equal((await get("/messages?id=not-a-jid")).status, 400);
    assert.equal((await get(`/messages?id=${encodeURIComponent("4900000000000@s.whatsapp.net")}`)).status, 404);
  });

  test("/search: by name, by number, contact-only, by message text, empty", async () => {
    const byName = (await get("/search?q=anna")).json.chats;
    assert.equal(byName[0].id, ANNA);
    const contact = (await get("/search?q=clara")).json.chats;
    assert.equal(contact.length, 1);
    assert.equal(contact[0].contactOnly, true);
    assert.equal(contact[0].name, "Clara Kontakt");
    assert.equal(contact[0].last, null);
    const byNumber = (await get("/search?q=" + encodeURIComponent("+49 151 98765432"))).json.chats;
    assert.ok(byNumber.some((c) => c.id === BEN));
    const byText = (await get("/search?q=" + encodeURIComponent("Baustelle"))).json.chats;
    assert.ok(byText.some((c) => c.id === BEN));
    assert.deepEqual((await get("/search?q=zzzzzz-nothing")).json.chats, []);
    assert.deepEqual((await get("/search?q=")).json.chats, []);
  });

  test("/members: group participants, empty for a 1:1 chat", async () => {
    const { status, json } = await get(`/members?id=${encodeURIComponent(GROUP)}`);
    assert.equal(status, 200);
    assert.ok(json.members.length >= 3);
    assert.deepEqual(Object.keys(json.members[0]).sort(), ["admin", "id", "name", "phone"]);
    assert.equal(json.members.find((m) => m.id === ANNA).admin, true);
    assert.deepEqual((await get(`/members?id=${encodeURIComponent(ANNA)}`)).json.members, []);
  });

  test("/avatar: the picture or 404", async () => {
    const ok = await api(`/avatar?id=${encodeURIComponent(ANNA)}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.res.headers.get("content-type"), "image/png");
    assert.equal(ok.res.headers.get("x-content-type-options"), "nosniff");
    assert.ok((await ok.res.arrayBuffer()).byteLength > 20);
    assert.equal((await api(`/avatar?id=${encodeURIComponent(BEN)}`)).status, 404);
    assert.equal((await api("/avatar?id=junk")).status, 404);
  });

  test("/media: sandboxed and nosniff, Range works, PDFs keep the viewer, unknown ids 404", async () => {
    const img = await api("/media?id=FAKEB1");
    assert.equal(img.status, 200);
    assert.equal(img.res.headers.get("content-type"), "image/png");
    assert.equal(img.res.headers.get("content-security-policy"), "sandbox");
    assert.equal(img.res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(img.res.headers.get("content-disposition"), "inline");
    const bytes = Buffer.from(await img.res.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    const part = await api("/media?id=FAKEB1", { headers: { Range: "bytes=0-3" } });
    assert.equal(part.status, 206);
    assert.match(part.res.headers.get("content-range"), /^bytes 0-3\/\d+$/);
    assert.equal((await part.res.arrayBuffer()).byteLength, 4);

    const ptt = await api("/media?id=FAKEB2");
    assert.equal(ptt.status, 200);
    assert.match(ptt.res.headers.get("content-type"), /^audio\/ogg/);
    assert.equal(ptt.res.headers.get("content-security-policy"), "sandbox");

    const pdf = await api("/media?id=FAKEB3");
    assert.equal(pdf.status, 200);
    assert.equal(pdf.res.headers.get("content-type"), "application/pdf");
    assert.match(pdf.res.headers.get("content-disposition"), /filename="plan\.pdf"/);

    assert.equal((await api("/media?id=FAKEA1")).status, 404); // a text message
    assert.equal((await api("/media?id=NOPE")).status, 404);
  });
});

describe("actions", () => {
  test("/send text: stored, chat event, acks follow, unread reset", async () => {
    const ev = await openEvents();
    const from = ev.mark();
    const r = await post("/send", { id: BEN, text: "Hallo Ben" });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.match(r.json.id, /^FAKE[0-9A-F]+$/);
    await ev.waitFor((e) => e.type === "chat" && e.id === BEN, from);
    const m = await msgIn(BEN, r.json.id);
    assert.equal(m.fromMe, true);
    assert.equal(m.body, "Hallo Ben");
    assert.equal(m.type, "chat");
    const acked = await ev.waitFor((e) => e.type === "ack" && e.id === r.json.id && e.ack === 3, from);
    assert.equal(acked.chat, BEN);
    assert.equal((await msgIn(BEN, r.json.id)).ack, 3);
    assert.equal((await chatIn(BEN)).last.body, "Hallo Ben");
    ev.close();
  });

  test("/send quoted + mentions; bad input", async () => {
    const r = await post("/send", { id: GROUP, text: "@4915112345678 ja", quoted: "FAKEG1", mentions: ["4915112345678", ANNA, "junk"] });
    assert.equal(r.status, 200);
    const m = await msgIn(GROUP, r.json.id);
    assert.deepEqual(m.quoted, { body: "Meeting um 10?", author: "Anna Beispiel" });
    assert.equal((await post("/send", { id: BEN, text: "   " })).status, 400);
    assert.equal((await post("/send", { id: "bad", text: "x" })).status, 400);
    // a quote that is gone must not stop the message
    assert.equal((await post("/send", { id: BEN, text: "ohne Zitat", quoted: "GONE" })).status, 200);
    // a broken attachment never degrades to a text-only send
    assert.equal((await post("/send", { id: BEN, text: "x", media: { mimetype: "image/png" } })).status, 400);
  });

  test("/upload streams to disk, /send names it by token, the token is spent afterwards", async () => {
    const payload = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
    const up = await api("/upload?name=gross.bin", { method: "POST", raw: payload, headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(up.status, 200);
    assert.match(up.json.file, /^[0-9a-f]{24}$/);
    assert.equal(up.json.size, payload.length);
    const onDisk = join(data, "uploads", up.json.file);
    assert.equal(statSync(onDisk).size, payload.length);
    assert.equal(statSync(onDisk).mode & 0o777, 0o600);

    const r = await post("/send", { id: ANNA, text: "Die Datei", media: { mimetype: "video/mp4", file: up.json.file, filename: "film.mp4", asDocument: true } });
    assert.equal(r.status, 200);
    const m = await msgIn(ANNA, r.json.id);
    assert.equal(m.type, "document");
    assert.equal(m.hasMedia, true);
    assert.equal(m.filename, "film.mp4");
    assert.equal(m.body, "Die Datei");
    assert.equal(existsSync(onDisk), false);
    // spent: sending it again is refused
    assert.equal((await post("/send", { id: ANNA, text: "", media: { mimetype: "video/mp4", file: up.json.file } })).status, 404);
    assert.equal((await post("/send", { id: ANNA, text: "", media: { mimetype: "video/mp4", file: "../etc/passwd" } })).status, 400);
  });

  test("/send by path: a .bat under WA_SEND_DIRS goes as a document with its own name and the caption", async () => {
    const bat = join(sendDir, "canngo", "CannGo-Update.bat");
    mkdirSync(dirname(bat), { recursive: true });
    writeFileSync(bat, "@echo off\r\necho update\r\n");
    const info = await get(`/file-info?path=${encodeURIComponent(bat)}`);
    assert.equal(info.status, 200);
    assert.equal(info.json.name, "CannGo-Update.bat");
    assert.equal(info.json.mimetype, "application/octet-stream");
    assert.equal(info.json.kind, "document");
    assert.equal(info.json.size, statSync(bat).size);

    const ev = await openEvents();
    const from = ev.mark();
    const r = await post("/send", { id: BEN, text: "Hier das Update", media: { path: bat } });
    assert.equal(r.status, 200);
    const m = await msgIn(BEN, r.json.id);
    assert.equal(m.type, "document");
    assert.equal(m.hasMedia, true);
    assert.equal(m.filename, "CannGo-Update.bat");
    assert.equal(m.body, "Hier das Update");
    await ev.waitFor((e) => e.type === "ack" && e.id === r.json.id && e.ack >= 2, from);
    ev.close();
    assert.ok(existsSync(bat), "a file sent by path stays where it is");

    // a picture by path goes as a picture; a given name wins
    const png = join(sendDir, "bild.png");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
    const p = await post("/send", { id: BEN, text: "", media: { path: png, filename: "Baustelle.png" } });
    assert.equal(p.status, 200);
    assert.deepEqual([(await msgIn(BEN, p.json.id)).type, (await msgIn(BEN, p.json.id)).filename], ["image", "Baustelle.png"]);
  });

  test("/send by path refuses anything outside WA_SEND_DIRS, symlinks out of it, relative paths and folders", async () => {
    const outside = join(data, "token");
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: outside } })).status, 403);
    assert.equal((await get(`/file-info?path=${encodeURIComponent(outside)}`)).status, 403);
    const link = join(sendDir, "token-link");
    symlinkSync(outside, link);
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: link } })).status, 403);
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: `${sendDir}/../${data.split("/").pop()}/token` } })).status, 403);
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: "canngo/CannGo-Update.bat" } })).status, 400);
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: join(sendDir, "canngo") } })).status, 400);
    assert.equal((await post("/send", { id: BEN, text: "x", media: { path: join(sendDir, "nope.bat") } })).status, 404);
  });

  test("/send inline base64 picture", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const r = await post("/send", { id: ANNA, text: "Bild", media: { mimetype: "image/png", data: png, filename: "bild.png" } });
    assert.equal(r.status, 200);
    const m = await msgIn(ANNA, r.json.id);
    assert.equal(m.type, "image");
    assert.equal(m.hasMedia, true);
    assert.equal((await api("/media?id=" + r.json.id)).res.headers.get("content-type"), "image/png");
  });

  test("/react adds, replaces and removes our reaction; unknown message 404", async () => {
    const ev = await openEvents();
    const from = ev.mark();
    assert.equal((await post("/react", { id: "FAKEA3", emoji: "❤️" })).status, 200);
    await ev.waitFor((e) => e.type === "chat" && e.id === ANNA, from);
    assert.deepEqual((await msgIn(ANNA, "FAKEA3")).reactions, [{ emoji: "❤️", n: 1, mine: true, who: ["You"] }]);
    await post("/react", { id: "FAKEA3", emoji: "🙏" });
    assert.deepEqual((await msgIn(ANNA, "FAKEA3")).reactions, [{ emoji: "🙏", n: 1, mine: true, who: ["You"] }]);
    await post("/react", { id: "FAKEA3", emoji: "" });
    assert.equal((await msgIn(ANNA, "FAKEA3")).reactions, undefined);
    assert.equal((await post("/react", { id: "NOPE", emoji: "👍" })).status, 404);
    ev.close();
  });

  test("/edit changes our own text only", async () => {
    const sent = (await post("/send", { id: BEN, text: "Tippfehler" })).json.id;
    const ev = await openEvents();
    const from = ev.mark();
    assert.equal((await post("/edit", { id: sent, text: "Korrigiert" })).status, 200);
    await ev.waitFor((e) => e.type === "chat" && e.id === BEN, from);
    assert.equal((await msgIn(BEN, sent)).body, "Korrigiert");
    assert.equal((await post("/edit", { id: "FAKEA1", text: "fremd" })).status, 403);
    assert.equal((await post("/edit", { id: sent, text: " " })).status, 400);
    assert.equal((await post("/edit", { id: "NOPE", text: "x" })).status, 404);
    ev.close();
  });

  test("/delete revokes our own message only", async () => {
    const sent = (await post("/send", { id: BEN, text: "Falsch gesendet" })).json.id;
    assert.equal((await post("/delete", { id: sent })).status, 200);
    const m = await msgIn(BEN, sent);
    assert.equal(m.type, "revoked");
    assert.equal(m.body, "");
    assert.equal((await post("/delete", { id: "FAKEA1" })).status, 403);
    assert.equal((await post("/react", { id: sent, emoji: "👍" })).status, 400);
  });

  test("/unread keeps a chat open, /seen clears it", async () => {
    const ev = await openEvents();
    let from = ev.mark();
    assert.equal((await post("/unread", { id: BEN })).status, 200);
    await ev.waitFor((e) => e.type === "chat" && e.id === BEN, from);
    assert.equal((await chatIn(BEN)).markedUnread, true);

    // sending into a chat resets its unread count (earlier tests did), so make two messages arrive
    await post("/__fake/incoming", { chat: ANNA, text: "eins" });
    await post("/__fake/incoming", { chat: ANNA, text: "zwei" });
    assert.equal((await chatIn(ANNA)).unread, 2);
    from = ev.mark();
    assert.equal((await post("/seen", { id: ANNA })).status, 200);
    await ev.waitFor((e) => e.type === "chat" && e.id === ANNA, from);
    const anna = await chatIn(ANNA);
    assert.equal(anna.unread, 0);
    assert.equal(anna.markedUnread, false);

    await post("/seen", { id: BEN });
    assert.equal((await chatIn(BEN)).markedUnread, false);
    // nothing unread: no event, no error
    assert.equal((await post("/seen", { id: BEN })).status, 200);
    ev.close();
  });

  test("reading never marks anything read", async () => {
    await post("/__fake/incoming", { chat: ANNA, text: "Neue Nachricht" });
    const before = (await chatIn(ANNA)).unread;
    await get(`/messages?id=${encodeURIComponent(ANNA)}`);
    await get("/chats");
    await get(`/search?q=anna`);
    assert.equal((await chatIn(ANNA)).unread, before);
    assert.ok(before >= 1);
  });
});

describe("live events", () => {
  test("a stream starts with the state, then carries incoming messages", async () => {
    const ev = await openEvents();
    const first = await ev.waitFor(() => true);
    assert.deepEqual(first, { type: "state", state: "ready" });
    const from = ev.mark();
    const r = await post("/__fake/incoming", { chat: GROUP, text: "Live!", author: "4915100000003@s.whatsapp.net" });
    assert.equal(r.status, 200);
    const e = await ev.waitFor((x) => x.type === "chat" && x.id === GROUP, from);
    assert.equal(e.msg, r.json.id);
    const m = await msgIn(GROUP, r.json.id);
    assert.equal(m.author, "Chris");
    assert.equal(m.body, "Live!");
    ev.close();
  });

  test("two clients both get the event", async () => {
    const a = await openEvents();
    const b = await openEvents();
    const fa = a.mark();
    const fb = b.mark();
    await post("/__fake/incoming", { chat: BEN, text: "an alle" });
    await a.waitFor((x) => x.type === "chat" && x.id === BEN, fa);
    await b.waitFor((x) => x.type === "chat" && x.id === BEN, fb);
    a.close();
    b.close();
  });

  test("a state change is pushed and answered as 503 + state by the reads, then recovers", async () => {
    const ev = await openEvents();
    const from = ev.mark();
    await post("/__fake/state", { state: "disconnected" });
    await ev.waitFor((e) => e.type === "state" && e.state === "disconnected", from);
    const chats = await get("/chats");
    assert.equal(chats.status, 503);
    assert.equal(chats.json.state, "disconnected");
    assert.ok(chats.json.error);
    assert.equal((await post("/send", { id: BEN, text: "x" })).status, 503);
    const health = await get("/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.state, "disconnected");

    await post("/__fake/state", { state: "needs_link" });
    const unlinked = await get("/health");
    assert.equal(unlinked.json.state, "needs_link");
    assert.equal(unlinked.json.status, "pending");
    assert.equal(unlinked.json.pending, true);
    assert.equal(unlinked.json.paired, false);
    assert.equal((await get("/chats")).json.state, "needs_link");

    const f2 = ev.mark();
    await post("/__fake/state", { state: "ready" });
    await ev.waitFor((e) => e.type === "state" && e.state === "ready", f2);
    assert.equal((await get("/chats")).status, 200);
    ev.close();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The Baileys side without a socket: synthetic WhatsApp messages through the same ingestion the live backend uses.
describe("baileys mapping and ingestion (no socket)", async () => {
  const { Store } = await import("./src/db.ts");
  const { NameBook } = await import("./src/names.ts");
  const { Ingestor } = await import("./src/ingest.ts");
  const { describe: describeMsg, ackOf, ignoredChat } = await import("./src/map.ts");

  const ME = "4369912345678@s.whatsapp.net";
  const PN = "4915155550001@s.whatsapp.net";
  const LID = "11122233344455@lid";
  const G = "120363111111111111@g.us";
  const now = Math.floor(Date.now() / 1000);

  function rig() {
    const store = new Store(":memory:");
    const names = new NameBook(store);
    const events = [];
    const ing = new Ingestor(store, names, (e) => events.push(e), () => ME);
    // the same wiring index.ts does
    names.onPair = (lid, pn) => {
      store.migrateSender(lid, pn);
      if (store.migrateChat(lid, pn)) events.push({ type: "chat", id: pn });
    };
    return { store, names, ing, events };
  }
  const text = (remoteJid, id, body, o = {}) => ({
    key: { remoteJid, id, fromMe: false, ...(o.key ?? {}) },
    messageTimestamp: o.ts ?? now,
    pushName: o.pushName,
    message: o.message ?? { conversation: body },
  });

  test("describe(): types and bodies", () => {
    assert.deepEqual(describeMsg({ conversation: "hi" }), { type: "chat", body: "hi" });
    assert.deepEqual(describeMsg({ extendedTextMessage: { text: "link https://x.test" } }), { type: "chat", body: "link https://x.test" });
    assert.deepEqual(describeMsg({ imageMessage: { caption: "Foto", mimetype: "image/jpeg", fileLength: 99 } }), { type: "image", body: "Foto", media: { mimetype: "image/jpeg", filename: null, size: 99 } });
    assert.equal(describeMsg({ audioMessage: { ptt: true, mimetype: "audio/ogg; codecs=opus" } }).type, "ptt");
    assert.equal(describeMsg({ audioMessage: { ptt: false } }).type, "audio");
    assert.equal(describeMsg({ videoMessage: { gifPlayback: true } }).type, "video");
    const doc = describeMsg({ documentWithCaptionMessage: { message: { documentMessage: { fileName: "a.pdf", caption: "Bitte", mimetype: "application/pdf" } } } });
    assert.equal(doc.type, "document");
    assert.equal(doc.body, "Bitte");
    assert.equal(doc.media.filename, "a.pdf");
    assert.equal(describeMsg({ stickerMessage: {} }).type, "sticker");
    assert.match(describeMsg({ locationMessage: { name: "Büro" } }).body, /Büro/);
    assert.equal(describeMsg({ reactionMessage: { text: "👍", key: { id: "X" } } }), undefined);
    assert.equal(describeMsg({ protocolMessage: { type: 0 } }), undefined);
    assert.equal(describeMsg(null), undefined);
    assert.equal(ackOf(2), 1);
    assert.equal(ackOf(3), 2);
    assert.equal(ackOf(4), 3);
    assert.equal(ackOf(0), undefined);
    assert.ok(ignoredChat("status@broadcast") && ignoredChat("1203@newsletter") && ignoredChat("123@broadcast") && ignoredChat(undefined));
    assert.ok(!ignoredChat(PN) && !ignoredChat(G));
  });

  test("a LID chat with a phone-number alternate is keyed by the phone number; push names become the name", () => {
    const { store, names, ing, events } = rig();
    ing.ingest([text(LID, "M1", "Hallo", { key: { remoteJidAlt: PN }, pushName: "Petra" })], { live: true });
    assert.ok(store.chat(PN));
    assert.equal(store.chat(LID), undefined);
    assert.equal(names.name(PN), "Petra");
    assert.equal(names.name(LID), "Petra");
    assert.equal(store.chat(PN).unread, 1);
    assert.deepEqual(events, [{ type: "chat", id: PN, msg: "M1" }]);
    // the same message again (echo, or history after live) is a no-op for the unread count
    ing.ingest([text(LID, "M1", "Hallo", { key: { remoteJidAlt: PN } })], { live: true });
    assert.equal(store.chat(PN).unread, 1);
    assert.equal(store.messages(PN, 10).length, 1);
  });

  test("a pairing learned later moves the LID chat onto the phone number", () => {
    const { store, names, ing, events } = rig();
    ing.ingest([text(LID, "M1", "erste", { pushName: "Petra" })], { live: true });
    assert.ok(store.chat(LID));
    ing.ingest([text(LID, "M2", "zweite", { key: { remoteJidAlt: PN } })], { live: true });
    assert.equal(store.chat(LID), undefined);
    assert.deepEqual(store.messages(PN, 10).map((m) => m.id), ["M1", "M2"]);
    assert.equal(store.chat(PN).unread, 2);
    assert.equal(names.canon(LID), PN);
    assert.ok(events.some((e) => e.type === "chat" && e.id === PN));
  });

  test("group messages: author by participant, quote of our own message, @mentions get names", () => {
    const { store, names, ing } = rig();
    names.setSubject(G, "Team");
    names.setSaved("4915155550002@s.whatsapp.net", "Karl");
    ing.ingest(
      [
        text(G, "G1", "", {
          key: { participant: LID, participantAlt: PN },
          pushName: "Petra",
          message: {
            extendedTextMessage: {
              text: "@4915155550002 schau mal",
              contextInfo: { stanzaId: "OWN1", participant: ME, quotedMessage: { conversation: "Mein Satz" }, mentionedJid: ["4915155550002@s.whatsapp.net"] },
            },
          },
        }),
      ],
      { live: true },
    );
    const m = store.message(G, "G1");
    assert.equal(m.sender, PN);
    assert.equal(m.sender_raw, LID);
    assert.equal(m.body, "@Karl schau mal");
    assert.equal(m.quoted_id, "OWN1");
    assert.equal(m.quoted_body, "Mein Satz");
    assert.equal(m.quoted_sender, "me");
    assert.equal(names.name(PN), "Petra");
    assert.equal(store.chat(G).is_group, 1);
  });

  test("media messages keep their raw message (keys) and expose type, mimetype, filename, size", () => {
    const { store, ing } = rig();
    ing.ingest(
      [
        text(PN, "I1", "", { message: { imageMessage: { caption: "Bild", mimetype: "image/jpeg", fileLength: 1234, mediaKey: Buffer.from("secret") } } }),
        text(PN, "D1", "", { message: { documentMessage: { fileName: "angebot.pdf", mimetype: "application/pdf", fileLength: 55 } } }),
        text(PN, "V1", "", { message: { audioMessage: { ptt: true, mimetype: "audio/ogg; codecs=opus", seconds: 4 } } }),
      ],
      { live: true },
    );
    const img = store.message(PN, "I1");
    assert.deepEqual([img.type, img.body, img.has_media, img.mimetype, img.size], ["image", "Bild", 1, "image/jpeg", 1234]);
    assert.equal(store.message(PN, "D1").filename, "angebot.pdf");
    assert.equal(store.message(PN, "V1").type, "ptt");
    const raw = store.getRaw(PN, "I1");
    assert.ok(raw && raw.includes("imageMessage"), "raw message kept for the download");
    assert.equal(store.getRaw(PN, "D1") !== undefined, true);
    // text messages need no raw copy
    ing.ingest([text(PN, "T1", "nur Text")], { live: true });
    assert.equal(store.getRaw(PN, "T1"), undefined);
  });

  test("reactions: added, replaced and removed by their senders (message form and event form)", () => {
    const { store, ing } = rig();
    ing.ingest([text(PN, "R0", "Ziel")], { live: true });
    // as a message of its own
    ing.ingest([text(PN, "R1", "", { message: { reactionMessage: { text: "👍", key: { id: "R0", remoteJid: PN } } } })], { live: true });
    assert.deepEqual(store.reactions(PN, ["R0"]).get("R0").map((r) => [r.sender, r.emoji]), [[PN, "👍"]]);
    assert.equal(store.chat(PN).unread, 1, "a reaction is not an unread message");
    // our own, as the messages.reaction event
    ing.reactions([{ key: { id: "R0", remoteJid: PN }, reaction: { key: { fromMe: true }, text: "❤️" } }]);
    assert.equal(store.reactions(PN, ["R0"]).get("R0").length, 2);
    // theirs replaced, ours removed (empty text)
    ing.reactions([{ key: { id: "R0", remoteJid: PN }, reaction: { key: { fromMe: false, remoteJid: PN }, text: "🙏" } }]);
    ing.reactions([{ key: { id: "R0", remoteJid: PN }, reaction: { key: { fromMe: true }, text: "" } }]);
    assert.deepEqual(store.reactions(PN, ["R0"]).get("R0").map((r) => [r.sender, r.emoji]), [[PN, "🙏"]]);
  });

  test("updates: edit, delete for everyone and receipts", () => {
    const { store, ing, events } = rig();
    ing.ingest([{ ...text(PN, "E1", "Tippfehler"), key: { remoteJid: PN, id: "E1", fromMe: true }, status: 2 }], { live: true });
    assert.equal(store.message(PN, "E1").ack, 1);
    ing.updates([{ key: { remoteJid: PN, id: "E1", fromMe: true }, update: { status: 3 } }]);
    assert.equal(store.message(PN, "E1").ack, 2);
    ing.updates([{ key: { remoteJid: PN, id: "E1", fromMe: true }, update: { status: 4 } }]);
    assert.equal(store.message(PN, "E1").ack, 3);
    ing.updates([{ key: { remoteJid: PN, id: "E1", fromMe: true }, update: { status: 3 } }]);
    assert.equal(store.message(PN, "E1").ack, 3, "acks never move backwards");
    assert.deepEqual(events.filter((e) => e.type === "ack").map((e) => e.ack), [2, 3]);

    ing.updates([{ key: { remoteJid: PN, id: "E1", fromMe: true }, update: { message: { editedMessage: { message: { conversation: "Korrigiert" } } } } }]);
    const edited = store.message(PN, "E1");
    assert.equal(edited.body, "Korrigiert");
    assert.equal(edited.edited, 1);

    ing.ingest([text(PN, "E2", "weg damit")], { live: true });
    store.setReaction(PN, "E2", PN, "👍", 1);
    ing.updates([{ key: { remoteJid: PN, id: "E2" }, update: { message: null, messageStubType: 1 } }]);
    const gone = store.message(PN, "E2");
    assert.deepEqual([gone.type, gone.body, gone.has_media], ["revoked", "", 0]);
    assert.equal(store.reactions(PN, ["E2"]).size, 0);
  });

  test("unread: live incoming counts, our own message and a phone-side read clear it, history is absolute", () => {
    const { store, ing } = rig();
    ing.ingest([text(PN, "U1", "a"), text(PN, "U2", "b")], { live: true });
    assert.equal(store.chat(PN).unread, 2);
    // relative chat updates with a positive count are ignored (we count messages ourselves) ...
    ing.chats([{ id: PN, unreadCount: 1 }], false);
    assert.equal(store.chat(PN).unread, 2);
    // ... a zero means it was read elsewhere
    ing.chats([{ id: PN, unreadCount: 0 }], false);
    assert.equal(store.chat(PN).unread, 0);
    ing.ingest([text(PN, "U3", "c")], { live: true });
    ing.ingest([{ ...text(PN, "U4", "Antwort"), key: { remoteJid: PN, id: "U4", fromMe: true } }], { live: true });
    assert.equal(store.chat(PN).unread, 0, "replying clears unread");
    // marked unread by hand
    ing.chats([{ id: PN, unreadCount: -1 }], false);
    assert.equal(store.chat(PN).marked_unread, 1);
    ing.chats([{ id: PN, markedAsUnread: false, unreadCount: 0 }], false);
    assert.equal(store.chat(PN).marked_unread, 0);
    // history: not live, so nothing counts per message; the chat's own unreadCount is the truth
    const h = rig();
    h.ing.ingest([text(PN, "H1", "alt", { ts: now - 3600 })], {});
    assert.equal(h.store.chat(PN).unread, 0);
    h.ing.chats([{ id: PN, unreadCount: 3, conversationTimestamp: now - 3600 }], true);
    assert.equal(h.store.chat(PN).unread, 3);
  });

  test("history: WA_HISTORY_DAYS window for messages, but every listed chat exists (search finds it)", () => {
    const { store, ing } = rig();
    const old = now - 40 * 86400;
    const minTs = Date.now() - 14 * 86_400_000;
    ing.chats([{ id: PN, name: "Alte Bekannte", conversationTimestamp: old, pinned: 5, archived: true, muteEndTime: now + 3600 }, { id: G, name: "Gruppe", conversationTimestamp: now - 600 }], true);
    ing.ingest([text(PN, "O1", "uralt", { ts: old }), text(G, "N1", "frisch", { ts: now - 600, key: { participant: PN } })], { minTs });
    assert.equal(store.message(PN, "O1"), undefined, "older than the window");
    assert.ok(store.message(G, "N1"));
    const c = store.chat(PN);
    assert.deepEqual([c.pinned, c.archived, c.muted], [1, 1, 1]);
    assert.equal(c.at, old * 1000);
  });

  test("contacts and groups feed the name book: saved beats push, a masked number never overrides a name", () => {
    const { names, ing } = rig();
    ing.contacts([{ id: PN, lid: LID, name: "Petra Muster", notify: "petra!" }]);
    assert.equal(names.name(PN), "Petra Muster");
    assert.equal(names.name(LID), "Petra Muster");
    assert.equal(names.canon(LID), PN);
    names.setPush("4915155550009@s.whatsapp.net", "+49∙∙∙∙∙∙∙∙09");
    names.setPush("4915155550009@s.whatsapp.net", "Maskiert");
    assert.equal(names.name("4915155550009@s.whatsapp.net"), "Maskiert");
    assert.equal(names.name("4915155550007@s.whatsapp.net"), "+4915155550007");
    ing.groups([{ id: G, subject: "Die Gruppe", participants: [{ id: LID, phoneNumber: PN, admin: "admin" }] }]);
    assert.equal(names.name(G), "Die Gruppe");
    assert.ok(names.hasSubject(G));
  });

  test("status updates, broadcast lists and channels are never ingested", () => {
    const { store, ing, events } = rig();
    ing.ingest([text("status@broadcast", "S1", "story"), text("1203@newsletter", "S2", "kanal"), text("999@broadcast", "S3", "liste")], { live: true });
    assert.equal(store.counts().messages, 0);
    assert.deepEqual(events, []);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The real daemon without a linked session: no QR, no connection attempt, a truthful /health.
describe("daemon mode without a session", () => {
  async function boot(args, dir) {
    const p = spawn(process.execPath, ["index.ts", ...args], {
      cwd: here,
      env: { ...process.env, WA_DATA: dir, WA_PORT: "0", WA_HOST: "127.0.0.1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (c) => (out += c));
    p.stderr.on("data", (c) => (out += c));
    const exited = new Promise((r) => p.once("exit", (code) => r(code)));
    return { p, exited, output: () => out };
  }
  async function listening(b) {
    const t0 = Date.now();
    for (;;) {
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(b.output());
      if (m) return m[1];
      if (b.p.exitCode !== null) throw new Error("exited: " + b.output());
      if (Date.now() - t0 > 20_000) throw new Error("no start: " + b.output());
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  test("unpaired: needs_link (status pending), 503 + state on reads, never a QR", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jeff-wa-unpaired-"));
    const b = await boot([], dir);
    try {
      const url = await listening(b);
      const tok = readFileSync(join(dir, "token"), "utf8").trim();
      const h = await (await fetch(url + "/health", { headers: { Authorization: `Bearer ${tok}` } })).json();
      assert.equal(h.state, "needs_link");
      assert.equal(h.status, "pending");
      assert.equal(h.paired, false);
      assert.equal(h.mode, "live");
      assert.equal(h.me, null);
      const chats = await fetch(url + "/chats", { headers: { Authorization: `Bearer ${tok}` } });
      assert.equal(chats.status, 503);
      assert.equal((await chats.json()).state, "needs_link");
      assert.equal((await fetch(url + "/chats")).status, 401);
      // the SSE stream says the same
      const ac = new AbortController();
      const sse = await fetch(url + "/events", { headers: { Authorization: `Bearer ${tok}` }, signal: ac.signal });
      const first = new TextDecoder().decode((await sse.body.getReader().read()).value);
      ac.abort();
      assert.match(first, /"state":"needs_link"/);
      await new Promise((r) => setTimeout(r, 300));
      assert.doesNotMatch(b.output(), /█|▄|▀|scan this code/, "no QR in the daemon");
      assert.match(b.output(), /not linked yet/);
    } finally {
      b.p.kill("SIGTERM");
      await b.exited;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fake refuses a directory that holds a real session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jeff-wa-real-"));
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(dir, "auth"), { recursive: true });
    writeFileSync(join(dir, "auth", "creds.json"), "{}");
    const b = await boot(["--fake"], dir);
    try {
      assert.equal(await b.exited, 1);
      assert.match(b.output(), /refusing --fake/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--import-names seeds the name book from a names.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jeff-wa-import-"));
    const { writeFileSync } = await import("node:fs");
    const file = join(dir, "names.json");
    writeFileSync(file, JSON.stringify({ "4915100000009@s.whatsapp.net": "Importiert", "120363000000000099@g.us": "Gruppe X", "junk": "x" }));
    const b = await boot(["--import-names", file], dir);
    try {
      assert.equal(await b.exited, 0);
      assert.match(b.output(), /imported 2 names/);
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(join(dir, "wa.db"));
      assert.equal(db.prepare("SELECT saved FROM names WHERE jid = ?").get("4915100000009@s.whatsapp.net").saved, "Importiert");
      assert.equal(db.prepare("SELECT subject FROM names WHERE jid = ?").get("120363000000000099@g.us").subject, "Gruppe X");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
