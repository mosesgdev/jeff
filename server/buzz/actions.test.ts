// Pins, forwarding, "als ungelesen markieren" and the Buzz link, end to end against a LOCAL fake relay with test
// keys (never Alex's relay or keys): NIP-11 over HTTP, NIP-42 auth, REQ/EOSE, EVENT/OK, live subscriptions, and
// the relay's own pin list (kind 30623) re-signed after each pin command, as Buzz's relay does (NIP-PM).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from "nostr-tools/pure";

const DATA = mkdtempSync(join(tmpdir(), "jeff-buzz-actions-"));
process.env.JEFF_DATA = DATA;
const { BuzzCommunity } = await import("./index.ts");
const { readForward } = await import("./forward.ts");
const nip44 = await import("nostr-tools/nip44");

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

type Opts = { nipCl: boolean; refuse: number[]; seed?: (m1: Event, m2: Event) => Event[] };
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
    // NIP-50 as a stand-in: a word anywhere; messages tagged "archiv" are only found by search (older than any load).
    (f.search ? String(f.search).toLowerCase().split(/\s+/).every((w) => ev.content.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((x) => x.startsWith(w))) : !ev.tags.some((t) => t[0] === "archiv")) &&
    Object.entries(f).every(([k, v]) => !k.startsWith("#") || ev.tags.some((t) => t[0] === k.slice(1) && (v as string[]).includes(t[1])));
  const add = (ev: Event) => {
    if (ev.kind >= 30000 && ev.kind < 40000) {
      const d = ev.tags.find((t) => t[0] === "d")?.[1];
      const i = events.findIndex((x) => x.kind === ev.kind && x.pubkey === ev.pubkey && x.tags.find((t) => t[0] === "d")?.[1] === d);
      if (i >= 0) events.splice(i, 1);
    }
    // NIP-09 as a relay applies it: an `a` coordinate removes that item's versions up to the deletion.
    if (ev.kind === 5)
      for (const [n, v] of ev.tags) {
        if (n !== "a") continue;
        const [k, pk, d] = v.split(":");
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i];
          if (String(e.kind) === k && e.pubkey === pk && e.pubkey === ev.pubkey && e.created_at <= ev.created_at && e.tags.some((t) => t[0] === "d" && t[1] === d)) events.splice(i, 1);
        }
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
  for (const ev of o.seed?.(m1, m2) ?? []) add(ev);
  add(sign({ kind: 9, tags: [["h", CH], ["archiv", "1"]], content: "Alter Vertrag von 2019", created_at: T - 86400 * 400 }, bobSk));
  const pins: string[] = [];
  const http = createServer((req, res) => {
    res.setHeader("Content-Type", "application/nostr+json");
    res.end(JSON.stringify({ name: "fake", self: RELAY, supported_nips: [1, 11, 29, 42, 50], supported_extensions: o.nipCl ? ["nip-cl"] : [] }));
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
        // NIP-29 commands as a Buzz relay answers them: the relay signs the channel's new 39000/39001/39002.
        const h = ev.tags.find((t) => t[0] === "h")?.[1];
        const st = (k: number, id: string) => events.filter((e) => e.kind === k && e.tags.some((t) => t[0] === "d" && t[1] === id)).at(-1);
        const ps = (e: Event | undefined) => (e?.tags ?? []).filter((t) => t[0] === "p").map((t) => t[1]);
        const at = Math.floor(Date.now() / 1000);
        const refuse = (why: string) => ws.send(JSON.stringify(["OK", ev.id, false, why]));
        if (ev.kind === 9007 && h) {
          const tg = (n: string) => ev.tags.find((t) => t[0] === n)?.[1];
          add(sign({ kind: 39000, tags: [["d", h], ["name", tg("name")!], [tg("visibility") === "private" ? "private" : "public"], ...(tg("about") ? [["about", tg("about")!]] : [])], content: "", created_at: at }));
          add(sign({ kind: 39001, tags: [["d", h], ["p", ev.pubkey, "owner"]], content: "", created_at: at }));
          add(sign({ kind: 39002, tags: [["d", h], ["p", ev.pubkey]], content: "", created_at: at }));
          return ws.send(JSON.stringify(["OK", ev.id, true, ""]));
        }
        if ((ev.kind === 9021 || ev.kind === 9022) && h) {
          if (ev.kind === 9021 && st(39000, h)?.tags.some((t) => t[0] === "private")) return refuse("restricted: private channel");
          const m = ps(st(39002, h)).filter((p) => p !== ev.pubkey);
          add(sign({ kind: 39002, tags: [["d", h], ...[...m, ...(ev.kind === 9021 ? [ev.pubkey] : [])].map((p) => ["p", p])], content: "", created_at: at }));
          return ws.send(JSON.stringify(["OK", ev.id, true, ""]));
        }
        if (ev.kind === 9002 && h) {
          const role = st(39001, h)?.tags.find((t) => t[0] === "p" && t[1] === ev.pubkey)?.[2];
          if (role !== "owner" && role !== "admin") return refuse("restricted: not an admin of this group");
          const old = st(39000, h)!;
          const set = new Map(ev.tags.filter((t) => ["name", "about", "archived"].includes(t[0])).map((t) => [t[0], t[1]]));
          add(sign({ kind: 39000, tags: [...old.tags.filter((t) => !set.has(t[0])), ...[...set].map(([k, v]) => [k, v])], content: "", created_at: at }));
          return ws.send(JSON.stringify(["OK", ev.id, true, ""]));
        }
        if (ev.kind === 41010) {
          const want = [...new Set([ev.pubkey, ...ps(ev)])].sort();
          if (want.length > 9) return refuse("invalid: a DM holds at most 9 people");
          const same = events.filter((e) => e.kind === 39000 && e.tags.some((t) => t[0] === "t" && t[1] === "dm")).map((e) => e.tags.find((t) => t[0] === "d")![1]).find((id) => ps(st(39002, id)).sort().join() === want.join());
          const id = same ?? randomUUID();
          if (!same) {
            add(sign({ kind: 39000, tags: [["d", id], ["t", "dm"], ["private"], ["hidden"]], content: "", created_at: at }));
            add(sign({ kind: 39002, tags: [["d", id], ...want.map((p) => ["p", p])], content: "", created_at: at }));
          }
          return ws.send(JSON.stringify(["OK", ev.id, true, `response:${JSON.stringify({ channel_id: id })}`]));
        }
        ws.send(JSON.stringify(["OK", ev.id, true, ""]));
        if (ev.kind === 40010 || ev.kind === 40011) {
          const ch = ev.tags.find((t) => t[0] === "h")![1];
          const id = ev.tags.find((t) => t[0] === "e")![1];
          const i = pins.indexOf(id);
          if (i >= 0) pins.splice(i, 1);
          if (ev.kind === 40010) pins.unshift(id);
          add(sign({ kind: 30623, tags: [["d", ch], ["h", ch], ...pins.map((p) => ["e", p])], content: "", created_at: Math.floor(Date.now() / 1000) }));
        } else if (ev.kind !== 30078 || ev.tags.some((t) => t[0] === "t" && t[1] === "thread-follows")) add(ev);
      }
    });
  });
  return {
    m1,
    m2,
    written,
    add,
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

// Saved items as Alex's Buzz writes them (kind 30300, NIP-44 to himself), for the seed.
const alexKey = () => nip44.v2.utils.getConversationKey(alexSk, ALEX);
const savedItem = (d: string, content: unknown, at: number, tags: string[][] = []) =>
  finalizeEvent({ kind: 30300, created_at: at, tags: [["d", d], ...tags], content: nip44.v2.encrypt(JSON.stringify(content), alexKey()) }, alexSk);
const target = (m: Event) => ({ eventId: m.id, channelId: CH, preview: m.content, authorPubkey: m.pubkey });
const D1 = "a".repeat(32), D2 = "b".repeat(32), D3 = "c".repeat(32);

test("Merken as Buzz: saving reopens the message's closed item (label kept), unsaving dismisses it; unreadable items are never written", async () => {
  const x = await open({
    nipCl: true,
    refuse: [],
    seed: (m1, m2) => [
      savedItem(D1, { target: target(m1), status: "cancelled", label: "reply" }, T + 30, [["expiration", String(T + 90 * 86400)]]),
      // An item with a field Buzz does not know: Jeff must not read it, so it never writes over it.
      savedItem(D2, { target: target(m2), status: "pending", colour: "rot" }, T + 31),
      // Encrypted to someone else: unreadable.
      finalizeEvent({ kind: 30300, created_at: T + 32, tags: [["d", D3]], content: nip44.v2.encrypt("{}", nip44.v2.utils.getConversationKey(bobSk, ALEX)) }, alexSk),
    ],
  });
  opened.push(x);
  await until(() => x.c.loaded);
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).saved, undefined, "a cancelled item is not saved");
  assert.equal(x.c.view(x.c.store.get(x.relay.m2.id)!).saved, undefined, "an unknown format counts as nothing");
  await x.c.save(x.relay.m1.id, true);
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 30300);
  assert.equal(ev.pubkey, ALEX);
  assert.deepEqual(ev.tags, [["d", D1]], "same item reopened, undated: d only");
  const body = JSON.parse(nip44.v2.decrypt(ev.content, alexKey()));
  assert.deepEqual(body, { target: target(x.relay.m1), status: "pending", label: "reply" });
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).saved, "saved");
  await x.c.save(x.relay.m1.id, true);
  assert.equal(x.relay.written.length, 1, "already saved: nothing more is written");
  await x.c.save(x.relay.m1.id, false);
  const off = x.relay.written.at(-1)!;
  assert.equal(off.tags[0][1], D1);
  assert.equal(off.tags[1][0], "expiration");
  assert.equal(JSON.parse(nip44.v2.decrypt(off.content, alexKey())).status, "cancelled");
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).saved, undefined);
  // Saving m2 writes a new item beside the unreadable one, never over it.
  await x.c.save(x.relay.m2.id, true);
  const fresh = x.relay.written.at(-1)!.tags[0][1];
  assert.match(fresh, /^[0-9a-f]{32}$/);
  assert.ok(![D1, D2, D3].includes(fresh));
  assert.ok(x.relay.written.every((e) => ![D2, D3].includes(e.tags[0][1])), "D2 and D3 untouched");
});

