// Jeff's plain-text decisions become choice cards: one card per decision group, options in code fences too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { choicesIn } from "./choices.ts";

const MSG = `Den Preis halte ich als geeinigt fest. Wie hoch ist er? Dann trage ich ihn im Vault ein.

Damit ich loslegen kann, brauche ich von dir zwei Entscheidungen:
\`\`\`
A) Kerntabellen behalten, Import-Teil ersetzen, Koordinaten/Regionen/Wiederbesuch ergänzen, neue UI von null
B) Backend komplett behalten, nur neue UI
\`\`\`
\`\`\`
1) Ich speichere die ZIP selbst aus WhatsApp in ~/Downloads
2) Hebe die 64-MB-Grenze in legacy-app an
\`\`\``;

test("two decision groups in code fences become two groups under one question", () => {
  const a = choicesIn(MSG)!;
  assert.ok(a, "found");
  assert.match(a.question, /zwei Entscheidungen/);
  assert.equal(a.groups?.length, 2);
  assert.deepEqual(a.groups![0].map((o) => o.reply!.slice(0, 2)), ["A)", "B)"]);
  assert.deepEqual(a.groups![1].map((o) => o.reply!.slice(0, 2)), ["1)", "2)"]);
  assert.equal(a.options.length, 4);
});

test("a single question with lettered options stays one group", () => {
  const a = choicesIn("Womit soll ich weitermachen?\n\nA) Impressum prüfen\nB) Logo tauschen")!;
  assert.equal(a.groups, undefined);
  assert.equal(a.options.length, 2);
});

test("a plain list of steps after a colon stays text", () => {
  assert.equal(choicesIn("So gehst du vor:\n1. Öffne die App\n2. Tippe auf Export"), null);
});
