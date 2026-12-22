import { test } from "node:test";
import assert from "node:assert/strict";
import { snippet } from "./buzzSnippet.ts";

test("a hit only in a long address is shown: the window starts 40 characters before it, inside the address", () => {
  const url = "https://dashboard.example-pay.com/acct_1AbCdEfGhIjKlMnOp/settings/billing/stripe-connect/onboarding?ref=abcdef1234567890";
  const s = snippet(`Danke, hier der Link: ${url} bitte prüfen`, ["stripe"]);
  assert.ok(s.includes("stripe-connect"), s);
  assert.ok(s.startsWith("…"));
});

test("a hit only in a Markdown link's address shows the address after its label", () => {
  const s = snippet("Siehe [das Dashboard](https://example.com/stripe/x) dazu", ["stripe"]);
  assert.ok(s.includes("example.com/stripe"), s);
});

test("a hit in the text keeps links as their labels and starts at a word", () => {
  assert.equal(snippet("Kurz: [Plan](https://x.example) ansehen", ["plan"]), "Kurz: Plan ansehen");
  const long = "Ein sehr langer Anfang, der nichts mit der Sache zu tun hat und weiter geht, bis endlich das Wort Rechnung kommt.";
  assert.match(snippet(long, ["rechnung"]), /^…\S/);
});
