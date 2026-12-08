// Answers split into Markdown, rows and artifact cards: the ::artifact directive and claude.ai artifact
// links become cards; other links, and anything inside a code fence, stay text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText, artifactsIn, isArtifactUrl, kindLabel, shownUrl, splitAnswer, standLabel } from "./answer.ts";

const A = "https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv";
const C = "https://claude.ai/code/artifact/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";

test("::artifact{url title kind} becomes an artifact card", () => {
  const b = splitAnswer(`Steht.\n::artifact{url="${A}" title="Angebot Muster" kind="document"}\nMehr Text.`);
  assert.deepEqual(b.map((x) => x.k), ["md", "artifact", "md"]);
  assert.deepEqual(b[1].k === "artifact" && b[1].a, { url: A, id: "AbCdEfGhIjKlMnOpQrStUv", title: "Angebot Muster", kind: "document", updated: "" });
});

test("::artifact with a code/artifact URL works, without a title it is a Claude-Artefakt; updated is kept", () => {
  const [b] = splitAnswer(`::artifact{url="${C}" updated="2026-12-08T20:04:00Z"}`);
  assert.equal(b.k === "artifact" && b.a.id, "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0");
  assert.equal(b.k === "artifact" && b.a.title, "Claude-Artefakt");
  assert.equal(b.k === "artifact" && b.a.updated, "2026-12-08T20:04:00.000Z");
  const [c] = splitAnswer(`::artifact{url="${C}" updated="gestern"}`);
  assert.equal(c.k === "artifact" && c.a.updated, "");
});

test("::artifact with a foreign or fake URL stays text", () => {
  for (const url of ["https://evil.example/artifact/abcdefgh", "https://claude.ai.evil.com/artifact/abcdefgh", "http://claude.ai/artifact/abcdefgh", "https://claude.ai/chat/abcdefgh", "javascript:alert(1)"]) {
    const b = splitAnswer(`::artifact{url="${url}" title="x"}`);
    assert.deepEqual(b.map((x) => x.k), ["md"], url);
  }
});

test("a line that is only a claude.ai artifact link is a card, bare or as [Titel](url)", () => {
  const b = splitAnswer(`Hier:\n${A}\n- [Kalkulation Muster](${C})\n<${A}>\n1. [Plan](${A})`);
  assert.deepEqual(b.map((x) => (x.k === "artifact" ? x.a.title : x.k)), ["md", "Claude-Artefakt", "Kalkulation Muster", "Claude-Artefakt", "Plan"]);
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
  assert.deepEqual(list.map((a) => [a.id, a.title]), [["AbCdEfGhIjKlMnOpQrStUv", "Angebot"], ["0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0", "Claude-Artefakt"]]);
  assert.deepEqual(artifactsIn([`\`\`\`\n${A}\n\`\`\``]), []);
});

test("kindLabel: German for known kinds, else as given", () => {
  assert.deepEqual([kindLabel("document"), kindLabel("site"), kindLabel(""), kindLabel("poster")], ["Dokument", "Seite", "Artefakt", "Poster"]);
});

test("the share token never shows: shownUrl drops sk, keeps the rest", () => {
  assert.equal(shownUrl(`${A}?sk=abc123`), A);
  assert.equal(shownUrl(`${A}?x=1&sk=abc123#t`), `${A}?x=1#t`);
  assert.equal(shownUrl(`${A}?sk=abc123&x=1`), `${A}?x=1`);
  assert.equal(shownUrl("https://example.com/a?sk=1&b=x y"), "https://example.com/a?sk=1&b=x y");
  assert.ok(splitAnswer(`${A}?sk=abc123`)[0].k === "artifact");
});

test("isArtifactUrl and standLabel", () => {
  assert.ok(isArtifactUrl(`${A}?sk=x`) && isArtifactUrl(C) && isArtifactUrl("https://preview.claude.ai/artifact/abcdefgh"));
  assert.ok(!isArtifactUrl("https://claude.ai/new") && !isArtifactUrl("https://claude.ai.evil.com/artifact/abcdefgh"));
  const now = new Date(2026, 11, 8, 22, 0);
  assert.equal(standLabel(new Date(2026, 11, 8, 21, 4).toISOString(), now), "Stand 21:04");
  assert.equal(standLabel(new Date(2026, 11, 7, 9, 5).toISOString(), now), "Stand 7.12., 09:05");
  assert.equal(standLabel(new Date(2025, 11, 7, 9, 5).toISOString(), now), "Stand 7.12.2025, 09:05");
  assert.equal(standLabel(""), "");
  const [b] = splitAnswer(`::artifact{url="${A}" updated="1"}`);
  assert.equal(b.k === "artifact" && b.a.updated, "");
});
