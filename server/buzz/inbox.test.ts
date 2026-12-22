// The Eingang's Buzz part: DMs where the newest word is someone else's, and @-mentions Alex has not answered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BuzzStore } from "./store.ts";

const ALEX = "a".repeat(64);
const RAF = "b".repeat(64);
const JEFF = "c".repeat(64);
let n = 0;
const ev = (pubkey: string, ch: string, at: number, content: string, tags: string[][] = []) => ({ id: (++n).toString(16).padStart(64, "0"), pubkey, created_at: at, kind: 9, content, sig: "", tags: [["h", ch], ...tags] }) as any;

function store() {
  const s = new BuzzStore();
  s.channels.set("dm1", { id: "dm1", name: "", dm: true, priv: true, members: [ALEX, JEFF] });
  s.channels.set("dm2", { id: "dm2", name: "", dm: true, priv: true, members: [ALEX, RAF] });
  s.channels.set("gen", { id: "gen", name: "general", dm: false, priv: false, members: [ALEX, RAF, JEFF] });
  s.people.set(ALEX, { name: "Alex", bot: false });
  return s;
}

test("a DM is waiting until Alex writes back", () => {
  const s = store();
  s.message(ev(JEFF, "dm1", 100, "Test: Buzz-Karte im Eingang"));
  s.message(ev(RAF, "dm2", 100, "hi"));
  s.message(ev(ALEX, "dm2", 110, "hallo"));
  const { dms } = s.inboxFor(ALEX, 0);
  assert.deepEqual(dms.map((d) => d.ch), ["dm1"]);
});

test("a channel message that mentions Alex waits until he answers in that thread", () => {
  const s = store();
  const tagged = ev(RAF, "gen", 100, "kannst du schauen", [["p", ALEX]]);
  const named = ev(RAF, "gen", 101, "@Alex bitte");
  const other = ev(RAF, "gen", 102, "@Alexx nicht gemeint");
  [tagged, named, other].forEach((e) => s.message(e));
  assert.deepEqual(s.inboxFor(ALEX, 0).mentions.map((m) => m.id), [tagged.id, named.id]);
  s.message(ev(ALEX, "gen", 120, "mach ich", [["e", tagged.id, "", "root"]]));
  assert.deepEqual(s.inboxFor(ALEX, 0).mentions.map((m) => m.id), [named.id]);
});

test("what Alex read (in Buzz or Jeff) leaves the Eingang", () => {
  const s = store();
  const dm = ev(JEFF, "dm1", 100, "hallo");
  const men = ev(RAF, "gen", 100, "@Alex schau mal");
  [dm, men].forEach((e) => s.message(e));
  assert.equal(s.inboxFor(ALEX, 0).dms.length, 1);
  s.mergeRead({ dm1: 100, ["thread:" + men.id]: 100 });
  assert.deepEqual(s.inboxFor(ALEX, 0), { dms: [], mentions: [], threads: [] });
  assert.equal(s.unreadIn("dm1", ALEX), 0);
});

test("a followed thread waits with its newest reply until Alex reads or answers it", () => {
  const s = store();
  const root = ev(RAF, "gen", 100, "Plan für morgen");
  const r1 = ev(JEFF, "gen", 110, "Ich übernehme A", [["e", root.id, "", "root"]]);
  const r2 = ev(RAF, "gen", 120, "Und B?", [["e", root.id, "", "root"]]);
  [root, r1, r2].forEach((e) => s.message(e));
  assert.deepEqual(s.inboxFor(ALEX, 0).threads, []);
  s.follows.add(root.id);
  assert.deepEqual(s.inboxFor(ALEX, 0).threads.map((m) => m.id), [r2.id]);
  s.message(ev(ALEX, "gen", 130, "B mache ich", [["e", root.id, "", "root"]]));
  assert.deepEqual(s.inboxFor(ALEX, 0).threads, []);
  const r3 = ev(RAF, "gen", 140, "Danke", [["e", root.id, "", "root"]]);
  s.message(r3);
  assert.deepEqual(s.inboxFor(ALEX, 0).threads.map((m) => m.id), [r3.id]);
  s.mergeRead({ ["thread:" + root.id]: 140 });
  assert.deepEqual(s.inboxFor(ALEX, 0).threads, []);
});

test("a reaction can be found again to take it back", () => {
  const s = store();
  const m = ev(RAF, "gen", 100, "hi");
  s.message(m);
  const rx = { id: "f".repeat(64), pubkey: ALEX, created_at: 101, kind: 7, content: "👍", sig: "", tags: [["h", "gen"], ["e", m.id]] } as any;
  s.side(rx);
  assert.equal(s.reactionOf(m.id, "👍", ALEX), rx.id);
  assert.equal(s.reactionOf(m.id, "👀", ALEX), undefined);
});

test("imeta: an attachment's pixel size, type, bytes and name; junk is dropped", async () => {
  const { imeta } = await import("./store.ts");
  assert.deepEqual(imeta({ tags: [["imeta", "url https://r.example/media/a.png", "m image/png", "dim 1200x800", "size 2048", "filename a.png"], ["imeta", "url http://insecure/x.png"], ["imeta", "url https://r.example/b.mp4", "dim huge"]] }), [
    { url: "https://r.example/media/a.png", dim: "1200x800", m: "image/png", size: 2048, name: "a.png" },
    { url: "https://r.example/b.mp4" },
  ]);
});
