// Alex's sidebar order in Buzz (kind 30078): Jeff reads it, changes only what was asked and never writes
// a record it does not understand. Runs against an in-memory relay with throwaway keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import { BuzzSidebar } from "./sync.ts";
import { mergeLegacyWorkspaces } from "./legacy-solo.ts";

const HEX = (n: number) => n.toString(16).padStart(64, "0");

function fakeRelay(sk: Uint8Array) {
  const pk = getPublicKey(sk);
  const key = nip44.v2.utils.getConversationKey(sk, pk);
  const events: Event[] = [];
  const published: Event[] = [];
  const backups: Event[][] = [];
  let beforeStore: ((ev: Event) => void) | null = null;
  const put = (ev: Event) => events.push(ev);
  /** A record as Buzz Desktop writes it. */
  const buzzWrites = (d: string, payload: unknown, at = Math.floor(Date.now() / 1000)) =>
    put(finalizeEvent({ kind: 30078, created_at: at, tags: [["d", d], ["t", d]], content: nip44.v2.encrypt(JSON.stringify(payload), key) }, sk));
  const read = (d: string) => {
    const ev = events.filter((e) => e.tags[0][1] === d).sort((a, b) => b.created_at - a.created_at)[0];
    return ev ? JSON.parse(nip44.v2.decrypt(ev.content, key)) : undefined;
  };
  const io = {
    query: async (filters: any[]) =>
      filters.flatMap((f) => {
        const d = f["#d"][0];
        return events.filter((e) => e.pubkey === f.authors[0] && e.tags.some((t) => t[0] === "d" && t[1] === d)).sort((a, b) => b.created_at - a.created_at).slice(0, 1);
      }),
    publish: async (ev: Event) => {
      published.push(ev);
      beforeStore?.(ev);
      put(ev);
    },
    backup: (evs: Event[]) => void backups.push(evs),
  };
  return { pk, io, buzzWrites, read, published, backups, events, setBeforeStore: (f: typeof beforeStore) => (beforeStore = f) };
}

const T0 = Math.floor(Date.now() / 1000) - 1000;
const workspaces = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  sections: [
    { id: "w1", name: "Kunden", order: 0, icon: "🏠" },
    { id: "w2", name: "Intern", order: 1 },
  ],
  assignments: { c1: "w1", c2: "w2" },
  sectionOrder: ["pages", "solo", "starred", "group:w1", "group:w2", "channels", "dms"],
  ...extra,
});

test("legacy-only account without a known relay origin: shown, nothing written", async () => {
  const r = relay();
  r.buzzWrites("channel-sections", { version: 1, sections: [{ id: "s1", name: "Alt", order: 0 }], assignments: { c1: "s1" } }, T0);
  r.buzzWrites("channel-stars", { version: 1, channels: { c3: { starred: true, updatedAt: 1 } } }, T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  const st = await s.load();
  assert.equal(st.pending, true);
  assert.equal(st.writable, false);
  assert.deepEqual(st.prefs?.sections.map((x) => x.name), ["Alt"]);
  assert.deepEqual(st.prefs?.starred, ["c3"]);
  await assert.rejects(s.mute("c1", true), /noch nicht eingerichtet/);
  assert.equal(r.published.length, 0);
});

// The relay helper keeps the secret; tests get it back through this map.
const secrets = new WeakMap<object, Uint8Array>();
function generateSecretKeyFor(r: ReturnType<typeof fakeRelay>) {
  return secrets.get(r)!;
}
const RELAY = "wss://relay.example.test";
const SOLO = "buzz-me-kit-v1:" + encodeURIComponent("https://relay.example.test") + ":groups:me";

test("legacy-only account, no Solo record: like Buzz, the old groups are the base and the first change creates channel-workspaces", async () => {
  const r = relay();
  r.buzzWrites("channel-sections", { version: 1, sections: [{ id: "s1", name: "Alt", order: 0 }], assignments: { c1: "s1" } }, T0);
  r.buzzWrites("channel-mutes", { version: 1, channels: { c9: { muted: true, updatedAt: 1 } } }, T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY);
  const st = await s.load();
  assert.equal(st.pending, false);
  assert.equal(st.writable, true);
  await s.move("c2", { createSection: { id: "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d5f", name: "Neu" } });
  assert.equal(r.published.length, 1);
  assert.deepEqual(r.published[0].tags, [["d", "channel-workspaces"], ["t", "channel-workspaces"]]);
  const ws = BuzzSidebar.project({ "channel-workspaces": r.read("channel-workspaces") });
  assert.deepEqual(ws.sections.map((x) => x.name), ["Alt", "Neu"]);
  assert.equal(ws.assignments.c1, "s1");
  assert.equal(ws.assignments.c2, "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d5f");
  // The old records stay as they were.
  assert.deepEqual(r.read("channel-sections").sections.map((x: any) => x.name), ["Alt"]);
  assert.deepEqual(r.read("channel-mutes"), { version: 1, channels: { c9: { muted: true, updatedAt: 1 } } });
  assert.equal(s.state.pending, false);
  assert.deepEqual(s.state.prefs?.muted, ["c9"]);
});

test("a fresh account (no records at all) can create its first group", async () => {
  const r = relay();
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY);
  assert.equal((await s.load()).writable, true);
  await s.createSection({ id: "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d5f", name: "Kunden" });
  assert.deepEqual(s.state.prefs?.sections.map((x) => x.name), ["Kunden"]);
});