test("Merken live: an item saved on another device shows, with a due time as 'dated'; its deletion (kind 5, k 30300) takes it away", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const now = Math.floor(Date.now() / 1000);
  x.relay.add(savedItem(D1, { target: target(x.relay.m2), status: "pending" }, now, [["not_before", String(now + 3600)]]));
  await until(() => x.c.view(x.c.store.get(x.relay.m2.id)!).saved === "dated");
  x.relay.add(finalizeEvent({ kind: 5, created_at: now + 1, tags: [["a", `30300:${ALEX}:${D1}`], ["k", "30300"]], content: "" }, alexSk));
  await until(() => x.c.view(x.c.store.get(x.relay.m2.id)!).saved === undefined);
  assert.equal(x.relay.written.length, 0, "reading writes nothing");
});

test("Gespeichert as Buzz's Saved page: remind with a time and note, label, done, restore, dismiss, delete; save and mark unread", async () => {
  const x = await open({
    nipCl: true,
    refuse: [],
    seed: (m1) => [
      savedItem(D1, { target: target(m1), status: "pending", label: "keep" }, T + 30),
      // Unknown field: shown as nothing and never written over, also not by a change or a delete.
      savedItem(D2, { target: target(m1), status: "done", colour: "rot" }, T + 31, [["expiration", String(T + 90 * 86400)]]),
    ],
  });
  opened.push(x);
  await until(() => x.c.loaded);
  const read = (ev: Event) => JSON.parse(nip44.v2.decrypt(ev.content, alexKey()));
  const items = () => x.c.savedItems();
  assert.equal(items().length, 1, "the unreadable item is not listed");
  assert.equal(items()[0].msg?.id, x.relay.m1.id, "the message as the store has it");
  const due = Math.floor(Date.now() / 1000) + 3600;
  // Remind me: a due time and a note in one write; the label stays.
  await x.c.savedChange(D1, { notBefore: due, note: "  Angebot prüfen " });
  let ev = x.relay.written.at(-1)!;
  assert.deepEqual(ev.tags, [["d", D1], ["not_before", String(due)]]);
  assert.deepEqual(read(ev), { target: target(x.relay.m1), note: "Angebot prüfen", status: "pending", label: "keep" });
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).saved, "dated");
  // Change label, then remove the due time.
  await x.c.savedChange(D1, { label: "to-do" });
  assert.equal(read(x.relay.written.at(-1)!).label, "to-do");
  assert.deepEqual(x.relay.written.at(-1)!.tags[1], ["not_before", String(due)], "the due time stays");
  await x.c.savedChange(D1, { notBefore: null });
  assert.deepEqual(x.relay.written.at(-1)!.tags, [["d", D1]]);
  await assert.rejects(x.c.savedChange(D1, { label: "Nicht gültig" }), /unknown label/);
  // Done: expiration, no due time; Restore: pending again, label and note kept.
  await x.c.savedChange(D1, { status: "done" });
  ev = x.relay.written.at(-1)!;
  assert.equal(ev.tags[1][0], "expiration");
  assert.equal(read(ev).status, "done");
  await x.c.savedChange(D1, { status: "pending" });
  assert.deepEqual(read(x.relay.written.at(-1)!), { target: target(x.relay.m1), note: "Angebot prüfen", status: "pending", label: "to-do" });
  // Another device changed the item meanwhile: Jeff reads the relay's head first and keeps its edit.
  x.relay.add(savedItem(D1, { target: target(x.relay.m1), note: "vom Handy", status: "pending", label: "follow-up" }, Math.floor(Date.now() / 1000) + 5));
  await x.c.savedChange(D1, { notBefore: due });
  assert.deepEqual(read(x.relay.written.at(-1)!), { target: target(x.relay.m1), note: "vom Handy", status: "pending", label: "follow-up" });
  // A pending item is not deleted; a dismissed one is (kind 5, a + k, nothing else).
  const n = x.relay.written.length;
  assert.deepEqual(await x.c.savedDelete([D1]), { deleted: [], kept: [D1] });
  assert.equal(x.relay.written.length, n);
  await x.c.savedChange(D1, { status: "cancelled" });
  assert.deepEqual(await x.c.savedDelete([D1]), { deleted: [D1], kept: [] });
  const del = x.relay.written.at(-1)!;
  assert.equal(del.kind, 5);
  assert.deepEqual(del.tags, [["a", `30300:${ALEX}:${D1}`], ["k", "30300"]]);
  assert.equal(items().length, 0);
  // The unreadable item: no change, no deletion.
  await assert.rejects(x.c.savedChange(D2, { status: "pending" }), /nicht lesen/);
  await x.c.savedDelete([D2]);
  assert.ok(x.relay.written.every((e) => !e.tags.some((t) => t[1] === D2 || t[1]?.endsWith(D2))), "D2 untouched");
  // Save and mark unread: a new item with label and due time, and the channel unread from that message.
  await x.c.save(x.relay.m2.id, true, { unread: true, label: "follow-up", notBefore: due });
  ev = x.relay.written.at(-1)!;
  assert.equal(read(ev).label, "follow-up");
  assert.deepEqual(ev.tags[1], ["not_before", String(due)]);
  assert.equal(x.c.store.unreadMarks[CH], x.relay.m2.created_at);
});

