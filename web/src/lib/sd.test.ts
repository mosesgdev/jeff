// Markdown through Streamdown (lib/sd.ts) with Jeff's answer lines (lib/answer.ts): directives become rows, MEDIA
// files stay where they stand, links and session chips keep their targets, and while an answer streams half
// Markdown shows closed instead of flipping between raw and formatted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./sd.ts";
import { answerText, holdPartial, splitAnswer } from "./answer.ts";

const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(Markdown, { text, streaming })).replace(/^<link[^>]*>/, "");

test("GitHub Markdown: tables, code with its language, links outside the app, no Tailwind renderers", () => {
  const out = html("**fett** [Seite](https://example.com/a?b=1)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = 1\n```");
  assert.match(out, /<strong>fett<\/strong>/);
  assert.match(out, /<a href="https:\/\/example.com\/a\?b=1" target="_blank" rel="noreferrer">Seite<\/a>/);
  assert.match(out, /<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
  assert.match(out, /<pre><code class="language-ts">const a = 1\n<\/code><\/pre>/);
  assert.doesNotMatch(out, /data-streamdown|<button/);
});

test("session chips (#ses:) and local image paths keep their targets", () => {
  const out = html("Siehe [Steuer](#ses:abc%2Fd) ![Plan](/Users/x/plan.png)");
  assert.match(out, /href="#ses:abc%2Fd"/);
  assert.match(out, /<img src="\/Users\/x\/plan.png" alt="Plan"\/>/);
});

test("raw HTML is never rendered as HTML", () => {
  const out = html("Ein <script>alert(1)</script> und <b>x</b>");
  assert.doesNotMatch(out, /<script>|<b>/);
});

test("directives with Streamdown: ::view and ::browser become rows, MEDIA a file, the rest Markdown", () => {
  const answer = [
    "Hier **kurz**:",
    '::view{name="buzz" channel="#team" thread="t1" from="Maya" text="Hallo"}',
    "MEDIA:/Users/x/bericht.pdf",
    "Weiter mit [Link](https://x.de).",
    '::browser{url="https://example.com/a" title="Seite"}',
    "```",
    '::view{name="mail" text="im Codeblock bleibt es Code"}',
    "```",
  ].join("\n");
  const blocks = splitAnswer(answer);
  assert.deepEqual(
    blocks.map((b) => b.k + (b.k === "row" ? ":" + b.kind : "")),
    ["md", "row:view", "media", "md", "row:browser", "md"],
  );
  const md = blocks.filter((b) => b.k === "md").map((b) => html((b as { text: string }).text)).join("");
  assert.doesNotMatch(md, /::browser|MEDIA:/);
  assert.match(md, /<strong>kurz<\/strong>/);
  assert.match(md, /<code>::view\{name=&quot;mail&quot;/); // a directive inside a fence stays code
  assert.equal(answerText(answer).includes("::browser"), false);
  assert.equal(answerText(answer).includes("/Users/x/bericht.pdf"), true);
});

test("a directive without what it needs is a quiet line, never raw (generative UI, Paket 3)", () => {
  assert.deepEqual(splitAnswer('::browser{url="ftp://x"}').map((b) => b.k), ["note"]);
  assert.deepEqual(splitAnswer('::view{text="ohne Namen"}').map((b) => b.k), ["note"]);
});

test("streaming: an open code block, half a table and a lone ** do not show raw", () => {
  assert.match(html("Text **halb", true), /<strong>halb<\/strong>/);
  assert.match(html("```py\nprint(1)\n", true), /<pre><code class="language-py">print\(1\)/);
  // the same text finished but unbalanced stays as written (no guessing outside streaming)
  assert.doesNotMatch(html("Text **halb"), /<strong>/);
  // a table head waits for its rule row, then shows as a table
  assert.equal(holdPartial("Zahlen:\n| a | b |"), "Zahlen:");
  assert.equal(holdPartial("Zahlen:\n| a | b |\n|---|"), "Zahlen:");
  assert.equal(holdPartial("Zahlen:\n| a | b |\n|---|---|"), "Zahlen:\n| a | b |\n|---|---|");
  assert.equal(holdPartial("| a | b |\n|---|---|\n| 1 | 2"), "| a | b |\n|---|---|\n| 1 | 2");
});

test("streaming: a half directive or a growing MEDIA path waits until its line is whole", () => {
  assert.equal(holdPartial('Gleich:\n::view{name="buzz" text="Hal'), "Gleich:");
  assert.equal(holdPartial("Gleich:\n::"), "Gleich:");
  assert.equal(holdPartial("Datei:\nMEDIA:/Users/x/beri"), "Datei:");
  assert.equal(holdPartial('Gleich:\n::view{name="buzz" text="Hallo"}'), 'Gleich:\n::view{name="buzz" text="Hallo"}');
  assert.equal(holdPartial("Datei:\nMEDIA:/Users/x/bericht.pdf\n"), "Datei:\nMEDIA:/Users/x/bericht.pdf\n");
  // inside an open code block nothing is held
  assert.equal(holdPartial("```\n| a |"), "```\n| a |");
});
