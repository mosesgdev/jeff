// Answers split into Markdown, rows and artifact cards: the ::artifact directive, MEDIA paths with a known
// extension, and code fences that keep both as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText, artifactsIn, splitAnswer, versionsOf, viewOf } from "./answer.ts";

test("::artifact becomes an artifact block with its attributes", () => {
  const b = splitAnswer('Steht.\n::artifact{path="/Users/x/.hermes/cache/artifacts/angebot.pdf" kind="document" title="Angebot Muster" version="2" status="entwurf"}\nMehr Text.');
  assert.deepEqual(b.map((x) => x.k), ["md", "artifact", "md"]);
  const a = b[1].k === "artifact" ? b[1].a : null;
  assert.deepEqual(a, { path: "/Users/x/.hermes/cache/artifacts/angebot.pdf", kind: "document", title: "Angebot Muster", version: "v2", draft: true, ext: "pdf" });
});

test("::artifact without a kind takes it from the extension, without a title the file name", () => {
  const [b] = splitAnswer('::artifact{path="/tmp/Kalkulation Muster.xlsx"}');
  assert.equal(b.k, "artifact");
  if (b.k !== "artifact") return;
  assert.equal(b.a.kind, "spreadsheet");
  assert.equal(b.a.title, "Kalkulation Muster");
  assert.equal(b.a.version, "");
  assert.equal(b.a.draft, false);
});

test("::artifact with an unknown kind falls back to the extension; without an absolute path it stays text", () => {
  const [a] = splitAnswer('::artifact{path="/a/site.html" kind="spaceship"}');
  assert.equal(a.k === "artifact" && a.a.kind, "site");
  const b = splitAnswer('::artifact{path="relativ/datei.pdf"}');
  assert.deepEqual(b, [{ k: "md", text: '::artifact{path="relativ/datei.pdf"}' }]);
});

test("MEDIA with a known extension is an artifact card, other files stay media", () => {
  const b = splitAnswer("Hier:\nMEDIA:/Users/x/.hermes/cache/report.pptx\nMEDIA:/Users/x/.hermes/cache/foto.jpg\nMEDIA:/Users/x/.hermes/cache/seite.html\nMEDIA:/Users/x/.hermes/cache/notiz.md");
  assert.deepEqual(b.map((x) => (x.k === "artifact" ? `artifact:${x.a.kind}` : x.k)), ["md", "artifact:presentation", "media", "artifact:site", "artifact:document"]);
});

test("Directives and MEDIA inside a code fence stay code", () => {
  const text = 'So sieht das aus:\n```\n::artifact{path="/a/b.pdf"}\nMEDIA:/a/b.pdf\n```\nEnde';
  const b = splitAnswer(text);
  assert.equal(b.length, 1);
  assert.equal(b[0].k, "md");
  assert.ok(b[0].k === "md" && b[0].text.includes('::artifact{path="/a/b.pdf"}'));
});

test("view and browser rows are unchanged", () => {
  const b = splitAnswer('Text\n::browser{url="https://example.com" title="Ex"}\n::view{name="mail" from="A" text="B"}\n::browser{url="javascript:alert(1)"}');
  assert.deepEqual(b.map((x) => x.k), ["md", "row", "row", "md"]);
});

test("answerText keeps the artifact's path", () => {
  assert.equal(answerText('Hallo\n::artifact{path="/a/b.pdf"}'), "Hallo\n\n/a/b.pdf");
});

test("artifactsIn: newest first, each path and version once; versionsOf groups by title", () => {
  const list = artifactsIn([
    '::artifact{path="/a/angebot-v1.pdf" title="Angebot" version="1"}',
    '::artifact{path="/a/kalk.xlsx" title="Kalkulation"}',
    '::artifact{path="/a/angebot-v2.pdf" title="Angebot" version="2"}\n::artifact{path="/a/kalk.xlsx" title="Kalkulation"}',
  ]);
  assert.deepEqual(list.map((a) => a.path), ["/a/kalk.xlsx", "/a/angebot-v2.pdf", "/a/angebot-v1.pdf"]);
  assert.deepEqual(versionsOf(list[1], list).map((a) => a.version), ["v2", "v1"]);
});

test("viewOf picks how the pane shows a file", () => {
  assert.deepEqual(["html", "pdf", "png", "md", "docx", "pptx", "xlsx", "zip"].map((ext) => viewOf({ ext })), ["html", "pdf", "image", "markdown", "office", "office", "office", "file"]);
});