test("search as Buzz: operators, Jeff's messages at once, the relay's NIP-50 search for older ones; nothing is written or kept", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const ids = async (q: string, inCh?: string) => (await x.c.search(q, inCh)).messages.map((m) => m.id);
  assert.deepEqual(await ids("zweite"), [x.relay.m1.id], "a word, on the device");
  assert.deepEqual(await ids("Zeil"), [x.relay.m1.id], "the start of a word");
  assert.deepEqual(await ids("eil"), [x.relay.m1.id], "the middle of a word: Buzz's device index finds it, after the word hits");
  assert.deepEqual(await ids('"noch eine"'), [x.relay.m2.id], "a phrase");
  assert.deepEqual(await ids("Nachricht -noch"), [], "-word excludes");
  assert.deepEqual(await ids("from:Bob"), [x.relay.m2.id, x.relay.m1.id], "a filter alone reads newest first");
  assert.deepEqual(await ids("from:me"), []);
  assert.deepEqual((await x.c.search("from:Niemand zeile")).ambiguous, "from");
  assert.deepEqual(await ids("in:#zwei zeile"), []);
  assert.deepEqual(await ids("in:#eins zeile"), [x.relay.m1.id]);
  assert.deepEqual(await ids("zeile", CH2), [], "the view's channel");
  const old = await x.c.search("Vertrag");
  assert.equal(old.messages.length, 1, "found by the relay's search");
  assert.equal(old.messages[0].text, "Alter Vertrag von 2019");
  assert.equal(x.c.store.get(old.messages[0].id), undefined, "a relay hit is not kept in the channel");
  const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
  assert.deepEqual(await ids(`Vertrag before:${day(T - 86400 * 200)}`), [old.messages[0].id]);
  assert.deepEqual(await ids(`Vertrag after:${day(T - 86400 * 200)}`), []);
  assert.deepEqual(await ids("ab"), [], "too short for a prefix search");
  assert.equal(x.relay.written.length, 0, "searching writes nothing");
});

