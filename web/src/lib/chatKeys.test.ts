import { test } from "node:test";
import assert from "node:assert/strict";
import { chatKeys } from "./chatKeys.ts";

const u = (text: string) => ({ role: "user" as const, text });
const a = (text: string) => ({ role: "assistant" as const, text });

test("a message keeps its name when older ones fall out and when its answer grows", () => {
  const all = [u("eins"), a("1"), u("zwei"), a("2"), a("2b"), u("drei"), a("3")];
  const names = chatKeys(all);
  assert.equal(new Set(names).size, all.length);
  assert.deepEqual(chatKeys(all.slice(2)), names.slice(2));
  assert.deepEqual(chatKeys([...all.slice(0, 6), a("3 und mehr"), u("vier")]).slice(0, 7), names);
});

test("the same words twice are two messages; a command's note keeps its name when its answer comes", () => {
  assert.equal(new Set(chatKeys([u("weiter"), a("x"), u("weiter"), a("y")])).size, 4);
  assert.deepEqual(chatKeys([{ role: "note", text: "", cmd: "/usage" }]), chatKeys([{ role: "note", text: "12 %", cmd: "/usage" }]));
});
