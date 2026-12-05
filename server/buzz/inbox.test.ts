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
  const other = ev(RAF, "gen", 102, "@Mosesx nicht gemeint");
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
  assert.deepEqual(s.inboxFor(ALEX, 0), { dms: [], mentions: [] });
  assert.equal(s.unreadIn("dm1", ALEX), 0);
});