test("status and presence live as Buzz: a new 30315 replaces the status, a 20001 shows online or away for 75 s; profiles keep tz and about", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded && !!x.c.store.people.get(BOB)?.name);
  const at = Math.floor(Date.now() / 1000);
  x.relay.add(finalizeEvent({ kind: 30315, tags: [["d", "general"], ["emoji", "🌴"]], content: "Urlaub", created_at: at }, bobSk));
  await until(() => x.c.store.personView(BOB)?.status?.text === "Urlaub");
  assert.equal(x.c.store.personView(BOB)?.status?.emoji, "🌴");
  x.relay.add(finalizeEvent({ kind: 20001, tags: [], content: JSON.stringify({ status: "away" }), created_at: at }, bobSk));
  await until(() => x.c.store.personView(BOB)?.presence === "away");
  x.relay.add(finalizeEvent({ kind: 20001, tags: [], content: "online", created_at: at }, bobSk));
  await until(() => x.c.store.personView(BOB)?.presence === "online");
  assert.equal(x.c.store.presenceView(BOB, Date.now() + 76_000), undefined, "presence runs out");
  x.relay.add(finalizeEvent({ kind: 20001, tags: [], content: "offline", created_at: at }, bobSk));
  await until(() => !x.c.store.personView(BOB)?.presence);
  x.relay.add(finalizeEvent({ kind: 0, tags: [], content: JSON.stringify({ name: "Bob", tz: "Europe/Vienna", about: "Baut Häuser." }), created_at: at }, bobSk));
  x.c.store.profile(finalizeEvent({ kind: 0, tags: [], content: JSON.stringify({ name: "Bob", tz: "Mars/Olympus", about: "  " }), created_at: at }, bobSk));
  assert.equal(x.c.store.people.get(BOB)?.tz, undefined, "an unknown zone is none");
  assert.equal(x.c.store.people.get(BOB)?.about, undefined);
  x.c.store.profile(finalizeEvent({ kind: 0, tags: [], content: JSON.stringify({ name: "Bob", tz: "Europe/Vienna", about: "Baut Häuser." }), created_at: at }, bobSk));
  assert.equal(x.c.store.people.get(BOB)?.tz, "Europe/Vienna");
  assert.equal(x.c.store.people.get(BOB)?.about, "Baut Häuser.");
  assert.equal(x.relay.written.length, 0, "reading only: Jeff sends no presence");
});

test("fuzzy search as Buzz's device index: letters in order find messages Jeff holds, after the word hits; the author's name counts", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded && !!x.c.store.people.get(BOB)?.name);
  const ids = (r: { messages: { id: string }[] }) => r.messages.map((m) => m.id);
  // "Erste Zeile\nzweite Zeile" (m1), "Noch eine Nachricht" (m2)
  assert.deepEqual(ids(await x.c.search("nchrcht")), [x.relay.m2.id], "letters in order, within neighbouring words");
  assert.deepEqual(ids(await x.c.search("zweite")), [x.relay.m1.id], "a word hit");
  assert.deepEqual(ids(await x.c.search("nrz")), [], "letters spread over a sentence find nothing");
  assert.deepEqual(ids(await x.c.search("bob zeile")), [x.relay.m1.id], "the author's name with a word");
  assert.deepEqual(ids(await x.c.search("nchrcht !noch")), [], "!word excludes");
  assert.equal(x.relay.written.length, 0);
});

test("thread titles as Buzz: one well-formed thread-title tag on a top-level 9 marks it; the author's edit decides; replies claim nothing", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const at = Math.floor(Date.now() / 1000);
  const t = finalizeEvent({ kind: 9, tags: [["h", CH], ["thread-title", "1"]], content: "Release vorbereiten", created_at: at }, bobSk);
  const two = finalizeEvent({ kind: 9, tags: [["h", CH], ["thread-title", "1"], ["thread-title", "1"]], content: "Doppelt", created_at: at }, bobSk);
  const reply = finalizeEvent({ kind: 9, tags: [["h", CH], ["e", t.id, "", "root"], ["thread-title", "1"]], content: "Antwort", created_at: at }, bobSk);
  for (const e of [t, two, reply]) x.relay.add(e);
  await until(() => !!x.c.store.get(reply.id));
  assert.equal(x.c.store.get(t.id)?.title, "original");
  assert.equal(x.c.store.get(two.id)?.title, undefined, "a repeated tag claims nothing");
  assert.equal(x.c.store.get(reply.id)?.title, undefined, "a reply claims nothing");
  x.relay.add(finalizeEvent({ kind: 40003, tags: [["h", CH], ["e", t.id], ["thread-title", "0"]], content: "Release vorbereiten", created_at: at + 1 }, bobSk));
  await until(() => !x.c.store.get(t.id)?.title);
  x.relay.add(finalizeEvent({ kind: 40003, tags: [["h", CH], ["e", t.id], ["thread-title", "1"]], content: "Release 2.4 vorbereiten", created_at: at + 2 }, bobSk));
  await until(() => x.c.store.get(t.id)?.title === "edit");
});

