// Dictation through Hex (local, on this Mac), when it is installed: the composer's mic starts a Hex
// recording that answers with the text instead of pasting it, and stops or cancels it. Hex's own hotkey
// keeps working everywhere as before.
const { execFile } = require("node:child_process");
const fs = require("node:fs");

const HEX = "/Applications/Hex.app/Contents/MacOS/hex";
const run = (args, timeout) =>
  new Promise((ok) => execFile(HEX, args, { timeout, maxBuffer: 4 << 20 }, (err, out) => ok({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: String(out ?? "").trim() })));

function hexHandlers() {
  return {
    "hex:available": async () => fs.existsSync(HEX) && (await run(["status"], 5000)).code === 0,
    /** Starts a recording; resolves with the text when it ends (stop, or Hex's shortcut). "" = nothing heard. */
    "hex:start": async () => {
      const r = await run(["dictation", "start", "--print"], 30 * 60_000);
      if (r.code === 4) return "";
      if (r.code !== 0) throw new Error(r.code === 3 ? "Hex läuft nicht." : "Hex konnte nicht diktieren.");
      return r.out;
    },
    "hex:stop": () => run(["dictation", "stop"], 10_000).then(() => true),
    "hex:cancel": () => run(["dictation", "cancel"], 10_000).then(() => true),
  };
}

module.exports = { hexHandlers };