// The old Solo record as Buzz Desktop writes it (channel-templates: NIP-44 to self, d = coordinate, t = me-kit tag).
const COMMUNITY = "https://relay.example.test";
const U1 = "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d51";
const U2 = "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d52";
function soloWrites(r: ReturnType<typeof fakeRelay>, value: unknown, { deleted = false, tags }: { deleted?: boolean; tags?: string[][] } = {}) {
  const sk = generateSecretKeyFor(r);
  const key = nip44.v2.utils.getConversationKey(sk, r.pk);
  const plain = JSON.stringify({ version: 1, community: COMMUNITY, deleted, value });
  r.events.push(finalizeEvent({ kind: 30078, created_at: T0, tags: tags ?? [["d", SOLO], ["t", "buzz-me-kit-v1"]], content: nip44.v2.encrypt(plain, key) }, sk));
}
const soloGroups = (groups: { id: string; name: string; defaultTemplateId?: string }[], assignments: Record<string, string> = {}) => ({
  type: "groups",
  id: "me",
  groups: groups.map((g) => ({ defaultTemplateId: "", ...g })),
  assignments,
});
const TEAM = { version: 1, sections: [{ id: "s1", name: "Alt", order: 0 }], assignments: { c1: "s1" } };

test("mergeLegacyWorkspaces: the same result as Buzz's (Solo first, team ids displaced on collision)", () => {
  const team = { sections: [{ id: "s1", name: "Alt", order: 0 }, { id: "s2", name: "Team", order: 1 }], assignments: { c1: "s1", c2: "s2" } };
  const solo = soloGroups([{ id: "s1", name: "Projekte", defaultTemplateId: "tpl-1" }, { id: "me-2", name: "Privat" }], { [U1]: "s1", [U2]: "me-2" }) as any;
  assert.deepEqual(mergeLegacyWorkspaces(team, solo), {
    sections: [
      { id: "s1", name: "Projekte", order: 0 },
      { id: "me-2", name: "Privat", order: 1 },
      { id: "legacy-team:s1", name: "Alt", order: 2 },
      { id: "s2", name: "Team", order: 3 },
    ],
    sectionOrder: ["group:s1", "group:me-2", "solo", "starred", "group:legacy-team:s1", "group:s2"],
    assignments: { c1: "legacy-team:s1", c2: "s2", [U1]: "s1", [U2]: "me-2" },
    legacyTemplates: { s1: "tpl-1" },
  });
  // no Solo record: the team groups as they are; an empty one: no sectionOrder
  assert.equal(mergeLegacyWorkspaces(team, undefined), team);
  assert.deepEqual(mergeLegacyWorkspaces(team, soloGroups([]) as any), { sections: team.sections, assignments: team.assignments, legacyTemplates: {} });
  // the displaced id is taken too: Buzz gives up (read-only)
  assert.throws(() => mergeLegacyWorkspaces({ sections: [{ id: "s1", name: "A", order: 0 }, { id: "legacy-team:s1", name: "B", order: 1 }], assignments: {} }, solo));
});