test("own status as Buzz: one line with emoji and expiration, dated after the current one; clearing writes an empty one; bad input never goes out", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const at = Math.floor(Date.now() / 1000);
  // A status from another device, dated a little ahead: the new one comes after it.
  x.relay.add(finalizeEvent({ kind: 30315, tags: [["d", "general"]], content: "alt", created_at: at + 60 }, alexSk));
  await x.c.setStatus("Im Urlaub", "🌴", at + 3600);
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 30315);
  assert.equal(ev.pubkey, ALEX);
  assert.equal(ev.content, "Im Urlaub");
  assert.deepEqual(ev.tags, [["d", "general"], ["emoji", "🌴"], ["expiration", String(at + 3600)]]);
  assert.equal(ev.created_at, at + 61);
  assert.equal(x.c.store.statuses.get(ALEX)?.text, "Im Urlaub");
  const n = x.relay.written.length;
  await assert.rejects(x.c.setStatus("x".repeat(101), "", null), /100 Zeichen/);
  await assert.rejects(x.c.setStatus("zwei\nZeilen", "", null), /100 Zeichen/);
  await assert.rejects(x.c.setStatus("vorbei", "", at - 10), /Zukunft/);
  assert.equal(x.relay.written.length, n, "nothing went out");
  await x.c.setStatus("", "", at + 99);
  assert.deepEqual(x.relay.written.at(-1)!.tags, [["d", "general"]], "cleared, without an expiration");
  assert.equal(x.relay.written.at(-1)!.content, "");
});

test("Canvas as Buzz: the channel's newest kind 40100 is read, an empty one has no content, nothing is written", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  assert.deepEqual(await x.c.canvas(CH), { id: null, content: "", at: 0, by: "", canWrite: true }, "no Canvas yet, Alex may start one");
  const at = Math.floor(Date.now() / 1000);
  x.relay.add(finalizeEvent({ kind: 40100, tags: [["h", CH]], content: "# Plan\n\nAlt", created_at: at - 100 }, bobSk));
  const head = finalizeEvent({ kind: 40100, tags: [["h", CH]], content: "# Plan\n\n- Neu", created_at: at - 10 }, bobSk);
  x.relay.add(head);
  x.relay.add(finalizeEvent({ kind: 40100, tags: [["h", CH], ["h", CH2]], content: "zwei Kanäle", created_at: at - 5 }, bobSk));
  x.relay.add(finalizeEvent({ kind: 40100, tags: [["h", CH2]], content: "   ", created_at: at }, bobSk));
  assert.deepEqual(await x.c.canvas(CH), { id: head.id, content: "# Plan\n\n- Neu", at: at - 10, by: "Bob", canWrite: true }, "a Canvas naming two channels is none of them");
  assert.equal((await x.c.canvas(CH2)).content.trim(), "", "an empty Canvas has no content");
  await assert.rejects(x.c.canvas("fremd"), /Kanal unbekannt/);
  assert.deepEqual((await x.c.canvasHistory(CH)).map((v) => v.content), ["# Plan\n\n- Neu", "# Plan\n\nAlt"]);
  assert.equal(x.relay.written.length, 0, "reading writes nothing");
});

test("Canvas saving as Buzz: only over the version the draft began from, expected-revision, restore marks others' versions, members only", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const at = Math.floor(Date.now() / 1000);
  const old = finalizeEvent({ kind: 40100, tags: [["h", CH]], content: "Bobs Fassung", created_at: at - 100 }, bobSk);
  x.relay.add(old);
  // A draft that began before Bob saved: refused, nothing goes out.
  await assert.rejects(x.c.canvasSave(CH, "Mein Entwurf", null), /inzwischen geändert/);
  await assert.rejects(x.c.canvasSave(CH, "x".repeat(256 * 1024 + 1), old.id), /256 KiB/);
  assert.equal(x.relay.written.length, 0);
  const saved = await x.c.canvasSave(CH, "Meine Fassung", old.id);
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 40100);
  assert.equal(ev.pubkey, ALEX, "saved as Alex");
  assert.deepEqual(ev.tags, [["h", CH], ["expected-revision", old.id]]);
  assert.equal(saved.id, ev.id);
  assert.equal((await x.c.canvas(CH)).id, ev.id);
  // Within the same second Buzz waits; then restoring Bob's version carries the unapproved mark.
  await assert.rejects(x.c.canvasSave(CH, "noch mal", ev.id), /Sekunde/);
  await new Promise((r) => setTimeout(r, 1100));
  await assert.rejects(x.c.canvasSave(CH, "nicht Bobs Text", ev.id, old.id), /gibt es nicht/);
  await x.c.canvasSave(CH, "Bobs Fassung", ev.id, old.id);
  const back = x.relay.written.at(-1)!;
  assert.deepEqual(back.tags, [["h", CH], ["expected-revision", ev.id], ["canvas-instructions", "unapproved"]]);
  assert.equal((await x.c.canvasHistory(CH)).find((v) => v.id === back.id)?.unapproved, true);
  // Restoring Alex's own version is no instruction from someone else.
  await new Promise((r) => setTimeout(r, 1100));
  await x.c.canvasSave(CH, "Meine Fassung", back.id, ev.id);
  assert.deepEqual(x.relay.written.at(-1)!.tags, [["h", CH], ["expected-revision", back.id]]);
  // Not a member: no editing.
  x.relay.add(finalizeEvent({ kind: 39000, tags: [["d", "kanal-drei"], ["name", "drei"]], content: "", created_at: at }, relaySk));
  x.relay.add(finalizeEvent({ kind: 39002, tags: [["d", "kanal-drei"], ["p", BOB]], content: "", created_at: at }, relaySk));
  await until(() => x.c.store.channels.has("kanal-drei"));
  assert.equal((await x.c.canvas("kanal-drei")).canWrite, false);
  const n = x.relay.written.length;
  await assert.rejects(x.c.canvasSave("kanal-drei", "fremd", null), /nicht bearbeiten/);
  assert.equal(x.relay.written.length, n);
});

