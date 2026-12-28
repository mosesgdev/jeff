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

const { config } = await import("./config.ts");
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

test("further logins get through the door, but only paired", () => {
  const as = (login: string, more: Record<string, string> = {}, url?: string, method?: string) =>
    refuse(req({ ...tn, "tailscale-user-login": login, ...more }, url, method), 4410);
  const tailnet = config().server.tailnet!;
  const second = "Second.Login@example.com";
  _reset();
  // Without the field (or with a broken one) only the owner counts.
  assert.equal(as(second), "tailnet-user");
  tailnet.logins = "second.login@example.com" as unknown as string[];
  assert.equal(as(second), "tailnet-user");

  tailnet.logins = ["second.login@EXAMPLE.com", "", "*", "@example.com"];
  assert.equal(as(second), "device");
  assert.equal(as(second, { authorization: "Bearer nope" }), "device");
  assert.equal(as(second, {}, "/api/term?session=x"), "device");
  assert.equal(as(second, {}, "/api/devices/pair", "POST"), null);
  const { token } = pair(newCode().code, "iPad");
  const authorization = `Bearer ${token}`;
  assert.equal(as(second, { authorization }), null);
  assert.equal(as("alex@example.com", { authorization }), null);
  assert.equal(as("alex@example.com"), "device");

  // A valid token does not help any other login: foreign, empty or merely similar.
  for (const login of ["other@example.com", "", "second.login@example.com.evil.test", "xsecond.login@example.com", "secondlogin@example.com", "second.login+a@example.com", "second.login@example.com, other@example.com"]) {
    assert.equal(as(login, { authorization }), "tailnet-user", login);
  }
  assert.equal(refuse(req({ host: tn.host, authorization }), 4410), "tailnet-user");
  delete tailnet.logins;
  assert.equal(as(second, { authorization }), "tailnet-user");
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