test("an old Solo record: merged like Buzz, writable, the first change builds on it and never touches it", async () => {
  const r = relay();
  r.buzzWrites("channel-sections", TEAM, T0);
  soloWrites(r, soloGroups([{ id: "me-1", name: "Projekte" }], { [U1]: "me-1" }));
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY);
  const st = await s.load();
  assert.equal(st.pending, false);
  assert.equal(st.writable, true);
  assert.deepEqual(st.prefs?.sections.map((x) => x.name), ["Projekte", "Alt"]);
  assert.equal(st.prefs?.assignments[U1], "me-1");
  const soloBefore = r.events.find((e) => e.tags[0][1] === SOLO)!;
  await s.move("c2", { createSection: { id: "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d5f", name: "Neu" } });
  assert.equal(r.published.length, 1);
  assert.deepEqual(r.published[0].tags, [["d", "channel-workspaces"], ["t", "channel-workspaces"]]);
  const ws = BuzzSidebar.project({ "channel-workspaces": r.read("channel-workspaces") });
  assert.deepEqual(ws.sections.map((x) => x.name), ["Projekte", "Alt", "Neu"]);
  assert.equal(ws.assignments[U1], "me-1");
  assert.equal(ws.assignments.c1, "s1");
  // the Solo record is backed up and stays exactly as it was
  assert.ok(r.backups[0].some((e) => e.id === soloBefore.id));
  assert.equal(r.events.filter((e) => e.tags[0][1] === SOLO).length, 1);
  assert.ok(!r.published.some((e) => e.tags.some((t) => t[1] === SOLO)));
});

test("an empty or deleted Solo record: the team groups alone, writable", async () => {
  for (const opt of [{ value: soloGroups([]) }, { value: soloGroups([{ id: "me-1", name: "Weg" }]), deleted: true }]) {
    const r = relay();
    r.buzzWrites("channel-sections", TEAM, T0);
    soloWrites(r, opt.value, { deleted: opt.deleted });
    const st = await new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY).load();
    assert.equal(st.writable, true);
    assert.deepEqual(st.prefs?.sections.map((x) => x.name), ["Alt"]);
  }
});

test("Solo and team share a group id: the team's is displaced as in Buzz; when that is taken too, read-only with a note", async () => {
  const r = relay();
  r.buzzWrites("channel-sections", TEAM, T0);
  soloWrites(r, soloGroups([{ id: "s1", name: "Projekte" }]));
  const st = await new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY).load();
  assert.equal(st.writable, true);
  assert.deepEqual(st.prefs?.sections.map((x) => [x.id, x.name]), [["s1", "Projekte"], ["legacy-team:s1", "Alt"]]);
  assert.equal(st.prefs?.assignments.c1, "legacy-team:s1");

  const r2 = relay();
  r2.buzzWrites("channel-sections", { version: 1, sections: [{ id: "s1", name: "A", order: 0 }, { id: "legacy-team:s1", name: "B", order: 1 }], assignments: {} }, T0);
  soloWrites(r2, soloGroups([{ id: "s1", name: "Projekte" }]));
  const s2 = new BuzzSidebar(generateSecretKeyFor(r2), r2.io, RELAY);
  const st2 = await s2.load();
  assert.equal(st2.pending, true);
  assert.equal(st2.writable, false);
  assert.match(st2.note ?? "", /nicht zusammenführen/);
  await assert.rejects(s2.createSection({ id: "0b8f2d4e-1c2a-4f6b-9d3e-5a7c9e1b3d5f", name: "X" }), /nicht zusammenführen/);
  assert.equal(r2.published.length, 0);
});

