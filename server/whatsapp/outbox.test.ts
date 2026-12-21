// WhatsApp sends from an agent (hermes-plugin/jeff jeff_whatsapp_send): the call only makes a Freigabe card; Alex'
// click sends it. Against the real WhatsApp service in fake mode (services/whatsapp --fake): no WhatsApp connection,
// every send echoed with delivery acks. A .bat with a caption must arrive as a document under its own name.
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const BEN = "4915198765432@s.whatsapp.net";
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = mkdtempSync(join(tmpdir(), "jeff-waout-"));
const waData = join(root, "wa");
const sendDir = join(root, "cache");
const bat = join(sendDir, "canngo", "CannGo-Update.bat");
mkdirSync(dirname(bat), { recursive: true });
writeFileSync(bat, "@echo off\r\necho CannGo update\r\n");
writeFileSync(join(root, "secret.txt"), "nope");

let wa: ChildProcess;
let waUrl = "";
async function startFake() {
  wa = spawn(process.execPath, ["index.ts", "--fake"], { cwd: join(repo, "services/whatsapp"), env: { ...process.env, WA_DATA: waData, WA_PORT: "0", WA_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
  waUrl = await new Promise<string>((ok, bad) => {
    let logs = "";
    const t = setTimeout(() => bad(new Error("WhatsApp fake did not start:\n" + logs)), 20_000);
    const on = (c: Buffer) => {
      logs += c;
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(logs);
      if (m) (clearTimeout(t), ok(m[1]));
    };
    wa.stderr!.on("data", on);
    wa.stdout!.on("data", on);
  });
}

writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "acme", label: "Acme" }] }));
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");
process.env.JEFF_VAULTS = join(root, "vaults");

const { _testSeed, sessionList } = await import("../sessions/index.ts");
const { agentRoutes } = await import("../sessions/agent.ts");
const { dispatch } = await import("../core/http.ts");
const { config, dataPath } = await import("../core/config.ts");
const wam = await import("./index.ts");
const { outboxRoutes, outboxItem } = await import("./outbox.ts");

const told: { native: string; text: string }[] = [];
const hermes = { id: "hermes", online: () => true, start: async () => ({ native: "x" }), send: async (native: string, text: string) => void told.push({ native, text }), stop: async () => {}, rename: async () => {} };
const app: Server = createServer(async (req, res) => {
  if (!(await dispatch(req, res))) res.writeHead(404).end();
});
let base = "";
let token = "";
async function call(method: string, path: string, body?: unknown, auth = true) {
  const r = await fetch(base + path, { method, headers: { ...(auth ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
const waitFor = async <T>(fn: () => T | undefined | false, ms = 5000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

before(async () => {
  await startFake();
  config().whatsapp = { url: waUrl, tokenFile: join(waData, "token"), sendDirs: [sendDir] };
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  wam.whatsappRoutes();
  outboxRoutes();
  agentRoutes();
  wam.startWhatsApp();
  token = readFileSync(dataPath("agent-token"), "utf8").trim();
  const now = Date.now();
  _testSeed(hermes as any, { id: "hermes~orch", harness: "hermes", native: "orch", area: "acme", title: "Im Auto", state: "running", createdAt: now, updatedAt: now } as any);
  await waitFor(() => wam.waChatsNow().length > 0, 10_000);
});
after(async () => {
  app.close();
  wa.kill("SIGTERM");
  await new Promise((r) => wa.once("exit", r));
  await new Promise((r) => setTimeout(r, 500)); // pending JsonFile writes (300 ms)
  rmSync(root, { recursive: true, force: true });
});

const lastFromMe = async (chat: string) => {
  const r = await fetch(`${waUrl}/messages?id=${encodeURIComponent(chat)}&limit=200`, { headers: { Authorization: `Bearer ${readFileSync(join(waData, "token"), "utf8").trim()}` } });
  return ((await r.json()) as any).messages.filter((m: any) => m.fromMe).pop();
};

test("the agent's send is only a card: nothing goes out before Alex' click", async () => {
  const before = (await lastFromMe(BEN))?.id;
  const r = await call("POST", "/api/agent/wa/send", { caller: "orch", chat: BEN, text: "Hier das Update für CannGo", file_path: bat });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "pending");
  assert.equal(r.body.chatName, "Ben Test");
  assert.deepEqual(r.body.file, { name: "CannGo-Update.bat", size: 31, mimetype: "application/octet-stream", kind: "document" });
  assert.match(r.body.say, /Freigabe in Jeff: „CannGo-Update\.bat“ .* an Ben Test/);
  assert.equal(r.body.message, undefined);
  // the card is there for the app (and live), WhatsApp saw nothing
  const box = await call("GET", "/api/wa/outbox", undefined, false);
  assert.deepEqual(box.body.items.map((x: any) => [x.id, x.text, x.file.name, x.status]), [[r.body.id, "Hier das Update für CannGo", "CannGo-Update.bat", "pending"]]);
  assert.equal((await lastFromMe(BEN))?.id, before);
  // the agent cannot decide: the decide route is an app route, the agent API has none
  assert.equal((await fetch(`${base}/api/agent/wa/send/${r.body.id}/decide`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 404);
  assert.equal(outboxItem(r.body.id)?.status, "pending");
});

test("Alex taps Senden: the .bat goes out as a document with its name and caption; readback and report", async () => {
  const id = (await call("GET", "/api/wa/outbox")).body.items[0].id;
  const d = await call("POST", "/api/wa/outbox/decide", { id, send: true }, false);
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.status, "sent");
  assert.match(d.body.message.id, /^FAKE[0-9A-F]+$/);
  assert.equal(d.body.message.type, "document");
  assert.equal(d.body.message.filename, "CannGo-Update.bat");
  const m = await lastFromMe(BEN);
  assert.deepEqual([m.id, m.type, m.filename, m.body, m.hasMedia], [d.body.message.id, "document", "CannGo-Update.bat", "Hier das Update für CannGo", true]);
  // the delivery ack arrives on the event stream; the report goes back into the asking session
  const rep = await waitFor(() => told.find((t) => t.native === "orch" && t.text.includes(d.body.message.id)));
  assert.match(rep.text, /^\[WhatsApp-Freigabe\] Alex hat freigegeben, gesendet an Ben Test: Dokument „CannGo-Update\.bat“ mit Text „Hier das Update für CannGo“\. Nachricht-ID FAKE[0-9A-F]+, Typ document, Datei CannGo-Update\.bat, Status (zugestellt|gelesen)\.$/);
  const st = await call("GET", `/api/agent/wa/send/${id}`);
  assert.equal(st.body.status, "sent");
  assert.ok(st.body.message.ack >= 2);
  assert.equal((await call("GET", "/api/wa/outbox")).body.items.length, 0);
  // decided once only
  assert.equal((await call("POST", "/api/wa/outbox/decide", { id, send: true }, false)).status, 404);
  assert.equal(sessionList().find((s) => s.id === "hermes~orch")!.state, "running");
});

test("Verwerfen sends nothing and tells the session; chat by number or name; bad files refused up front", async () => {
  const before = (await lastFromMe(BEN))?.id;
  const r = await call("POST", "/api/agent/wa/send", { caller: "orch", chat: "+49 151 98765432", text: "Nur Text" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.chat, BEN);
  assert.equal((await call("POST", "/api/wa/outbox/decide", { id: r.body.id, send: false }, false)).body.status, "discarded");
  assert.equal((await lastFromMe(BEN))?.id, before);
  await waitFor(() => told.find((t) => t.text.startsWith("[WhatsApp-Freigabe] Alex hat verworfen: Nachricht an Ben Test")));
  assert.equal(outboxItem(r.body.id)?.status, "discarded");

  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: "Ben", text: "x" })).body.chat, BEN);
  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: BEN, text: "x", file_path: join(root, "secret.txt") })).status, 403);
  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: BEN, text: "x", file_path: join(sendDir, "fehlt.bat") })).status, 404);
  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: BEN, text: "" })).status, 400);
  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: "Niemand Bekanntes", text: "x" })).status, 400);
  assert.equal((await call("POST", "/api/agent/wa/send", { caller: "orch", chat: BEN, text: "x" }, false)).status, 401);
});

