const { test } = require("node:test");
const assert = require("node:assert/strict");
const { allowScreenShare, screenShareHandlers, SETTINGS } = require("./screenshare.cjs");

test("macOS' own picker is used; without it nothing is ever chosen for Alex", () => {
  let handler, opts;
  allowScreenShare({ setDisplayMediaRequestHandler: (h, o) => ((handler = h), (opts = o)) });
  assert.deepEqual(opts, { useSystemPicker: true });
  const got = [];
  handler({ videoRequested: true }, (s) => got.push(s));
  assert.deepEqual(got, [null]);
});

test("the settings page is the screen recording one", async () => {
  const opened = [];
  await screenShareHandlers({ getMediaAccessStatus: () => "denied" }, { openExternal: async (u) => void opened.push(u) })["shell:screen-settings"]();
  assert.deepEqual(opened, [SETTINGS]);
});
