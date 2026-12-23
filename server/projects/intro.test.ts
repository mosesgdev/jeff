// A project page without Ziel, Stand and Regeln (Alex, 23 Dec): the card and a session's start context get a short,
// readable beginning, never Markdown source, a Mermaid diagram or contact details. Made-up page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { brief, parsePage, shortIntro } from "./page.ts";

const PAGE = `---
title: Muster Shop
---
# Muster Shop

Ein **Onlineshop** für [Beeren-Pakete](https://example.org/x), Start im *Frühjahr*.

## Ablauf

\`\`\`mermaid
graph TD
  A[Bestellung] --> B[Versand]
\`\`\`

- Lieferanten anbinden
- [ ] Preise festlegen

| Spalte | Wert |
| --- | --- |

Kontakt: kim@example.org
Tel. +43 660 1234567
Ansprechpartnerin Kim, Mobil 0660 123 45 67

<div align="center"><img src="x.png"></div>

Eins
Zwei
Drei
Vier
`;

test("the beginning as plain text: no code, no Mermaid, no tables, no contacts, at most 6 lines", () => {
  const p = parsePage(PAGE);
  assert.equal(p.intro, "Ein Onlineshop für Beeren-Pakete, Start im Frühjahr.\nAblauf\n• Lieferanten anbinden\n• Preise festlegen\nEins\nZwei");
  assert.ok(!/mermaid|graph|-->|```|\||@|\+43|0660|<|\*\*|\]\(/.test(p.intro!));
  assert.equal(p.empty, false);
});

test("long text is cut to the character limit", () => {
  const t = shortIntro("Wort ".repeat(300));
  assert.ok(t.length <= 480 && t.endsWith(" …"));
});

test("the start context of a session gets the same short text", () => {
  const b = brief({ name: "Muster Shop", area: "muster", page: parsePage(PAGE), pagePath: "mosesgdev/projekte/muster/shop/context.md", facts: [] })!;
  assert.match(b.text, /Anfang der Projektseite \(ohne Abschnitte Ziel, Stand, Regeln\):\nEin Onlineshop für Beeren-Pakete/);
  assert.ok(!/mermaid|kim@|\+43/.test(b.text));
});