test("the composer's /api/wa/send-file: an uploaded file goes out under its original name", async () => {
  const up = join(sendDir, "jeff-uploads", "2026-12-21-abcd1234-Angebot.pdf");
  mkdirSync(dirname(up), { recursive: true });
  writeFileSync(up, "%PDF-1.1\n%%EOF\n");
  const r = await call("POST", "/api/wa/send-file", { id: BEN, text: "Das Angebot", path: up, name: "Angebot.pdf" }, false);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.type, r.body.filename], ["document", "Angebot.pdf"]);
  const m = await lastFromMe(BEN);
  assert.deepEqual([m.filename, m.body], ["Angebot.pdf", "Das Angebot"]);
  assert.equal((await call("POST", "/api/wa/send-file", { id: BEN, text: "", path: join(root, "secret.txt") }, false)).status, 403);
});

test("end to end through the Hermes plugin: jeff_whatsapp_send → card → Senden → .bat as a document", async (t) => {
  try {
    execFileSync("python3", ["-c", "1"]);
  } catch {
    return t.skip("python3 missing");
  }
  const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(repo, "hermes-plugin"))}); import jeff
print(jeff.jeff_whatsapp_send({"chat": ${JSON.stringify(BEN)}, "text": "Update per Plugin", "file_path": ${JSON.stringify(bat)}, "reason": "Test"}, session_id="orch"))`;
  // async: the server answers in this same process
  const plugin = async (code: string) => JSON.parse((await promisify(execFile)("python3", ["-c", code], { env: { ...process.env, JEFF_URL: base, JEFF_AGENT_TOKEN_FILE: dataPath("agent-token") }, encoding: "utf8" })).stdout);
  const out = await plugin(py);
  assert.equal(out.status, "pending", JSON.stringify(out));
  assert.equal(out.file.name, "CannGo-Update.bat");
  const card = (await call("GET", "/api/wa/outbox", undefined, false)).body.items.find((x: any) => x.id === out.id);
  assert.deepEqual([card.chatName, card.text, card.file.name, card.reason], ["Ben Test", "Update per Plugin", "CannGo-Update.bat", "Test"]);
  const d = await call("POST", "/api/wa/outbox/decide", { id: out.id, send: true }, false);
  assert.equal(d.body.status, "sent");
  const m = await lastFromMe(BEN);
  assert.deepEqual([m.type, m.filename, m.body], ["document", "CannGo-Update.bat", "Update per Plugin"]);
  await waitFor(() => told.find((x) => x.text.includes(m.id)));
  const st = await plugin(py.replace(/print\(.*$/s, `print(jeff.jeff_whatsapp_send_status({"id": "${out.id}"}))`));
  assert.deepEqual([st.status, st.message.id, st.message.type, st.message.filename], ["sent", m.id, "document", "CannGo-Update.bat"]);
});
