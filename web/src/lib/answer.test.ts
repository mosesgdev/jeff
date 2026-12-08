// Answers split into Markdown, rows and artifact cards: the ::artifact directive and claude.ai artifact
// links become cards; other links, and anything inside a code fence, stay text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText, artifactsIn, kindLabel, splitAnswer } from "./answer.ts";

const A = "https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv";
const C = "https://claude.ai/code/artifact/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";

test("::artifact{url title kind} becomes an artifact card", () => {
  const b = splitAnswer(`Steht.\n::artifact{url="${A}" title="Angebot Muster" kind="document"}\nMehr Text.`);
  assert.deepEqual(b.map((x) => x.k), ["md", "artifact", "md"]);
  assert.deepEqual(b[1].k === "artifact" && b[1].a, { url: A, id: "AbCdEfGhIjKlMnOpQrStUv", title: "Angebot Muster", kind: "document" });
});

test("::artifact with a code/artifact URL works, without a title it is named Artefakt", () => {
  const [b] = splitAnswer(`::artifact{url="${C}"}`);
  assert.equal(b.k === "artifact" && b.a.id, "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0");
  assert.equal(b.k === "artifact" && b.a.title, "Artefakt");
});

test("::artifact with a foreign or fake URL stays text", () => {
  for (const url of ["https://evil.example/artifact/abcdefgh", "https://claude.ai.evil.com/artifact/abcdefgh", "http://claude.ai/artifact/abcdefgh", "https://claude.ai/chat/abcdefgh", "javascript:alert(1)"]) {
    const b = splitAnswer(`::artifact{url="${url}" title="x"}`);
    assert.deepEqual(b.map((x) => x.k), ["md"], url);
  }
});

test("a line that is only a claude.ai artifact link is a card, bare or as [Titel](url)", () => {
  const b = splitAnswer(`Hier:\n${A}\n- [Kalkulation Muster](${C})\n<${A}>\n1. [Plan](${A})`);
  assert.deepEqual(b.map((x) => (x.k === "artifact" ? x.a.title : x.k)), ["md", "Artefakt", "Kalkulation Muster", "Artefakt", "Plan"]);
});

test("an artifact link inside a sentence stays a link in the text", () => {
  const b = splitAnswer(`Das Angebot liegt unter ${A} bereit.`);
  assert.deepEqual(b.map((x) => x.k), ["md"]);
});

test("other links on their own line stay text", () => {
  assert.deepEqual(splitAnswer("https://example.com/artifact/abcdefgh").map((x) => x.k), ["md"]);
});

test("directives and links inside a code fence stay code", () => {
  const b = splitAnswer(`So:\n\`\`\`\n::artifact{url="${A}"}\n${A}\n\`\`\`\nEnde`);
  assert.equal(b.length, 1);
  assert.equal(b[0].k, "md");
});

test("MEDIA files and view/browser rows are unchanged", () => {
  const b = splitAnswer('Text\nMEDIA:/Users/x/.hermes/cache/bild.png\nMEDIA:/Users/x/.hermes/cache/seite.html\n::browser{url="https://example.com" title="Ex"}\n::view{name="mail" from="A" text="B"}');
  assert.deepEqual(b.map((x) => x.k), ["md", "media", "media", "row", "row"]);
});

test("answerText keeps the artifact's link", () => {
  assert.equal(answerText(`Hallo\n::artifact{url="${A}" title="X"}`), `Hallo\n\n${A}`);
});

test("artifactsIn: newest first, once per artifact, links in text too, titles kept", () => {
  const list = artifactsIn([`::artifact{url="${A}" title="Angebot"}`, `Siehe ${C}.`, `Neu: ${A}`]);
  assert.deepEqual(list.map((a) => [a.id, a.title]), [["AbCdEfGhIjKlMnOpQrStUv", "Angebot"], ["0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0", "Artefakt"]]);
  assert.deepEqual(artifactsIn([`\`\`\`\n${A}\n\`\`\``]), []);
});

test("kindLabel: German for known kinds, else as given", () => {
  assert.deepEqual([kindLabel("document"), kindLabel("site"), kindLabel(""), kindLabel("poster")], ["Dokument", "Webseite", "Artefakt", "Poster"]);
});