test("channels as Buzz: create (open, with description), archive and unarchive as owner; bad names never go out", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  assert.equal(x.c.groups, true, "NIP-29 listed");
  await assert.rejects(x.c.createChannel({ name: " # ", priv: false }), /1 bis 120/);
  assert.equal(x.relay.written.length, 0, "a bad name writes nothing");
  const id = await x.c.createChannel({ name: "#  Neu-Kanal ", about: " Wofür er ist ", priv: false });
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 9007);
  assert.equal(ev.pubkey, ALEX, "as Alex");
  assert.deepEqual(ev.tags, [["h", id], ["name", "Neu-Kanal"], ["visibility", "open"], ["channel_type", "stream"], ["about", "Wofür er ist"]]);
  assert.match(id, /^[0-9a-f-]{36}$/);
  const ch = x.c.store.channels.get(id)!;
  assert.ok(ch.members.includes(ALEX), "Alex is in it once the relay says so");
  assert.equal(ch.about, "Wofür er ist");
  const d = await x.c.details(id);
  assert.equal(d.role, "owner");
  assert.equal(d.canArchive, true);
  assert.equal(d.canLeave, false, "the last owner cannot leave");
  await assert.rejects(x.c.lifecycle("leave", id), /Inhaberschaft/);
  await x.c.lifecycle("archive", id);
  assert.deepEqual(x.relay.written.at(-1)!.tags, [["h", id], ["archived", "true"]]);
  assert.equal(x.c.store.channels.get(id)!.archived, true);
  await assert.rejects(x.c.editDetails(id, { name: "x", about: "" }), /archivierter Kanal/);
  await x.c.lifecycle("unarchive", id);
  assert.equal(x.c.store.channels.get(id)!.archived, undefined);
  await x.c.editDetails(id, { name: "umbenannt", about: "neu" });
  assert.equal(x.c.store.channels.get(id)!.name, "umbenannt");
  const priv = await x.c.createChannel({ name: "geheim", priv: true });
  assert.equal(x.relay.written.at(-1)!.tags[2][1], "private");
  assert.equal(x.c.store.channels.get(priv)!.priv, true);
});

test("channels as Buzz: open channels to join, join and leave; no edits without a role; a refusal comes back in words", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const sign = (t: { kind: number; tags: string[][] }) => finalizeEvent({ created_at: Math.floor(Date.now() / 1000), content: "", ...t }, relaySk);
  x.relay.add(sign({ kind: 39000, tags: [["d", "offen"], ["name", "offen"], ["public"]] }));
  x.relay.add(sign({ kind: 39001, tags: [["d", "offen"], ["p", BOB, "owner"]] }));
  x.relay.add(sign({ kind: 39002, tags: [["d", "offen"], ["p", BOB]] }));
  x.relay.add(sign({ kind: 39000, tags: [["d", "zu"], ["name", "zu"], ["private"]] }));
  await until(() => x.c.store.channels.has("offen") && x.c.store.channels.has("zu"));
  assert.deepEqual(x.c.openChannels().map((c) => c.id), ["offen"], "open and not joined; private ones are not offered");
  await x.c.lifecycle("join", "offen");
  assert.equal(x.relay.written.at(-1)!.kind, 9021);
  assert.ok(x.c.store.channels.get("offen")!.members.includes(ALEX));
  assert.deepEqual(x.c.openChannels(), []);
  const before = x.relay.written.length;
  await assert.rejects(x.c.editDetails("offen", { name: "meins", about: "" }), /nicht mehr bearbeiten/);
  await assert.rejects(x.c.lifecycle("archive", "offen"), /darfst du hier nicht/);
  assert.equal(x.relay.written.length, before, "refused before anything is written");
  await x.c.lifecycle("leave", "offen");
  assert.equal(x.relay.written.at(-1)!.kind, 9022);
  assert.ok(!x.c.store.channels.get("offen")!.members.includes(ALEX));
  await assert.rejects(x.c.lifecycle("join", "zu"), /kann man gerade nicht beitreten/);
});

test("DMs as Buzz: kind 41010 with p tags and a fresh client id; the relay names the DM, the same people get the same one", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded);
  const id = await x.c.openDm([BOB]);
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 41010);
  assert.deepEqual(ev.tags.slice(0, 2), [["p", BOB], ["history", "include"]]);
  assert.equal(ev.tags[2][0], "client");
  const ch = x.c.store.channels.get(id)!;
  assert.equal(ch.dm, true);
  assert.deepEqual([...ch.members].sort(), [ALEX, BOB].sort());
  assert.equal(await x.c.openDm([BOB, ALEX]), id, "the same people, the same DM (Alex is not named)");
  assert.notEqual(x.relay.written.at(-1)!.tags.find((t) => t[0] === "client")![1], ev.tags[2][1]);
  await assert.rejects(x.c.openDm([]), /1 bis 8/);
  const many = Array.from({ length: 9 }, () => getPublicKey(generateSecretKey()));
  await assert.rejects(x.c.openDm(many), /1 bis 8/);
  const people = await x.c.people("bo");
  assert.equal(people[0]?.name, "Bob", "people Jeff knows, a DM partner first");
});

