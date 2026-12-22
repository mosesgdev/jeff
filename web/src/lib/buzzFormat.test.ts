import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFormat, formatKey, pastedTable } from "./buzzFormat.ts";

const on = (t: string, f: Parameters<typeof applyFormat>[3]) => {
  const s = t.indexOf("["), e = t.indexOf("]") - 1;
  const r = applyFormat(t.replace("[", "").replace("]", ""), s, e, f);
  return r.text.slice(0, r.start) + "[" + r.text.slice(r.start, r.end) + "]" + r.text.slice(r.end);
};

test("inline formats wrap the selection, keep edge spaces outside, and a second press takes them off", () => {
  assert.equal(on("ein [Wort ]hier", "bold"), "ein **[Wort]** hier");
  assert.equal(on("ein **[Wort]** hier", "bold"), "ein [Wort] hier");
  assert.equal(on("ein [**Wort**] hier", "bold"), "ein [Wort] hier");
  assert.equal(on("x []", "code"), "x `[]`");
  assert.equal(on("[alt]", "strike"), "~~[alt]~~");
  assert.equal(on("[schräg]", "italic"), "_[schräg]_");
});

test("link, code block and line formats as Buzz writes them", () => {
  assert.equal(on("siehe [Handbuch]", "link"), "siehe [Handbuch]([https://])");
  assert.equal(on("[https://example.com/a]", "link"), "[[]](https://example.com/a)");
  assert.equal(on("vorher [a = 1]", "codeBlock"), "vorher \n```\n[a = 1]\n```");
  assert.equal(on("[eins\nzwei]", "bullets"), "- [eins\n- zwei]");
  assert.equal(on("- [eins\n- zwei]", "bullets"), "[eins\nzwei]");
  assert.equal(on("[eins\nzwei]", "numbers"), "1. [eins\n2. zwei]");
  assert.equal(on("- [eins]", "quote"), "> [eins]");
});

test("shortcuts: Buzz's chords on the physical key; ⌘K stays Jeff's", () => {
  const k = (key: string, code: string, shift = false, alt = false) => formatKey({ key, code, metaKey: true, ctrlKey: false, shiftKey: shift, altKey: alt });
  assert.equal(k("b", "KeyB"), "bold");
  assert.equal(k("*", "Digit8", true), "bullets");
  assert.equal(k("ç", "KeyC", false, true), "codeBlock");
  assert.equal(k("U", "KeyU", true), "link");
  assert.equal(k("k", "KeyK"), null);
  assert.equal(formatKey({ key: "b", code: "KeyB", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }), null);
});

test("a pasted tab-separated table becomes a Markdown table; one line or too many cells stay as they are", () => {
  assert.equal(pastedTable("", "Thema\tWer\nNord\tJonas\nZahlen\tMa|ra\n"), "| Thema | Wer |\n| --- | --- |\n| Nord | Jonas |\n| Zahlen | Ma\\|ra |");
  assert.equal(pastedTable("", "a\tb"), null);
  assert.equal(pastedTable("", "kein\nTabelle"), null);
  assert.equal(pastedTable("", Array.from({ length: 600 }, () => "a\tb").join("\n")), null);
});
