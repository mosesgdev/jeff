// Jeff's reply drafts for Eingang cards (drafts.ts): made once per card and kept with the source's stand, a new
// message makes the draft old and a new one is made, a failure waits for Alex's "Entwurf schreiben", and cards
// that need no answer (approvals, bots, newsletters, codes) never get one.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.JEFF_DATA = mkdtempSync(join(tmpdir(), "jeff-drafts-"));
const { ChatDrafts, DraftQueue, buzzNeedsReply, mailNeedsReply, waNeedsReply } = await import("./drafts.ts");

/** A queue over a fresh store, with an `ask` the test controls. */
function rig(ask: (key: string, stamp: string) => Promise<string>) {
  const store = new ChatDrafts("drafts-" + Math.random().toString(36).slice(2) + ".json");
  const changed: string[] = [];
  const q = new DraftQueue({ onChange: (k) => changed.push(k) });
  let asks = 0;
  const want = (key: string, stamp: string, force = false) =>
    q.want({ key, stamp, run: async () => (asks++, store.put(key, stamp, await ask(key, stamp), { ms: 5 })) }, store.fresh(key, stamp) != null, force);
  const state = (key: string, stamp: string) => q.state(key, stamp, store.fresh(key, stamp) != null);
  return { store, q, want, state, changed, asks: () => asks };
}

test("a draft is made once per card and kept with the source's stand", async () => {
  const r = rig(async (_k, s) => `Antwort auf ${s}`);
  assert.equal(r.state("buzz:c:dm1", "m1"), null);
  assert.equal(r.want("buzz:c:dm1", "m1"), true);
  assert.equal(r.state("buzz:c:dm1", "m1"), "working");
  await r.q.idle();
  assert.equal(r.store.fresh("buzz:c:dm1", "m1"), "Antwort auf m1");
  assert.equal(r.state("buzz:c:dm1", "m1"), "ready");
  // Listing the cards again asks for nothing new.
  assert.equal(r.want("buzz:c:dm1", "m1"), false);
  await r.q.idle();
  assert.equal(r.asks(), 1);
  assert.ok(r.changed.includes("buzz:c:dm1"));
  // Kept on disk: a new store over the same file reads it back.
  r.store.flush();
  assert.equal(new ChatDrafts(r.store.name).fresh("buzz:c:dm1", "m1"), "Antwort auf m1");
});

test("a new message makes the draft old: it is not shown and a new one is made", async () => {
  const r = rig(async (_k, s) => `Antwort auf ${s}`);
  r.want("buzz:c:dm1", "m1");
  await r.q.idle();
  assert.equal(r.store.fresh("buzz:c:dm1", "m2"), null);
  assert.equal(r.state("buzz:c:dm1", "m2"), null);
  assert.equal(r.want("buzz:c:dm1", "m2"), true);
  await r.q.idle();
  assert.equal(r.store.fresh("buzz:c:dm1", "m2"), "Antwort auf m2");
  assert.equal(r.asks(), 2);
});

test("the same card is never drafted twice at once", async () => {
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  const r = rig(async () => (await gate, "x"));
  assert.equal(r.want("k", "s"), true);
  assert.equal(r.want("k", "s"), false);
  assert.equal(r.want("k", "s", true), false);
  release();
  await r.q.idle();
  assert.equal(r.asks(), 1);
});

test("a failure waits for Alex: no automatic retry, the manual one runs", async () => {
  let fail = true;
  const r = rig(async () => {
    if (fail) throw new Error("Gateway weg");
    return "Jetzt geht es";
  });
  r.want("wa:1", "100");
  await r.q.idle();
  assert.equal(r.state("wa:1", "100"), "failed");
  assert.equal(r.q.error("wa:1"), "Gateway weg");
  assert.equal(r.want("wa:1", "100"), false);
  fail = false;
  assert.equal(r.want("wa:1", "100", true), true);
  await r.q.idle();
  assert.equal(r.state("wa:1", "100"), "ready");
  assert.equal(r.store.fresh("wa:1", "100"), "Jetzt geht es");
});