// Activity and thread follows (activity.ts): rows from the relay's events, and follow choices synced through Jeff's
// own thread-follows slot, NIP-44 to Alex himself, never over Buzz Desktop's slot and never over one Jeff cannot read.
const DM = randomUUID();
const conv = (sk: Uint8Array) => nip44.v2.utils.getConversationKey(sk, getPublicKey(sk));
const DESK = "d".repeat(32);
test("activity: a DM, a mention, a thread Alex took part in, reactions to his message; Buzz's unfollow wins", async () => {
  let reply!: Event, mine!: Event;
  const x = await open({
    nipCl: true,
    refuse: [],
    seed: (m1) => {
      const s = (t: { kind: number; tags: string[][]; content: string; created_at?: number }, sk: Uint8Array) => finalizeEvent({ created_at: T + 100, ...t }, sk);
      mine = s({ kind: 9, tags: [["h", CH]], content: "Von Alex", created_at: T + 30 }, alexSk);
      reply = s({ kind: 9, tags: [["h", CH], ["e", m1.id, "", "root"]], content: "Alex antwortet", created_at: T + 40 }, alexSk);
      return [
        mine,
        reply,
        s({ kind: 9, tags: [["h", CH], ["e", m1.id, "", "root"]], content: "Bob antwortet wieder", created_at: T + 60 }, bobSk),
        s({ kind: 9, tags: [["h", CH], ["p", ALEX]], content: "@Alex schau mal", created_at: T + 70 }, bobSk),
        s({ kind: 7, tags: [["h", CH], ["e", mine.id], ["p", ALEX]], content: "👍", created_at: T + 80 }, bobSk),
        finalizeEvent({ kind: 39000, created_at: T, tags: [["d", DM], ["t", "dm"], ["private"], ["hidden"]], content: "" }, relaySk),
        finalizeEvent({ kind: 39002, created_at: T, tags: [["d", DM], ["p", ALEX], ["p", BOB]], content: "" }, relaySk),
        s({ kind: 9, tags: [["h", DM]], content: "Hallo im DM", created_at: T + 90 }, bobSk),
      ];
    },
  });
  opened.push(x);
  await until(() => !!x.c.store.get(x.relay.m1.id) && x.c.activity().length >= 4);
  const rows = x.c.activity();
  const kinds = rows.map((r) => r.kind).sort();
  assert.deepEqual(kinds, ["dm", "mention", "reaction", "thread"]);
  const th = rows.find((r) => r.kind === "thread")!;
  assert.equal(th.root, x.relay.m1.id);
  assert.equal(th.msg.text, "Bob antwortet wieder");
  assert.equal(th.following, true, "taking part follows the thread");
  const rx = rows.find((r) => r.kind === "reaction")!;
  assert.deepEqual(rx.emoji, ["👍"]);
  assert.equal(rx.by![0].name, "Bob");
  assert.equal(rx.unread, false, "reactions are never unread");
  assert.equal(rows.find((r) => r.kind === "dm")!.msg.text, "Hallo im DM");
  assert.equal(rows[0].kind, "dm", "newest first");
  // Buzz Desktop unfollows the thread (its own slot): the row goes.
  const plain = JSON.stringify({ v: 1, client_id: "desk", threads: { [`${CH}:${x.relay.m1.id}`]: { follow: false, at: T + 500 } } });
  x.relay.add(finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [["d", `thread-follows:${DESK}`], ["t", "thread-follows"]], content: nip44.v2.encrypt(plain, conv(alexSk)) }, alexSk));
  await until(() => !x.c.activity().some((r) => r.kind === "thread"));
  assert.equal(x.c.view(x.c.store.get(x.relay.m1.id)!).followed, undefined);
});

test("follow: Jeff writes only its own slot, keeps unknown fields, refuses an unreadable one, backs up first", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => !!x.c.store.get(x.relay.m1.id));
  const desk = finalizeEvent({ kind: 30078, created_at: T + 5, tags: [["d", `thread-follows:${DESK}`], ["t", "thread-follows"]], content: nip44.v2.encrypt(JSON.stringify({ v: 1, client_id: "desk", threads: {} }), conv(alexSk)) }, alexSk);
  x.relay.add(desk);
  const r = await x.c.follow(x.relay.m2.id, true);
  assert.equal(r.synced, true);
  const ev = x.relay.written.at(-1)!;
  assert.equal(ev.kind, 30078);
  assert.equal(ev.pubkey, ALEX);
  const d = ev.tags.find((t) => t[0] === "d")![1];
  assert.match(d, /^thread-follows:[0-9a-f]{32}$/);
  assert.notEqual(d, `thread-follows:${DESK}`, "never Buzz Desktop's slot");
  assert.deepEqual(ev.tags.filter((t) => t[0] === "t"), [["t", "thread-follows"]]);
  const body = JSON.parse(nip44.v2.decrypt(ev.content, conv(alexSk)));
  assert.equal(body.v, 1);
  assert.match(body.client_id, /^jeff-/);
  assert.equal(body.threads[`${CH}:${x.relay.m2.id}`].follow, true);
  assert.equal(x.c.store.followed(x.relay.m2.id), true);
  const { readdirSync } = await import("node:fs");
  assert.equal(readdirSync(join(DATA, "buzz-follows-backup")).filter((f) => f.startsWith("test-")).length >= 1, true, "raw slots saved before the first write");
  // Another client of Jeff's (or a newer Jeff) added fields: they stay.
  const extra = JSON.stringify({ ...body, note: "bleibt", threads: { ...body.threads, [`${CH}:${x.relay.m2.id}`]: { ...body.threads[`${CH}:${x.relay.m2.id}`], why: "auch" } } });
  x.relay.add(finalizeEvent({ kind: 30078, created_at: ev.created_at + 1, tags: [["d", d], ["t", "thread-follows"]], content: nip44.v2.encrypt(extra, conv(alexSk)) }, alexSk));
  await x.c.follow(x.relay.m1.id, true);
  const body2 = JSON.parse(nip44.v2.decrypt(x.relay.written.at(-1)!.content, conv(alexSk)));
  assert.equal(body2.note, "bleibt");
  assert.equal(body2.threads[`${CH}:${x.relay.m2.id}`].why, "auch");
  assert.equal(body2.threads[`${CH}:${x.relay.m1.id}`].follow, true);
  // A slot Jeff cannot read: nothing is written, Alex is told, the choice holds in Jeff.
  x.relay.add(finalizeEvent({ kind: 30078, created_at: x.relay.written.at(-1)!.created_at + 1, tags: [["d", d], ["t", "thread-follows"]], content: nip44.v2.encrypt(JSON.stringify({ v: 2, anders: true }), conv(alexSk)) }, alexSk));
  const n = x.relay.written.length;
  const r3 = await x.c.follow(x.relay.m1.id, false);
  assert.equal(r3.synced, false);
  assert.match(r3.note!, /unbekanntes Format/);
  assert.equal(x.relay.written.length, n, "nothing written");
  assert.equal(x.c.store.followed(x.relay.m1.id), false);
});

