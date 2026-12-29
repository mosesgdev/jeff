import assert from "node:assert/strict";
import { test } from "node:test";
import { EXCERPT, fold, limiter, searchEntries, wordIs, type Entry } from "./search.ts";

const say = (role: Entry["role"], text: string, at: number | null = null): Entry => ({ role, text, at });

test("words: umlauts either way, stems, compounds; numbers only whole", () => {
  assert.equal(fold("Größe"), fold("GROESSE"));
  assert.ok(wordIs(fold("Telefonanmeldung"), fold("anmeld")));
  assert.ok(wordIs(fold("Terminen"), "termin"));
  assert.ok(!wordIs("12107", "2107"));
  assert.ok(!wordIs("liveticker", "liv"));
});

test("every message is searched, most terms first; the time is the message's own or null", () => {
  const list = [say("user", "Prüf den Kran"), say("assistant", "Der Kran steht wegen der Sicherung.", 5000)];
  for (let i = 0; i < 300; i++) list.push(say("assistant", `Schritt ${i}`, 6000 + i));
  list.push(say("assistant", "Fertig, der Kran läuft."));
  const r = searchEntries(list, ["kran", "sicherung"], { hits: 2, recent: 1 });
  assert.equal(r.messages, 303);
  assert.deepEqual(r.df, [3, 1]);
  assert.equal(r.hits[0].at, 5000);
  assert.deepEqual(r.hits[0].terms, [0, 1]);
  assert.equal(r.hits.length, 2);
  assert.equal(r.recent[0].at, null);
  assert.match(r.recent[0].text, /Fertig/);
});

test("the cut-out shows the place, not the beginning, and stays short", () => {
  const text = `${"Vorgeplänkel ohne Belang. ".repeat(80)}Der Kompressor ist Baujahr 1998. ${"Nachspann. ".repeat(80)}`;
  const [h] = searchEntries([say("assistant", text)], ["kompressor"]).hits;
  assert.match(h.text, /Kompressor ist Baujahr 1998/);
  assert.ok(h.text.length <= EXCERPT + 4, String(h.text.length));
  assert.ok(h.text.startsWith("… ") && h.text.endsWith(" …"));
});

test("limiter: never more than n at once, all of them run, also after a failure", async () => {
  const lane = limiter(2);
  let now = 0;
  let most = 0;
  const got = await Promise.allSettled(Array.from({ length: 7 }, (_, i) => lane(async () => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 2));
    now--;
    if (i === 1) throw new Error("x");
    return i;
  })));
  assert.equal(most, 2);
  assert.equal(got.filter((g) => g.status === "fulfilled").length, 6);
});
