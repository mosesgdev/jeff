import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "jeff-devices-"));
writeFileSync(join(dir, "jeff.json"), JSON.stringify({ user: { name: "A" }, agent: { name: "Jeff" }, server: { host: "127.0.0.1", port: 4410, tailnet: { host: "mini.tail.ts.net", owner: "alex@example.com" } } }));
process.env.JEFF_CONFIG = join(dir, "jeff.json");
process.env.JEFF_DATA = dir;

const { newCode, pair, _reset } = await import("./devices.ts");
const { refuse, termOriginOk } = await import("./guard.ts");

const req = (headers: Record<string, string>, url = "/api/eingang", method = "GET", remote = "127.0.0.1") =>
  ({ headers, url, method, socket: { remoteAddress: remote } }) as unknown as IncomingMessage;

const tn = { host: "mini.tail.ts.net:4410", "tailscale-user-login": "alex@example.com" };

test("loopback stays as before", () => {
  assert.equal(refuse(req({ host: "127.0.0.1:4410" }), 4410), null);
  assert.equal(refuse(req({ host: "evil.example" }), 4410), "host");
});

test("tailnet needs the owner and a paired device", () => {
  _reset();
  assert.equal(refuse(req({ ...tn, "tailscale-user-login": "someone-else@example.com" }), 4410), "tailnet-user");
  assert.equal(refuse(req({ host: tn.host }), 4410), "tailnet-user");
  assert.equal(refuse(req(tn), 4410), "device");
  assert.equal(refuse(req({ ...tn, authorization: "Bearer nope" }), 4410), "device");
  // The tailnet name from a non-local socket is not the door.
  assert.equal(refuse(req(tn, "/api/eingang", "GET", "100.1.2.3"), 4410), "host");
  // Pairing is open to the owner without a token.
  assert.equal(refuse(req(tn, "/api/devices/pair", "POST"), 4410), null);

  const { code } = newCode();
  assert.throws(() => pair("000000" === code ? "111111" : "000000", "x"));
  const { token } = pair(code, "iPhone");
  assert.throws(() => pair(code, "again"), /Kein gültiger/);
  assert.equal(refuse(req({ ...tn, authorization: `Bearer ${token}` }), 4410), null);
  assert.equal(refuse(req({ ...tn, cookie: `a=b; jeff_device=${encodeURIComponent(token)}` }), 4410), null);
});

test("five wrong codes burn the code", () => {
  _reset();
  const { code } = newCode();
  const wrong = code === "123456" ? "654321" : "123456";
  for (let i = 0; i < 5; i++) assert.throws(() => pair(wrong, "x"));
  assert.throws(() => pair(code, "x"), /Kein gültiger/);
});

test("terminal socket: the app page or a native client without Origin, never a foreign page", () => {
  assert.equal(termOriginOk("http://127.0.0.1:4410", 4410), true);
  assert.equal(termOriginOk(undefined, 4410), true);
  assert.equal(termOriginOk("https://evil.example", 4410), false);
  assert.equal(termOriginOk("", 4410), false);
  // Without Origin the door itself still decides: a tailnet request without a paired device stays out.
  assert.equal(refuse(req(tn, "/api/term?session=x"), 4410), "device");
});
