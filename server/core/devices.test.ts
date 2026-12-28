import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "jeff-devices-"));
writeFileSync(join(dir, "jeff.json"), JSON.stringify({ user: { name: "A" }, agent: { name: "Jeff" }, server: { host: "127.0.0.1", port: 4410, tailnet: { host: "mini.tail.ts.net", owner: "alex@example.com" } } }));
process.env.JEFF_CONFIG = join(dir, "jeff.json");
process.env.JEFF_DATA = dir;

const { config } = await import("./config.ts");
const { newCode, openDoors, pair, viaTailnet, _reset } = await import("./devices.ts");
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

test("a proxied request is never loopback, whatever Host it claims", () => {
  for (const host of ["localhost", "127.0.0.1:4410", "[::1]:4410"]) {
    assert.equal(refuse(req({ host, "x-forwarded-host": host, "x-forwarded-for": "100.1.2.3", "tailscale-user-login": "alex@example.com" }), 4410), "host");
    assert.equal(refuse(req({ host, "x-forwarded-for": "100.1.2.3" }), 4410), "host", "a tagged device has no login");
    assert.equal(viaTailnet(req({ host, "x-forwarded-for": "100.1.2.3" })), true, "nor may it ask for a code");
  }
  assert.equal(refuse(req({ ...tn, "x-forwarded-for": "100.1.2.3" }, "/api/eingang", "GET", "100.1.2.3"), 4410), "host");
});

test("a further door: its own socket, its own host, its own login, and pairing", async () => {
  _reset();
  const socket = join(dir, "ipad.sock");
  const tailnet = config().server.tailnet!;
  tailnet.doors = [{ host: "ipad.other.ts.net", login: "second@example.com", socket }, { host: "x", login: "", socket: "rel.sock" }];
  const server = createServer((r, res) => res.end(String(refuse(r, 4410))));
  server.on("upgrade", (r, s) => s.end(`HTTP/1.1 403 x\r\nConnection: close\r\n\r\n${refuse(r, 4410)}`));
  const [door, ...none] = openDoors(server);
  assert.equal(none.length, 0, "an incomplete entry opens nothing");
  await Promise.all([once(server.listen(0, "127.0.0.1"), "listening"), door.listening || once(door, "listening")]);
  const port = (server.address() as AddressInfo).port;
  const ask = (to: object, headers: Record<string, string>, path = "/api/eingang", method = "GET") =>
    new Promise<string>((ok, no) => {
      const done = (res: IncomingMessage) => void res.setEncoding("utf8").toArray().then((a) => ok(a.join("")), no);
      request({ ...to, path, method, headers, agent: false }, done).on("error", no).end();
    });
  try {
    assert.equal(statSync(socket).mode & 0o777, 0o600);
    // What Serve sends to a unix socket.
    const at = (login: string, more: Record<string, string> = {}, path?: string, method?: string) =>
      ask({ socketPath: socket }, { host: "localhost", "x-forwarded-host": "ipad.other.ts.net:4410", "tailscale-user-login": login, ...more }, path, method);
    const { token } = pair(newCode().code, "iPad");
    const authorization = `Bearer ${token}`;
    assert.equal(await at("Second@Example.com"), "device");
    assert.equal(await at("second@example.com", { authorization: "Bearer nope" }), "device");
    assert.equal(await at("second@example.com", { authorization }), "null");
    assert.equal(await at("second@example.com", {}, "/api/devices/pair", "POST"), "null");
    assert.equal(await at("second@example.com", { connection: "Upgrade", upgrade: "websocket" }, "/api/term"), "device");
    // Only this login, even with a good token: not the owner of the other door, nobody foreign, empty or similar.
    for (const login of ["alex@example.com", "other@example.com", "", "second@example.com.evil.test", "xsecond@example.com", "second+a@example.com"])
      assert.equal(await at(login, { authorization }), "tailnet-user", login);
    // Only this host, and never as loopback.
    for (const h of ["localhost", "127.0.0.1:4410", "mini.tail.ts.net:4410", ""])
      assert.equal(await at("second@example.com", { "x-forwarded-host": h, authorization }), "host", h);
    assert.equal(await ask({ socketPath: socket }, { host: "localhost" }), "host");
    assert.equal(await ask({ socketPath: socket }, { host: "ipad.other.ts.net", authorization }), "host");

    // The first door knows neither the second login nor its host; the iPhone and the Mac get in as before.
    const tcp = { host: "127.0.0.1", port };
    const fwd = { "x-forwarded-for": "100.1.2.3", authorization };
    assert.equal(await ask(tcp, { ...tn, ...fwd, "tailscale-user-login": "second@example.com" }), "tailnet-user");
    assert.equal(await ask(tcp, { ...fwd, host: "ipad.other.ts.net:4410", "tailscale-user-login": "second@example.com" }), "host");
    assert.equal(await ask(tcp, { ...tn, ...fwd }), "null");
    assert.equal(await ask(tcp, { host: "localhost:4410" }), "null");
  } finally {
    delete tailnet.doors;
    door.close();
    server.close();
  }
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
