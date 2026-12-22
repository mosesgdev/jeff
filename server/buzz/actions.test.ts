// Pins, forwarding, "als ungelesen markieren" and the Buzz link, end to end against a LOCAL fake relay with test
// keys (never Alex's relay or keys): NIP-11 over HTTP, NIP-42 auth, REQ/EOSE, EVENT/OK, live subscriptions, and
// the relay's own pin list (kind 30623) re-signed after each pin command, as Buzz's relay does (NIP-PM).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from "nostr-tools/pure";

const DATA = mkdtempSync(join(tmpdir(), "jeff-buzz-actions-"));
process.env.JEFF_DATA = DATA;
const { BuzzCommunity } = await import("./index.ts");
const { readForward } = await import("./forward.ts");

const relaySk = generateSecretKey();
const RELAY = getPublicKey(relaySk);
const alexSk = generateSecretKey();
const ALEX = getPublicKey(alexSk);
const jeffSk = generateSecretKey();
const bobSk = generateSecretKey();
const BOB = getPublicKey(bobSk);
const T = Math.floor(Date.now() / 1000) - 3600;
const CH = "kanal-eins";
const CH2 = "kanal-zwei";

type Opts = { nipCl: boolean; refuse: number[] };
function fakeRelay(o: Opts) {
  const events: Event[] = [];
  const written: Event[] = [];
  const live = new Map<WebSocket, Map<string, Record<string, unknown>[]>>();
  const match = (ev: Event, f: Record<string, any>) =>
    (!f.kinds || f.kinds.includes(ev.kind)) &&
    (!f.authors || f.authors.includes(ev.pubkey)) &&
    (!f.ids || f.ids.includes(ev.id)) &&
    (!f.since || ev.created_at >= f.since) &&
    (!f.until || ev.created_at <= f.until) &&
    Object.entries(f).every(([k, v]) => !k.startsWith("#") || ev.tags.some((t) => t[0] === k.slice(1) && (v as string[]).includes(t[1])));
  const add = (ev: Event) => {
    if (ev.kind >= 30000 && ev.kind < 40000) {
      const d = ev.tags.find((t) => t[0] === "d")?.[1];
      const i = events.findIndex((x) => x.kind === ev.kind && x.pubkey === ev.pubkey && x.tags.find((t) => t[0] === "d")?.[1] === d);
      if (i >= 0) events.splice(i, 1);
    }
    events.push(ev);
    for (const [ws, subs] of live) for (const [id, fs] of subs) if (fs.some((f) => match(ev, f))) ws.send(JSON.stringify(["EVENT", id, ev]));
  };
  const sign = (t: { kind: number; tags: string[][]; content: string; created_at?: number }, sk = relaySk) => finalizeEvent({ created_at: T, ...t }, sk);
  // Channels (relay-signed), members, two messages of Bob's.
  add(sign({ kind: 39000, tags: [["d", CH], ["name", "eins"]], content: "" }));
  add(sign({ kind: 39000, tags: [["d", CH2], ["name", "zwei"]], content: "" }));
  add(sign({ kind: 39002, tags: [["d", CH], ["p", ALEX], ["p", BOB]], content: "" }));
  add(sign({ kind: 39002, tags: [["d", CH2], ["p", ALEX]], content: "" }));
  add(sign({ kind: 0, tags: [], content: JSON.stringify({ name: "Bob" }) }, bobSk));
  const m1 = sign({ kind: 9, tags: [["h", CH]], content: "Erste Zeile\nzweite Zeile", created_at: T + 10 }, bobSk);
  const m2 = sign({ kind: 9, tags: [["h", CH]], content: "Noch eine Nachricht", created_at: T + 20 }, bobSk);
  add(m1);
  add(m2);
  const pins: string[] = [];
  const http = createServer((req, res) => {
    res.setHeader("Content-Type", "application/nostr+json");
    res.end(JSON.stringify({ name: "fake", self: RELAY, supported_extensions: o.nipCl ? ["nip-cl"] : [] }));
  });
  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws) => {
    live.set(ws, new Map());
    ws.send(JSON.stringify(["AUTH", "challenge"]));
    ws.on("close", () => live.delete(ws));
    ws.on("message", (raw) => {
      const [type, a, ...rest] = JSON.parse(String(raw));
      if (type === "AUTH") return ws.send(JSON.stringify(["OK", a.id, true, ""]));
      if (type === "CLOSE") return live.get(ws)?.delete(a);
      if (type === "REQ") {
        const fs = rest as Record<string, any>[];
        const got = events.filter((ev) => fs.some((f) => match(ev, f)));
        for (const ev of got) ws.send(JSON.stringify(["EVENT", a, ev]));
        ws.send(JSON.stringify(["EOSE", a]));
        live.get(ws)?.set(a, fs);
        return;
      }
      if (type === "EVENT") {
        const ev = a as Event;
        if (!verifyEvent(ev)) return ws.send(JSON.stringify(["OK", ev.id, false, "invalid: bad signature"]));
        if (o.refuse.includes(ev.kind)) return ws.send(JSON.stringify(["OK", ev.id, false, "restricted: unknown event kind"]));
        written.push(ev);
        ws.send(JSON.stringify(["OK", ev.id, true, ""]));
        if (ev.kind === 40010 || ev.kind === 40011) {
          const ch = ev.tags.find((t) => t[0] === "h")![1];
          const id = ev.tags.find((t) => t[0] === "e")![1];
          const i = pins.indexOf(id);
          if (i >= 0) pins.splice(i, 1);
          if (ev.kind === 40010) pins.unshift(id);
          add(sign({ kind: 30623, tags: [["d", ch], ["h", ch], ...pins.map((p) => ["e", p])], content: "", created_at: Math.floor(Date.now() / 1000) }));
        } else if (ev.kind !== 30078) add(ev);
      }
    });
  });
  return {
    m1,
    m2,
    written,
    listen: () => new Promise<string>((r) => http.listen(0, "127.0.0.1", () => r(`ws://127.0.0.1:${(http.address() as { port: number }).port}`))),
    close: () => (wss.close(), (http as Server).close()),
  };
}

