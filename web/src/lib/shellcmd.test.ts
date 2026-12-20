import { test } from "node:test";
import assert from "node:assert/strict";
import { shellCommand, terminalInput } from "./shellcmd.ts";

test("shell languages get Play, others not", () => {
  for (const l of ["sh", "bash", "zsh", "shell", "console", "BASH"]) assert.equal(shellCommand(l, "echo hallo && pwd\n"), "echo hallo && pwd");
  for (const l of ["json", "ts", "python", "text"]) assert.equal(shellCommand(l, "echo hallo"), null);
});

test("console drops the prompt and the output lines", () => {
  assert.equal(shellCommand("console", "$ ls\nfoo bar\n$ pwd\n/x"), "ls\npwd");
  assert.equal(shellCommand("console", "git status"), "git status");
});

test("no language: one line that looks like a command", () => {
  assert.equal(shellCommand("", "pnpm typecheck"), "pnpm typecheck");
  assert.equal(shellCommand("", "$ git status"), "git status");
  assert.equal(shellCommand("", "scripts/deploy-mini1.sh"), "scripts/deploy-mini1.sh");
  assert.equal(shellCommand("", "Hallo Rafael, kurz zur Info."), null);
  assert.equal(shellCommand("", "git status\ngit pull"), null);
  assert.equal(shellCommand("", "   "), null);
});

test("several lines go as one bracketed paste, then Enter", () => {
  assert.equal(terminalInput("echo a", true), "echo a\r");
  assert.equal(terminalInput("a\nb", true), "\x1b[200~a\rb\x1b[201~\r");
  assert.equal(terminalInput("a\nb", false), "a\rb\r");
});
