// Generative UI in answers (lib/answer.ts): ::artifact cards, ::preview widgets, unknown directives, and the same
// rules while an answer streams, for copying and for one-line previews. Artifact ids and titles are made up (the
// repo is public).
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText, holdPartial, isArtifactUrl, kindLabel, shownUrl, splitAnswer, standLabel, type Block } from "./answer.ts";
import { cleanPreview } from "./preview.ts";

const A = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c";
const C = "https://claude.ai/code/artifact/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";
// The line from Alex's screenshot, word for word except the id and the title.
const LINE = `::artifact{url="${A}" title="Muster GmbH: questions for our call"}`;

const kinds = (bs: Block[]) => bs.map((b) => b.k + (b.k === "row" ? ":" + b.kind : ""));
/** What a reader would see as raw text: every md block joined. */
const rawText = (bs: Block[]) => bs.filter((b) => b.k === "md").map((b) => (b as { text: string }).text).join("\n");

/* ---------- ::artifact ---------- */

test("the literal ::artifact line with text before and after becomes a card in its place", () => {
  const b = splitAnswer(`Hier sind die Fragen.\n${LINE}\nSag, wenn etwas fehlt.`);
  assert.deepEqual(kinds(b), ["md", "artifact", "md"]);
  const a = b[1].k === "artifact" ? b[1].a : null;
  assert.equal(a?.url, A);
  assert.equal(a?.id, "Xy7Qm2Pd9LkT4vWn8RbZ3c");
  assert.equal(a?.title, "Muster GmbH: questions for our call");
  assert.doesNotMatch(rawText(b), /::artifact/);
});

test("::artifact with a code/artifact link; no title is Claude-Artefakt; only an ISO time counts as updated", () => {
  const [b] = splitAnswer(`::artifact{url="${C}" updated="2026-12-08T20:04:00Z" kind="document"}`);
  assert.equal(b.k === "artifact" && b.a.id, "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0");
  assert.equal(b.k === "artifact" && b.a.title, "Claude-Artefakt");
  assert.equal(b.k === "artifact" && b.a.updated, "2026-12-08T20:04:00.000Z");
  const [c] = splitAnswer(`::artifact{url="${C}" updated="1"}`);
  assert.equal(c.k === "artifact" && c.a.updated, "");
});

test("::artifact with an invalid URL is never raw: an http(s) link row, anything else a quiet line with the title", () => {
  for (const url of ["https://evil.example/artifact/abcdefgh", "https://claude.ai.evil.com/artifact/abcdefgh", "https://claude.ai/chat/abcdefgh"]) {
    const b = splitAnswer(`::artifact{url="${url}" title="Plan"}`);
    assert.deepEqual(kinds(b), ["row:browser"], url);
    assert.equal(b[0].k === "row" && b[0].a.url, url);
    assert.equal(b[0].k === "row" && b[0].a.title, "Plan");
  }
  for (const url of ["javascript:alert(1)", "http//kaputt", ""]) {
    const b = splitAnswer(`::artifact{url="${url}" title="Plan"}`);
    assert.deepEqual(kinds(b), ["note"], url);
    assert.equal(b[0].k === "note" && b[0].text, "Plan");
  }
});

test("a line that is only a claude.ai artifact link is a card, bare, <url>, [Titel](url) or as a list item", () => {
  const b = splitAnswer(`Hier:\n${A}\n- [Kalkulation Muster](${C})\n<${A}?sk=geheim>\n1. [Plan](${C})`);
  // the second and fourth name artifacts already shown: one card each
  assert.deepEqual(b.map((x) => (x.k === "artifact" ? x.a.title : x.k)), ["md", "Claude-Artefakt", "Kalkulation Muster"]);
});

test("an artifact link inside a sentence stays a link in the text; other links on their own line stay text", () => {
  assert.deepEqual(kinds(splitAnswer(`Das Angebot liegt unter ${A} bereit.`)), ["md"]);
  assert.deepEqual(kinds(splitAnswer("https://example.com/artifact/abcdefgh")), ["md"]);
});

test("::artifact and ::browser for the same artifact show once (the card); a later bare link adds nothing", () => {
  const b = splitAnswer(`${LINE}\nText\n::browser{url="${A}?sk=abc" title="Fragen"}\n${A}\n::browser{url="https://example.com" title="Ex"}`);
  assert.deepEqual(kinds(b), ["artifact", "md", "row:browser"]);
  assert.equal(b[2].k === "row" && b[2].a.url, "https://example.com");
  // the card keeps the title of the directive even when a bare link came first
  const c = splitAnswer(`${A}\n${LINE}`);
  assert.deepEqual(kinds(c), ["artifact"]);
  assert.equal(c[0].k === "artifact" && c[0].a.title, "Muster GmbH: questions for our call");
});

test("kindLabel, shownUrl (the share token never shows), isArtifactUrl, standLabel", () => {
  assert.deepEqual([kindLabel("document"), kindLabel("site"), kindLabel(""), kindLabel("poster")], ["Dokument", "Seite", "Claude-Artefakt", "Poster"]);
  assert.equal(shownUrl(`${A}?sk=abc123`), A);
  assert.equal(shownUrl(`${A}?x=1&sk=abc123#t`), `${A}?x=1#t`);
  assert.equal(shownUrl(`${A}?sk=abc123&x=1`), `${A}?x=1`);
  assert.equal(shownUrl("https://example.com/a?sk=1"), "https://example.com/a?sk=1");
  assert.ok(isArtifactUrl(`${A}?sk=x`) && isArtifactUrl(C) && !isArtifactUrl("https://claude.ai.evil.com/artifact/abcdefgh"));
  const now = new Date(2026, 11, 8, 22, 0);
  assert.equal(standLabel(new Date(2026, 11, 8, 21, 4).toISOString(), now), "Stand 21:04");
  assert.equal(standLabel(new Date(2026, 11, 7, 9, 5).toISOString(), now), "Stand 7.12., 09:05");
  assert.equal(standLabel(""), "");
});