async function open(o: Opts) {
  const relay = fakeRelay(o);
  const url = await relay.listen();
  const c = new BuzzCommunity({ id: "test", label: "Test", relay: url }, jeffSk, alexSk);
  await c.relay.start();
  return { relay, c, url };
}
const until = async (f: () => boolean, ms = 3000) => {
  const t = Date.now();
  while (!f()) {
    if (Date.now() - t > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

const opened: { c: InstanceType<typeof BuzzCommunity>; relay: ReturnType<typeof fakeRelay> }[] = [];
after(async () => {
  for (const { c, relay } of opened) (c.stop(), relay.close());
  await new Promise((r) => setTimeout(r, 500)); // Jeff's state files write 300 ms after a change
  rmSync(DATA, { recursive: true, force: true });
});

test("pins: Alex's command (40010/40011, h + e), the relay's signed list shows it, unpin takes it away", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  assert.equal(x.c.pins, true, "NIP-CL listed and the relay names its key");
  await x.c.pin(x.relay.m1.id, true);
  const cmd = x.relay.written.at(-1)!;
  assert.equal(cmd.kind, 40010);
  assert.equal(cmd.pubkey, ALEX, "signed by Alex's own key");
  assert.deepEqual(cmd.tags, [["h", CH], ["e", x.relay.m1.id]]);
  assert.equal(cmd.content, "");
  await until(() => x.c.store.pins.get(CH)?.[0] === x.relay.m1.id);
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).pinned, true);
  assert.deepEqual((await x.c.pinnedIn(CH)).map((m) => m.id), [x.relay.m1.id]);
  await x.c.pin(x.relay.m1.id, false);
  assert.equal(x.relay.written.at(-1)!.kind, 40011);
  await until(() => (x.c.store.pins.get(CH) ?? []).length === 0);
});

test("pins: a relay that refuses the kind does not take pins (Buzz's 'unknown event kind'); without NIP-CL nothing is sent", async () => {
  const x = await open({ nipCl: true, refuse: [40010, 40011] });
  opened.push(x);
  await assert.rejects(x.c.pin(x.relay.m1.id, true), /nimmt keine Pins an/);
  assert.equal(x.c.pins, false);
  const y = await open({ nipCl: false, refuse: [] });
  opened.push(y);
  assert.equal(y.c.pins, false);
  const before = y.relay.written.length;
  await assert.rejects(y.c.pin(y.relay.m1.id, true), /keine Pins/);
  assert.equal(y.relay.written.length, before, "nothing written");
});

