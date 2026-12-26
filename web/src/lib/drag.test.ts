// What a dragged session, file or link becomes in the draft (lib/drag.ts, lib/quotes.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REF_MIME, dropAs, fileRefOf, hostOfSrc, hovering, linkRef, readRef, refFields, sessionRef } from "./drag.ts";
import { addRef, refOf, removeQuote, takeQuotes, withQuotes } from "./quotes.ts";

const data = (o: Record<string, string>) => ({ getData: (k: string) => o[k] ?? "" });
const hermes = sessionRef({ id: "hermes~abc", native: "abc" }, "Angebot\n> prüfen");
const t3 = sessionRef({ id: "t3-mac~t3~x", native: "t3~x" }, "Suche");

test("a session carries title and the id its agent can resolve", () => {
  assert.deepEqual(refFields(hermes, "mini"), { kind: "Session", title: "Angebot > prüfen", value: "ID: hermes~abc" });
  assert.equal(refFields(t3, "mini").value, "ID: t3-mac~t3~x");
  assert.equal(refFields(t3, "mac").value, "ID: t3~x");
  assert.equal(refFields(hermes, "mac").value, "ID: hermes~abc");
});

test("a file is a path on its own machine and an attachment on the other", () => {
  const mini = fileRefOf("/v/ops/plan.xlsx", "mini", "/api/vault/file?path=ops%2Fplan.xlsx");
  const mac = fileRefOf("/w/a.ts", hostOfSrc("/api/sessions/t3~1/file?path=%2Fw%2Fa.ts"));
  assert.equal(dropAs(mini, "mini"), "ref");
  assert.equal(dropAs(mini, "mac"), "attach");
  assert.equal(dropAs(mac, "mac"), "ref");
  assert.equal(dropAs(mac, "mini"), "attach");
  assert.deepEqual(refFields(mini, "mini"), { kind: "Datei", title: "plan.xlsx", value: "Pfad: /v/ops/plan.xlsx" });
});

test("links: only pages, and the address without a title shows no share token", () => {
  assert.equal(linkRef("javascript:alert(1)"), null);
  assert.equal(linkRef("file:///etc/passwd"), null);
  assert.equal(linkRef("http://app/api/x", "", "http://app"), null);
  const a = linkRef("https://claude.ai/artifacts/11111111-1111-1111-1111-111111111111?sk=geheim")!;
  assert.ok(a.k === "link" && a.url.includes("sk=geheim"));
});

test("a drop is read from our data, else from a dragged link", () => {
  assert.deepEqual(readRef(data({ [REF_MIME]: JSON.stringify(t3), "text/uri-list": "https://x.at" })), t3);
  assert.equal(readRef(data({ [REF_MIME]: "{" })), null);
  assert.equal(readRef(data({ [REF_MIME]: '{"k":"file","path":"/a","host":"other"}' })), null);
  assert.deepEqual(readRef(data({ "text/uri-list": "# c\r\nhttps://x.at/a", "text/html": '<meta><a href="https://x.at/a"><b>Preise</b> &amp; Fristen</a>' })), { k: "link", url: "https://x.at/a", title: "Preise & Fristen" });
  assert.equal(readRef(data({ "text/plain": "nur Text" })), null);
});

test("what hovers: ours, files, links; dragged text and other parts' drags stay theirs", () => {
  assert.equal(hovering([REF_MIME, "text/plain"]), "ref");
  assert.equal(hovering(["Files"]), "files");
  assert.equal(hovering(["text/uri-list", "text/html"]), "ref");
  assert.equal(hovering(["text/plain", "text/html"]), null);
  assert.equal(hovering(["application/x-jeff-work"]), null);
});

test("the draft keeps one chip per thing; the message names it in a block the app reads back", () => {
  (globalThis as { document?: unknown }).document ??= { querySelector: () => ({}) };
  addRef(refFields(t3, "mini"), "c");
  addRef(refFields(t3, "mini"), "c");
  addRef(refFields(linkRef("https://x.at/a", "Preise")!, "mini"), "c");
  const qs = takeQuotes("c");
  assert.equal(qs.length, 2);
  assert.ok(qs.every((q) => q.chip));
  const text = withQuotes("Schau dir das an.", qs);
  assert.equal(text, "> [Session] Suche\n> ID: t3-mac~t3~x\n\n> [Link] Preise\n> URL: https://x.at/a\n\nSchau dir das an.");
  assert.deepEqual(refOf(["[Link] Preise", "URL: https://x.at/a"]), qs[1].ref);
  assert.equal(refOf(["[Link] Preise", "irgendwas"]), null);
  assert.equal(refOf(["Ein Zitat", "— Mail"]), null);
  removeQuote("-");
});