/* ---------- ::preview ---------- */

test("::preview of an absolute HTML file is a widget in its place", () => {
  const b = splitAnswer('Das Diagramm:\n::preview{file="/Users/x/projects/demo/chart.html"}\nKlick auf einen Balken.');
  assert.deepEqual(kinds(b), ["md", "preview", "md"]);
  assert.deepEqual(b[1], { k: "preview", file: "/Users/x/projects/demo/chart.html", ok: true });
});

test("::preview with a relative, home-relative or missing path is never raw: an unreachable line", () => {
  for (const line of ['::preview{file="chart.html"}', '::preview{file="~/chart.html"}', '::preview{file="../x/chart.html"}', "::preview{}", '::preview{file="/Users/x/../../etc/a.html"}']) {
    const b = splitAnswer(line);
    assert.deepEqual(kinds(b), ["preview"], line);
    assert.equal(b[0].k === "preview" && b[0].ok, false, line);
  }
});

test("::preview of a file that is not HTML shows as that file (like MEDIA)", () => {
  assert.deepEqual(splitAnswer('::preview{file="/Users/x/plot.png"}'), [{ k: "media", path: "/Users/x/plot.png" }]);
});

/* ---------- unknown directives ---------- */

test("an unknown directive alone on its line is never raw: with an http(s) URL a link row, else a quiet line", () => {
  const b = splitAnswer('Vorher\n::chart{url="https://example.com/c" title="Umsatz"}\n::todo{title="Angebot prüfen"}\n::weird{x="1"}\nNachher');
  assert.deepEqual(kinds(b), ["md", "row:browser", "note", "note", "md"]);
  assert.equal(b[1].k === "row" && b[1].a.title, "Umsatz");
  assert.equal(b[2].k === "note" && b[2].text, "Angebot prüfen");
  assert.equal(b[3].k === "note" && b[3].text, "weird");
  // the known ones without what they need are not raw either
  assert.deepEqual(kinds(splitAnswer('::browser{url="ftp://x" title="Alt"}')), ["note"]);
  assert.deepEqual(kinds(splitAnswer('::view{text="ohne Namen"}')), ["note"]);
});

test("a directive inside a sentence, or not on a line of its own, stays text", () => {
  assert.deepEqual(kinds(splitAnswer('Schreib ::preview{file="/a.html"} allein auf eine Zeile.')), ["md"]);
});

test("inside a code block everything stays code", () => {
  const b = splitAnswer(`So:\n\`\`\`\n${LINE}\n::preview{file="/Users/x/a.html"}\n::foo{x="1"}\n${A}\n\`\`\`\nEnde`);
  assert.deepEqual(kinds(b), ["md"]);
  assert.match(rawText(b), /::artifact/);
});

/* ---------- copying ---------- */

test("copying: an artifact as a Markdown link, a widget as its path, a quiet line as its text, no directive syntax", () => {
  const t = answerText(`Hallo\n${LINE}\n::preview{file="/Users/x/a.html"}\n::todo{title="Prüfen"}\n::browser{url="https://example.com" title="Ex"}`);
  assert.equal(t, `Hallo\n\n[Muster GmbH: questions for our call](${A})\n\n/Users/x/a.html\n\nPrüfen`);
});

/* ---------- streaming ---------- */

test("streaming the literal line character by character: half a directive never shows, text around it does", () => {
  const full = `Hier sind die Fragen.\n${LINE}\nSag, wenn etwas fehlt.`;
  const start = full.indexOf("::");
  const end = start + LINE.length;
  for (let i = 1; i <= full.length; i++) {
    const shown = splitAnswer(holdPartial(full.slice(0, i)));
    assert.doesNotMatch(rawText(shown), /::|claude\.ai/, `at ${i}`);
    if (i > end) assert.ok(shown.some((b) => b.k === "artifact"), `card at ${i}`);
    if (i < start) assert.equal(rawText(shown), full.slice(0, i), `text at ${i}`);
  }
});

test("streaming: a growing ::preview, unknown directive or artifact link waits until its line is whole", () => {
  for (const full of ['::preview{file="/Users/x/chart.html"}', '::chart{title="Umsatz"}', A, `- [Plan](${A})`]) {
    for (let i = 1; i < full.length; i++) {
      const shown = splitAnswer(holdPartial("Gleich:\n" + full.slice(0, i)));
      assert.deepEqual(kinds(shown), ["md"], `${full} at ${i}`);
      assert.equal(rawText(shown), "Gleich:", `${full} at ${i}`);
    }
  }
  // ordinary text that starts with a colon or "https" is not held once it is clearly something else
  assert.equal(holdPartial("Gleich:\nhttps://example.com/a"), "Gleich:\nhttps://example.com/a");
  assert.equal(holdPartial("Gleich:\n: so"), "Gleich:\n: so");
});

/* ---------- one-line previews ---------- */

test("list previews show no directive syntax: an artifact by its title, the rest gone", () => {
  assert.equal(cleanPreview(`Fertig. ${LINE} ::preview{file="/Users/x/a.html"} ::todo{title="x"} Bis gleich`), "Fertig. Muster GmbH: questions for our call Bis gleich");
  assert.equal(cleanPreview(`Fertig. ::artifact{url="${A}" title="Muster Gm`), "Fertig.");
});