test("block 3: community emoji (set, reaction with its picture, text tags), broadcast reply, agent envelope, diff, quiet agents", async () => {
  const x = await open({
    nipCl: true,
    refuse: [],
    seed: (m1) => [
      finalizeEvent({ kind: 30030, created_at: T, tags: [["d", "buzz:custom-emoji"], ["emoji", "party_bee", "https://relay.example.test/media/bee.png"]], content: "" }, bobSk),
      finalizeEvent({ kind: 40002, created_at: T + 50, tags: [["h", CH], ["audience", "details"]], content: JSON.stringify({ content: "Bericht vom Agenten", extra: 1 }) }, bobSk),
      finalizeEvent({ kind: 40008, created_at: T + 51, tags: [["h", CH], ["file", "a.ts"], ["commit", "abc1234"], ["truncated", "true"]], content: "-a\n+b" }, bobSk),
      finalizeEvent({ kind: 9, created_at: T + 52, tags: [["h", CH], ["audience", "agents"], ["p", ALEX]], content: "@Alex nur unter Agenten" }, bobSk),
      finalizeEvent({ kind: 9, created_at: T + 53, tags: [["h", CH], ["e", m1.id, "", "root"], ["broadcast", "1"]], content: "auch im Kanal" }, bobSk),
    ],
  });
  opened.push(x);
  await until(() => x.c.store.channelMessages(CH).some((m) => m.text === "auch im Kanal"));
  assert.deepEqual(x.c.emoji(), [{ code: "party_bee", url: "https://relay.example.test/media/bee.png" }]);
  const list = x.c.store.channelMessages(CH);
  const env = list.find((m) => m.kind === 40002)!;
  assert.equal(env.text, "Bericht vom Agenten", "the envelope's content");
  assert.equal(env.audience, "details");
  const diff = list.find((m) => m.kind === 40008)!;
  assert.deepEqual(diff.diff, { file: "a.ts", repo: undefined, commit: "abc1234", description: undefined, truncated: true });
  assert.ok(list.find((m) => m.text === "auch im Kanal")!.broadcast, "a broadcast reply is in the channel list");
  assert.equal(x.c.activity().some((r) => r.msg.text.includes("nur unter Agenten")), false, "agent coordination never notifies");
  // A reaction with a community emoji goes as :code: with its picture; an unknown one is refused.
  await x.c.react(x.relay.m1.id, ":party_bee:");
  const rx = x.relay.written.at(-1)!;
  assert.equal(rx.content, ":party_bee:");
  assert.deepEqual(rx.tags.find((t) => t[0] === "emoji"), ["emoji", "party_bee", "https://relay.example.test/media/bee.png"]);
  await assert.rejects(x.c.react(x.relay.m1.id, ":gibtsnicht:"), /unbekanntes Emoji/);
  // A thread reply also to the channel, with the emoji it names.
  await x.c.send(CH, "Ja :party_bee:", x.relay.m1.id, [], true);
  const sent = x.relay.written.at(-1)!;
  assert.deepEqual(sent.tags.filter((t) => t[0] === "broadcast"), [["broadcast", "1"]]);
  assert.deepEqual(sent.tags.find((t) => t[0] === "emoji"), ["emoji", "party_bee", "https://relay.example.test/media/bee.png"]);
  await x.c.send(CH, "ohne", undefined, [], true);
  assert.equal(x.relay.written.at(-1)!.tags.some((t) => t[0] === "broadcast"), false, "only a reply can be broadcast");
});

test("block 5: picked mentions notify (p), '@.' names quietly (mention, never p), someone outside is added first (9000)", async () => {
  const x = await open({ nipCl: true, refuse: [] });
  opened.push(x);
  await until(() => x.c.loaded && !!x.c.store.people.get(BOB)?.name);
  // Bob is not in kanal-zwei: added (kind 9000, h + p) before the message, which then notifies him.
  await x.c.send(CH2, "@Bob schau bitte", undefined, [], false, { mentions: [BOB], add: [BOB] });
  const [add, m] = x.relay.written.slice(-2);
  assert.equal(add.kind, 9000);
  assert.deepEqual(add.tags, [["h", CH2], ["p", BOB]]);
  assert.equal(m.kind, 9);
  assert.deepEqual(m.tags.filter((t) => t[0] === "p"), [["p", BOB]]);
  // Named without notifying: the text still says "@Bob", the name scan does not tag him.
  await x.c.send(CH, "@Bob nur zur Info", undefined, [], false, { quiet: [BOB] });
  const q = x.relay.written.at(-1)!;
  assert.deepEqual(q.tags.filter((t) => t[0] === "p" || t[0] === "mention"), [["mention", BOB]]);
  assert.deepEqual(x.c.store.get(q.id)?.refs, [BOB]);
  assert.deepEqual(x.c.store.get(q.id)?.mentions, []);
  // Not picked and not a member: no p tag, nobody added.
  const n = x.relay.written.length;
  await x.c.send(CH2, "@Bob ohne Haken", undefined, [], false, { mentions: [BOB] });
  assert.equal(x.relay.written.length, n + 1, "no 9000 without Alex's choice");
  assert.equal(x.relay.written.at(-1)!.tags.some((t) => t[0] === "p"), false);
  await assert.rejects(x.c.send(CH, "zu viele", undefined, [], false, { quiet: Array.from({ length: 33 }, (_, i) => i.toString(16).padStart(64, "0")) }), /32/);
});
