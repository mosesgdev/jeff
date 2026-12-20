import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText } from "./parse.ts";

test("htmlToText decodes named, decimal and hex entities", () => {
  assert.equal(htmlToText("<p>er&ouml;ffnen f&uuml;r Stra&szlig;e &Auml;rger &euro; &hellip;</p>"), "eröffnen für Straße Ärger € …");
  assert.equal(htmlToText("&#252;ber &#x00e4; &#X7B;x&#125;"), "über ä {x}");
});

test("htmlToText turns &nbsp; into a plain space", () => {
  assert.equal(htmlToText("a&nbsp;b"), "a b");
});

test("htmlToText decodes only once", () => {
  assert.equal(htmlToText("&amp;amp; &amp;lt;b&amp;gt; &lt;b&gt;"), "&amp; &lt;b&gt; <b>");
});