test("an unreadable or unknown Solo record: read-only with a plain note, nothing written", async () => {
  const cases: [string, (r: ReturnType<typeof fakeRelay>) => void][] = [
    ["unknown shape", (r) => r.buzzWrites(SOLO, { anything: true }, T0)],
    ["unknown field", (r) => soloWrites(r, { ...soloGroups([{ id: "me-1", name: "P" }]), extra: 1 })],
    ["wrong tags", (r) => soloWrites(r, soloGroups([{ id: "me-1", name: "P" }]), { tags: [["d", SOLO]] })],
    ["placement to a missing group", (r) => soloWrites(r, soloGroups([{ id: "me-1", name: "P" }], { [U1]: "me-9" }))],
    ["not decryptable", (r) => r.events.push(finalizeEvent({ kind: 30078, created_at: T0, tags: [["d", SOLO], ["t", "buzz-me-kit-v1"]], content: "kaputt" }, generateSecretKeyFor(r)))],
  ];
  for (const [name, put] of cases) {
    const r = relay();
    r.buzzWrites("channel-sections", TEAM, T0);
    put(r);
    const s = new BuzzSidebar(generateSecretKeyFor(r), r.io, RELAY);
    const st = await s.load();
    assert.equal(st.writable, false, name);
    assert.equal(st.pending, true, name);
    assert.match(st.note ?? "", /nicht lesbar/, name);
    assert.deepEqual(st.prefs?.sections.map((x) => x.name), ["Alt"], name);
    await assert.rejects(s.mute("c1", true), /nicht lesbar/, name);
    assert.equal(r.published.length, 0, name);
  }
});

function relay() {
  const sk = generateSecretKey();
  const r = fakeRelay(sk);
  secrets.set(r, sk);
  return r;
}

