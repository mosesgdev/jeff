// A session's one-line preview (lists, Eingang cards, push): no directive syntax of any kind (generative UI).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLine } from "./preview.ts";

const A = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c";

test("an artifact shows by its title, widgets and unknown directives are gone, also when cut inside one", () => {
  assert.equal(cleanLine(`Fertig. ::artifact{url="${A}" title="Muster GmbH: Fragen"} ::preview{file="/Users/x/a.html"} ::chart{title="x"} Bis gleich`), "Fertig. Muster GmbH: Fragen Bis gleich");
  assert.equal(cleanLine(`Fertig. ::preview{file="/Users/x/a.ht`), "Fertig.");
  assert.equal(cleanLine('Hier ::view{name="mail" from="A" text="B"} ::browser{url="https://example.com"}'), "Hier");
});
