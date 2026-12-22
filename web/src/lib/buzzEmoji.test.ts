import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { emojiQuery, emoticonBefore, searchEmoji, setEmojiData } from "./buzzEmoji.ts";

setEmojiData(JSON.parse(readFileSync(createRequire(import.meta.url).resolve("@emoji-mart/data"), "utf8")));

test("emoji query as Buzz: ':name' at a boundary, not in URLs, times or std::vector", () => {
  assert.deepEqual(emojiQuery("Hallo :wa", 9), { start: 6, end: 9, query: "wa" });
  assert.equal(emojiQuery("https://x.de:80", 15), null);
  assert.equal(emojiQuery("um 12:30", 8), null);
  assert.equal(emojiQuery("std::vector", 11), null);
  assert.equal(emojiQuery(":a", 2), null, "two characters at least");
  assert.deepEqual(emojiQuery("😄:wave", 7)?.query, "wave");
});

test("emoticons turn into emoji after a space, as their own word, not in code or a parenthesis", () => {
  assert.equal(emoticonBefore("super :D "), "super 😄 ");
  assert.equal(emoticonBefore(">:( "), "😠 ");
  assert.equal(emoticonBefore("a:D "), null);
  assert.equal(emoticonBefore("`x :D "), null);
  assert.equal(emoticonBefore("(siehe Seite 8) "), null);
  assert.equal(emoticonBefore("<3 "), "❤️ ");
  assert.equal(emoticonBefore("kein Gesicht "), null);
});

test("search: the literal shortcode first, then prefixes and keywords", async () => {
  const r = await searchEmoji("tada");
  assert.equal(r[0].text, "🎉");
  const t = await searchEmoji("thumbs");
  assert.ok(t.some((x) => x.text === "👍"));
  assert.equal((await searchEmoji("+1"))[0].text, "👍");
});