test("a list signed by anyone but the relay is ignored", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  const fake = finalizeEvent({ kind: 30623, created_at: T + 99, tags: [["d", CH], ["h", CH], ["e", x.relay.m1.id]], content: "" }, bobSk);
  assert.equal(x.c.store.pinList(fake, RELAY), null);
  assert.equal(x.c.store.pinned(x.c.store.get(x.relay.m1.id)!), false);
});

test("forward as Buzz: note + quoted copy + buzz:forward snapshot, no link back; Buzz reads it; relay files are refused", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  const m = await x.c.forward(x.relay.m1.id, CH2, "Schau mal");
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 9);
  assert.equal(ev.pubkey, ALEX);
  assert.deepEqual(ev.tags.map((t) => t[0]), ["h", "buzz:forward"]);
  assert.equal(ev.tags[0][1], CH2);
  assert.ok(ev.content.startsWith("Schau mal\n\nForwarded message from Bob · "));
  assert.ok(ev.content.endsWith("\n\n> Erste Zeile\n> zweite Zeile"));
  const read = readForward(ev)!;
  assert.equal(read.note, "Schau mal");
  assert.equal(read.snapshot.id, x.relay.m1.id);
  assert.equal(read.snapshot.authorId, BOB);
  assert.equal(read.snapshot.channelId, CH);
  // Jeff draws it like Buzz: the note as text, the original as a card.
  assert.equal(m.text, "Schau mal");
  assert.equal(m.forward?.name, "Bob");
  assert.equal(m.forward?.text, "Erste Zeile\nzweite Zeile");
  // Forwarding the forward passes the original on, not the copy.
  await x.c.forward(m.id, CH2, "");
  assert.equal(readForward(x.relay.written.at(-1)!)!.snapshot.id, x.relay.m1.id);
  // A message with a file on Buzz's own store: Buzz uploads it again, Jeff says so and sends nothing.
  const host = new URL(x.url.replace(/^ws/, "http")).host;
  const withFile = finalizeEvent({ kind: 9, created_at: T + 30, tags: [["h", CH]], content: `![a.png](<http://${host}/media/abc.png>)` }, bobSk);
  x.c.store.message(withFile);
  const n = x.relay.written.length;
  await assert.rejects(x.c.forward(withFile.id, CH2, ""), /Anhang/);
  assert.equal(x.relay.written.length, n);
});

test("als ungelesen markieren: the channel counts as unread from that message, only in Jeff; reading it again ends the mark", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  x.c.store.mergeRead({ [CH]: T + 100 });
  assert.equal(x.c.store.unreadIn(CH, ALEX), 0);
  const n = x.relay.written.length;
  x.c.markUnread(x.relay.m2.id);
  assert.equal(x.c.store.unreadIn(CH, ALEX), 1, "from the marked message on");
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(x.relay.written.length, n, "nothing goes to Buzz");
  x.c.readPlace({ channel: CH });
  assert.equal(x.c.store.unreadIn(CH, ALEX), 0);
});

test("copy link is Buzz's own: https://<relay host>/open/message?channel=…&id=…", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  const host = new URL(x.url.replace(/^ws/, "http")).host;
  assert.equal(x.c.link(x.relay.m1.id), `https://${host}/open/message?channel=${CH}&id=${x.relay.m1.id}`);
});

test("typing as Buzz: Alex's event is scope only (h, in a thread e root 'reply'), once per 3 s; others' arrive live, his own are not shown", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await x.c.typing(CH, null);
  await x.c.typing(CH, null);
  const typed = x.relay.written.filter((e) => e.kind === 20002);
  assert.equal(typed.length, 1, "throttled to one per 3 s");
  assert.deepEqual(typed[0].tags, [["h", CH]]);
  assert.equal(typed[0].content, "");
  assert.equal(typed[0].pubkey, ALEX);
  await x.c.typing(CH, x.relay.m1.id);
  assert.deepEqual(x.relay.written.filter((e) => e.kind === 20002)[1].tags, [["h", CH], ["e", x.relay.m1.id, "", "reply"]]);
});
