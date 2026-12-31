// The way to Apple (server/notify/apns.ts) against a local HTTP/2 server: a connection that went dead without a word,
// repeats, final failures, and two devices at once.
import { generateKeyPairSync } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type ServerHttp2Session, type ServerHttp2Stream } from "node:http2";
import { connect, createServer as createTcp, type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Apns, type Attempt } from "./apns.ts";

process.env.JEFF_APNS_TEST_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();

type Seen = { conn: number; headers: IncomingHttpHeaders; body: string };

/** A stand-in for Apple. `answer` returns the status for a request, or null for silence. */
async function apple(t: TestContext, answer: (r: Seen, n: number) => number | null, tuning = {}) {
  const seen: Seen[] = [];
  const sessions: ServerHttp2Session[] = [];
  const srv = createServer();
  srv.on("session", (s) => (sessions.push(s), s.on("error", () => {})));
  srv.on("stream", (st: ServerHttp2Stream, headers) => {
    st.on("error", () => {});
    let body = "";
    st.on("data", (d) => (body += d));
    st.on("end", () => {
      const r = { conn: sessions.indexOf(st.session as ServerHttp2Session), headers, body };
      seen.push(r);
      const status = answer(r, seen.length);
      if (status === null) return;
      st.respond({ ":status": status });
      st.end(status === 200 ? "" : JSON.stringify({ reason: `R${status}` }));
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  // In between, a wire that can go silent: the sockets stay open, nothing gets through any more.
  const cut = new Set<number>();
  let wires = 0;
  const wire = createTcp((near) => {
    const i = wires++;
    const far = connect((srv.address() as AddressInfo).port, "127.0.0.1");
    near.on("data", (d) => cut.has(i) || far.write(d)).on("error", () => {}).on("close", () => far.destroy());
    far.on("data", (d) => cut.has(i) || near.write(d)).on("error", () => {}).on("close", () => near.destroy());
  });
  await new Promise<void>((ok) => wire.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(wire.address() as AddressInfo).port}`;
  const a = new Apns({ keyId: "K", teamId: "T", topic: "x", keyEnv: "JEFF_APNS_TEST_KEY" }, { hosts: { production: url, sandbox: url }, timeoutMs: 300, retryMs: [10, 10], pingMs: 150, ...tuning });
  t.after(() => {
    a.close();
    for (const s of sessions) s.destroy();
    wire.close();
    srv.close();
  });
  const attempts: Attempt[] = [];
  const send = (token: string, body = () => ({ aps: { alert: "a" } }) as Record<string, unknown>) => a.send(token, "production", { body, collapse: "s1", onAttempt: (x) => attempts.push(x) });
  /** The first connection goes dead without a word. */
  const freeze = () => cut.add(0);
  return { seen, sessions, attempts, send, freeze };
}

test("a dead connection: the push times out there and arrives on a new one, same apns-id and collapse-id", async (t) => {
  const s = await apple(t, (r, n) => (r.conn === 0 && n > 1 ? null : 200));
  assert.equal((await s.send("aa")).status, 200);
  let badge = 0;
  assert.equal((await s.send("aa", () => ({ aps: { alert: "a", badge: ++badge } }))).status, 200);
  assert.deepEqual(s.attempts.slice(1).map((a) => [a.attempt, a.status, a.reason, a.last]), [[1, 0, "Timeout nach 300 ms", false], [2, 200, undefined, true]]);
  const [, first, again] = s.seen;
  assert.deepEqual([first.conn, again.conn], [0, 1]);
  assert.match(String(first.headers["apns-id"]), /^[0-9a-f-]{36}$/);
  assert.equal(again.headers["apns-id"], first.headers["apns-id"]);
  assert.equal(again.headers["apns-collapse-id"], "s1");
  assert.equal(JSON.parse(again.body).aps.badge, 2, "the repeat carries what holds now");
  // The new connection stays in use.
  assert.equal((await s.send("aa")).status, 200);
  assert.equal(s.sessions.length, 2);
});

test("a quiet connection is checked before use: dead means a new one, without a failed attempt", async (t) => {
  const s = await apple(t, () => 200, { idleMs: 50 });
  const quiet = () => new Promise((ok) => setTimeout(ok, 80));
  await s.send("aa");
  await quiet();
  await s.send("aa");
  assert.equal(s.sessions.length, 1, "alive: kept");
  s.freeze();
  await quiet();
  const r = await Promise.all([s.send("aa"), s.send("bb")]);
  assert.deepEqual(r.map((x) => x.status), [200, 200]);
  assert.equal(s.sessions.length, 2, "both devices share the one new connection");
  assert.ok(s.attempts.every((a) => a.attempt === 1 && a.status === 200));
});

test("no answer at all: gives up after the last attempt and says why", async (t) => {
  const s = await apple(t, () => null);
  const r = await s.send("aa");
  assert.deepEqual([r.status, r.reason], [0, "Timeout nach 300 ms"]);
  assert.deepEqual(s.attempts.map((a) => a.last), [false, false, true]);
  assert.equal(new Set(s.seen.map((x) => x.headers["apns-id"])).size, 1);
  assert.equal(new Set(s.seen.map((x) => x.conn)).size, 3, "a new connection each time");
});

test("nobody listens: the reason is the connection's error", async () => {
  const url = "http://127.0.0.1:1";
  const a = new Apns({ keyId: "K", teamId: "T", topic: "x", keyEnv: "JEFF_APNS_TEST_KEY" }, { hosts: { production: url, sandbox: url }, retryMs: [5] });
  const r = await a.send("aa", "production", { body: () => ({ aps: {} }) });
  assert.deepEqual([r.status, r.reason], [0, "ECONNREFUSED"]);
});

test("4xx is final, 5xx is not", async (t) => {
  const s = await apple(t, (r, n) => (String(r.headers[":path"]).endsWith("/aa") ? 410 : n < 3 ? 503 : 200));
  const r = await s.send("aa");
  assert.deepEqual([r.status, r.reason, s.seen.length], [410, "R410", 1]);
  assert.equal((await s.send("bb")).status, 200);
  assert.equal(s.seen.length, 3);
});

test("two devices at once on a dead connection: both arrive, once each, over one new connection", async (t) => {
  const s = await apple(t, (r, n) => (r.conn === 0 && n > 1 ? null : 200));
  await s.send("aa");
  const r = await Promise.all([s.send("aa"), s.send("bb")]);
  assert.deepEqual(r.map((x) => [x.token, x.status]), [["aa", 200], ["bb", 200]]);
  assert.equal(s.sessions.length, 2);
  const arrived = s.seen.filter((x) => x.conn === 1);
  assert.deepEqual(arrived.map((x) => x.headers[":path"]).sort(), ["/3/device/aa", "/3/device/bb"]);
  assert.notEqual(arrived[0].headers["apns-id"], arrived[1].headers["apns-id"], "one id per device");
});