test("a failure at an older stand does not block the new message", async () => {
  let n = 0;
  const r = rig(async () => {
    if (n++ === 0) throw new Error("x");
    return "neu";
  });
  r.want("k", "s1");
  await r.q.idle();
  assert.equal(r.state("k", "s2"), null);
  assert.equal(r.want("k", "s2"), true);
  await r.q.idle();
  assert.equal(r.store.fresh("k", "s2"), "neu");
});

test("an empty answer counts as a failure", async () => {
  const r = rig(async () => "   ");
  r.want("k", "s");
  await r.q.idle();
  assert.equal(r.state("k", "s"), "failed");
  assert.equal(r.store.fresh("k", "s"), null);
});

const bm = (o: Partial<{ mine: boolean; bot: boolean; jeff: boolean }> = {}) => ({ mine: false, bot: false, jeff: false, ...o });

test("Buzz: DMs and mentions from people and from Jeff get a draft; bots, followed threads and own words do not", () => {
  assert.equal(buzzNeedsReply({ kind: "dm", msgs: [bm()] }), true);
  assert.equal(buzzNeedsReply({ kind: "mention", msgs: [bm()] }), true);
  // Jeff's own account is marked as a bot, but his questions wait for Alex's answer.
  assert.equal(buzzNeedsReply({ kind: "dm", msgs: [bm({ bot: true, jeff: true })] }), true);
  assert.equal(buzzNeedsReply({ kind: "dm", msgs: [bm({ bot: true })] }), false);
  assert.equal(buzzNeedsReply({ kind: "thread", msgs: [bm()] }), false);
  assert.equal(buzzNeedsReply({ kind: "dm", msgs: [bm({ mine: true })] }), false);
  assert.equal(buzzNeedsReply({ kind: "dm", msgs: [] }), false);
});

test("Mail: real people get a draft; codes, alerts, no-reply and automation senders do not", () => {
  const t = (last_addr: string, subject: string) => ({ last_addr, subject });
  assert.equal(mailNeedsReply(t("kevin.sell@archisell.de", "CRM seit heute nicht erreichbar: bitte Fehler prüfen")), true);
  assert.equal(mailNeedsReply(t("cb@thater-immobilien.de", "Neue Energiekennwerte ab Januar 2027")), true);
  assert.equal(mailNeedsReply(t("system@vercel.com", "646970 is your Vercel log in code")), false);
  assert.equal(mailNeedsReply(t("makeautomation@mottogroup.at", "n8n ERROR: Excel Event Processor with Public Chat")), false);
  assert.equal(mailNeedsReply(t("no-reply@accounts.google.com", "Sicherheitswarnung")), false);
  assert.equal(mailNeedsReply(t("newsletter@firma.de", "Unser Dezember-Update")), false);
  assert.equal(mailNeedsReply(t("anna@firma.de", "Ihr Bestätigungscode: 123456")), false);
});

test("WhatsApp: a direct chat with a message from the other side, or a mention in a group; nothing else", () => {
  const c = (o: any) => ({ id: "1@c.us", name: "Anna", group: false, unread: 1, at: 1, last: { body: "Hallo?", fromMe: false, type: "chat", author: null }, ...o });
  assert.equal(waNeedsReply(c({})), true);
  assert.equal(waNeedsReply(c({ last: { body: "Bis morgen", fromMe: true, type: "chat", author: null } })), false);
  assert.equal(waNeedsReply(c({ last: null })), false);
  assert.equal(waNeedsReply(c({ id: "1@g.us", group: true, mention: null })), false);
  assert.equal(waNeedsReply(c({ id: "1@g.us", group: true, mention: { id: "m", at: 2, author: "Ben", body: "@Alex kannst du?" } })), true);
  assert.equal(waNeedsReply(c({ muted: true })), false);
  assert.equal(waNeedsReply(c({ id: "status@broadcast" })), false);
});
