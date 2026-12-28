const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { keepView } = require("./keepview.cjs");

const URL_ = "http://127.0.0.1:4410/?shell=mac";
function page(t, hash = "#start") {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const wc = Object.assign(new EventEmitter(), { loads: [], gone: false, isDestroyed: () => wc.gone, loadURL: async (u) => void wc.loads.push(u) });
  keepView(wc, { url: URL_, hash, log: () => {} });
  assert.deepEqual(wc.loads.splice(0), [URL_ + hash]);
  return { wc, fail: (code, main) => wc.emit("did-fail-load", {}, code, "", "x", main), crash: () => wc.emit("render-process-gone", {}, { reason: "crashed" }), tick: (ms) => t.mock.timers.tick(ms) };
}

test("a failed or aborted frame and an aborted page load reload nothing", (t) => {
  const p = page(t);
  p.fail(-3, false);
  p.fail(-105, false);
  p.fail(-3, true);
  p.tick(60_000);
  assert.deepEqual(p.wc.loads, []);
});

test("the server gone: the last view again and again, one timer at a time", (t) => {
  const p = page(t);
  p.wc.emit("did-navigate", {}, URL_ + "#start");
  p.wc.emit("did-navigate-in-page", {}, URL_ + "#session%3Aa", true);
  p.wc.emit("did-navigate-in-page", {}, URL_ + "#frame", false);
  p.fail(-102, true);
  p.fail(-102, true);
  p.crash();
  p.tick(1000);
  assert.deepEqual(p.wc.loads.splice(0), [URL_ + "#session%3Aa"]);
  p.fail(-102, true);
  p.tick(2999);
  assert.deepEqual(p.wc.loads, []);
  p.tick(1);
  assert.deepEqual(p.wc.loads, [URL_ + "#session%3Aa"]);
});

test("only the app's own page counts as a view", (t) => {
  const p = page(t);
  for (const u of ["chrome-error://chromewebdata/", "https://example.com/?shell=mac#boese", "http://127.0.0.1:4410/api/media?path=x#y", "about:blank", "kaputt"]) p.wc.emit("did-navigate", {}, u);
  p.crash();
  p.tick(1000);
  assert.deepEqual(p.wc.loads, [URL_ + "#start"]);
});

test("a view that crashes the page three times within a minute is let go", (t) => {
  const p = page(t);
  for (let i = 0; i < 3; i++) p.crash(), p.tick(1000);
  assert.deepEqual(p.wc.loads, [URL_ + "#start", URL_ + "#start", URL_]);
});

test("a closed window loads nothing any more", (t) => {
  const p = page(t);
  p.fail(-102, true);
  p.wc.gone = true;
  p.wc.emit("destroyed");
  p.tick(5000);
  assert.deepEqual(p.wc.loads, []);
});