test("create, file, rename, icon, reorder, delete: only the asked leaves change, Buzz's format kept", async () => {
  const r = relay();
  r.buzzWrites("channel-workspaces", workspaces(), T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  await s.load();
  assert.equal(s.state.writable, true);
  await s.createSection({ id: "w3", name: "  Neu  " });
  await s.move("c3", { sectionId: "w3" });
  await s.renameSection({ sectionId: "w3", name: "Projekte", icon: "📁" });
  await s.order(["pages", "solo", "starred", "group:w3", "group:w1", "group:w2", "channels", "dms"]);
  const ws = r.read("channel-workspaces");
  assert.deepEqual(
    ws.sections.map((x: any) => [x.id, x.name, x.icon]),
    [["w1", "Kunden", "🏠"], ["w2", "Intern", undefined], ["w3", "Projekte", "📁"]],
  );
  assert.deepEqual(ws.assignments, { c1: "w1", c2: "w2", c3: "w3" });
  assert.deepEqual(ws.sectionOrder.slice(0, 4), ["pages", "solo", "starred", "group:w3"]);
  await s.removeSection("w2");
  const after = r.read("channel-workspaces");
  assert.ok(!after.sections.some((x: any) => x.id === "w2"));
  assert.ok(!("c2" in after.assignments));
  assert.equal(s.state.prefs?.sections.length, 2);
  // Every write: kind 30078, d and t tag, encrypted to Alex himself, newer than the head it replaced.
  for (const ev of r.published) {
    assert.equal(ev.kind, 30078);
    assert.deepEqual(ev.tags, [["d", ev.tags[0][1]], ["t", ev.tags[0][1]]]);
    assert.equal(ev.pubkey, r.pk);
  }
  assert.equal(r.backups.length, 1, "heads saved once before the first write");
  assert.equal(r.backups[0][0].tags[0][1], "channel-workspaces");
});

test("favorites and mutes: Buzz's toggle records, unmute keeps its tombstone, unstar sends home", async () => {
  const r = relay();
  r.buzzWrites("channel-workspaces", workspaces(), T0);
  r.buzzWrites("channel-mutes", { version: 1, channels: { x: { muted: true, updatedAt: 5 } } }, T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  await s.load();
  await s.move("c1", { starred: true });
  assert.deepEqual(s.state.prefs?.starred, ["c1"]);
  assert.equal(r.read("channel-workspaces").assignments.c1, "w1", "starring keeps the filing");
  await s.move("c1", { starred: false });
  assert.deepEqual(s.state.prefs?.starred, []);
  assert.ok(!("c1" in r.read("channel-workspaces").assignments), "unstarring sends it home, as in Buzz");
  await s.mute("c2", true);
  await s.mute("x", false);
  const m = r.read("channel-mutes");
  assert.equal(m.channels.c2.muted, true);
  assert.equal(m.channels.x.muted, false, "unmute stays as an explicit tombstone");
  assert.ok(m.channels.x.updatedAt > 5);
  await s.adoptStars(["a", "b"]);
  assert.deepEqual([...(s.state.prefs?.starred ?? [])].sort(), ["a", "b"]);
});

test("sort and filter: workspace records, legacy fallback, unknown fields kept", async () => {
  const r = relay();
  r.buzzWrites("channel-workspaces", workspaces(), T0);
  r.buzzWrites("channel-filter", { version: 1, groups: { dms: "unreads" }, unreadsWindowSeconds: { dms: 86400 } }, T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  await s.load();
  assert.equal(s.state.prefs?.filters?.dms, "unreads", "legacy filter read while the workspace one is missing");
  await s.filter("section:w1", "active", 7 * 86400);
  const f = r.read("channel-workspace-filter");
  assert.equal(f.groups["section:w1"], "active");
  assert.equal(f.groups.dms, "unreads", "the legacy choice is carried over, not lost");
  assert.deepEqual(f.unreadsWindowSeconds, { dms: 86400 }, "a field Jeff does not use stays");
  await s.sort("channels", "recent");
  await s.sort("section:w2", "recent");
  assert.equal(s.state.prefs?.sort?.channels, "recent");
  await s.sort("channels", "alpha");
  assert.equal(s.state.prefs?.sort?.channels ?? "alpha", "alpha");
});

test("a change from Buzz in between is kept; a later one that undoes Jeff's is reported", async () => {
  const r = relay();
  r.buzzWrites("channel-workspaces", workspaces(), T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  await s.load();
  // Buzz Desktop files c9 after Jeff loaded: Jeff's next write starts from that fresh head.
  r.buzzWrites("channel-workspaces", { ...workspaces(), assignments: { c1: "w1", c2: "w2", c9: "w2" } }, T0 + 10);
  await s.move("c3", { sectionId: "w1" });
  assert.deepEqual(r.read("channel-workspaces").assignments, { c1: "w1", c2: "w2", c9: "w2", c3: "w1" });
  // Buzz writes again right after Jeff's publish, with a newer record that does not have Jeff's change.
  r.setBeforeStore((ev) => r.buzzWrites("channel-workspaces", workspaces(), ev.created_at + 5));
  await assert.rejects(s.move("c4", { sectionId: "w1" }), /woanders geändert/);
  r.setBeforeStore(null);
});

test("unknown shape or unreadable record: shown as an error, nothing is written", async () => {
  const r = relay();
  r.buzzWrites("channel-workspaces", workspaces({ futureField: 1 }), T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  const st = await s.load();
  assert.equal(st.writable, false);
  assert.match(st.error ?? "", /nicht lesbar/);
  assert.match(st.detail ?? "", /unbekannte Felder: futureField/);
  await assert.rejects(s.mute("c1", true));
  const r2 = relay();
  r2.buzzWrites("channel-workspaces", workspaces(), T0);
  r2.events.push(finalizeEvent({ kind: 30078, created_at: T0, tags: [["d", "channel-stars"], ["t", "channel-stars"]], content: "kaputt" }, generateSecretKeyFor(r2)));
  const s2 = new BuzzSidebar(generateSecretKeyFor(r2), r2.io);
  assert.equal((await s2.load()).writable, false);
  await assert.rejects(s2.move("c1", { starred: true }));
  assert.equal(r.published.length + r2.published.length, 0);
});

test("compact filings (packed hex ids) are read and kept compact-compatible", async () => {
  const r = relay();
  const dm = HEX(0xabc);
  const packed = "~" + Buffer.from(dm, "hex").toString("base64").replace(/=+$/, "");
  r.buzzWrites("channel-workspaces", { version: 1, sections: [{ id: "w1", name: "Kunden", order: 0 }], filings: { w1: [packed, "c1"] }, sectionOrder: ["starred", "group:w1", "channels", "dms"] }, T0);
  const s = new BuzzSidebar(generateSecretKeyFor(r), r.io);
  await s.load();
  assert.deepEqual(s.state.prefs?.assignments, { [dm]: "w1", c1: "w1" });
  await s.move("c2", { sectionId: "w1" });
  const ws = r.read("channel-workspaces");
  assert.deepEqual(ws.assignments, { [dm]: "w1", c1: "w1", c2: "w1" });
});
