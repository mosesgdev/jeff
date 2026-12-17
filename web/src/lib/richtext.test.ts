// A draft's formatting (DESIGN.md "Formatierungsleiste") survives the way out: Mail as HTML with a plain part,
// Buzz and tickets as Markdown, WhatsApp in its own marks; what a network cannot show is not offered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftOut, formatsFor, fromMarkdown, toMailHtml, toMarkdown, toPlain, toWhatsApp } from "./richtext.ts";

const html = 'Hallo <b>Maya</b>,<br><i>kurz</i> und <s>alt</s> <code>v2</code>, siehe <a href="https://x.de/a?b=1&amp;c=2">Plan</a>.<ul><li>Umsatz</li><li>Burn</li></ul>Danke';

test("plain text: lists as bullets, links with their address, no tags, entities decoded", () => {
  assert.equal(toPlain(html), "Hallo Maya,\nkurz und alt v2, siehe Plan (https://x.de/a?b=1&c=2).\n• Umsatz\n• Burn\nDanke");
  assert.equal(toPlain("a<div>b</div><p>c</p>"), "a\nb\nc");
  assert.equal(toPlain('<a href="https://x.de">https://x.de</a>'), "https://x.de");
});

test("Markdown for Buzz, tickets and notes", () => {
  assert.equal(toMarkdown(html), "Hallo **Maya**,\n*kurz* und ~~alt~~ `v2`, siehe [Plan](https://x.de/a?b=1&c=2).\n- Umsatz\n- Burn\nDanke");
  assert.equal(toMarkdown("<ol><li>eins</li><li>zwei</li></ol>"), "1. eins\n2. zwei");
});

test("WhatsApp marks; links as text with address", () => {
  assert.equal(toWhatsApp(html), "Hallo *Maya*,\n_kurz_ und ~alt~ `v2`, siehe Plan (https://x.de/a?b=1&c=2).\n- Umsatz\n- Burn\nDanke");
});

test("mail HTML keeps only safe structure", () => {
  const out = toMailHtml('<b onclick="x()">a</b><script>alert(1)</script><a href="javascript:alert(1)">b</a><a href="mailto:a@b.de">c</a><img src=x>');
  assert.equal(out, '<b>a</b>alert(1)b<a href="mailto:a@b.de">c</a>');
  assert.equal(toMailHtml(html).includes('<a href="https://x.de/a?b=1&amp;c=2">Plan</a>'), true);
});

test("Markdown from Jeff back into the draft", () => {
  assert.equal(fromMarkdown("Hallo **Maya**,\n*kurz* und ~~alt~~ `v2` [Plan](https://x.de)"), 'Hallo <b>Maya</b>,<br><i>kurz</i> und <s>alt</s> <code>v2</code> <a href="https://x.de">Plan</a>');
  assert.equal(fromMarkdown("- eins\n- zwei"), "<ul><li>eins</li><li>zwei</li></ul>");
  assert.equal(fromMarkdown("a < b & c"), "a &lt; b &amp; c");
  // a list after a line of text
  assert.equal(fromMarkdown("Punkte:\n- a\n- b\nEnde"), "Punkte:<ul><li>a</li><li>b</li></ul>Ende");
  // a blank line next to a list is the list's own margin, not one more empty line
  assert.equal(fromMarkdown("Hallo,\n\nPunkte:\n\n- a\n- b\n\nEnde\n\nGruß"), "Hallo,<br><br>Punkte:<ul><li>a</li><li>b</li></ul>Ende<br><br>Gruß");
});

test("toolbar per network: what it cannot carry is hidden", () => {
  assert.deepEqual(formatsFor("mail"), ["bold", "italic", "strike", "link", "list", "code"]);
  assert.deepEqual(formatsFor("Buzz"), ["bold", "italic", "strike", "link", "list", "code"]);
  assert.deepEqual(formatsFor("WhatsApp"), ["bold", "italic", "strike", "list", "code"]);
  assert.deepEqual(formatsFor("decision"), []);
});

test("a draft on its way out keeps its formatting per network", () => {
  assert.deepEqual(draftOut("mail", "Hallo <b>Maya</b>"), { text: "Hallo Maya", html: "Hallo <b>Maya</b>" });
  // an unformatted mail stays one plain part
  assert.deepEqual(draftOut("mail", "Hallo<br>Maya"), { text: "Hallo\nMaya" });
  assert.deepEqual(draftOut("WhatsApp", "<b>a</b>"), { text: "*a*" });
  assert.deepEqual(draftOut("Buzz", "<b>a</b>"), { text: "**a**" });
});
