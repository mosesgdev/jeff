// The widget contract (lib/widget.ts): the document the sandboxed frame gets, and the parent's gates for size
// reports and sends. The real-browser half (no access to Jeff's origin, no send without a click) is
// web/test/widget.browser.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEND_GAP_MS, SEND_MAX, WIDGET_CSP, WIDGET_MAX_H, WIDGET_MIN_H, checkSend, frameDoc, sizeOf, themeCss } from "./widget.ts";

const theme = { vars: { "--foreground": "#1c1c1c", "--accent": "#1c1c1c", "--bad": "x;}</style><script>" }, font: '"Inter Variable", system-ui', scheme: "light" as const };

test("CSP, prelude and frame script come first in the head (the file's styles win, its scripts find hermes)", () => {
  const d = frameDoc("<!doctype html><html><head><style>p{color:red}</style></head><body><p>x</p></body></html>", "tok", theme);
  assert.ok(d.startsWith("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\""));
  assert.ok(d.indexOf('id="jeff-theme"') < d.indexOf("p{color:red}"));
  assert.ok(d.indexOf("jeff-widget-size") < d.indexOf("p{color:red}"));
  // a fragment without html/head gets a head of its own; a doctype stays first
  assert.ok(frameDoc("<p>x</p>", "tok", theme).startsWith("<head><meta"));
  assert.ok(frameDoc("<!DOCTYPE html>\n<p>x</p>", "tok", theme).startsWith("<!DOCTYPE html><head><meta"));
});

test("the prelude: the five names, the app font, no margins, a transparent ground; nothing can break out of it", () => {
  const css = themeCss(theme);
  assert.match(css, /:root\{color-scheme:light;--foreground:#1c1c1c;--accent:#1c1c1c\}/);
  assert.match(css, /html,body\{margin:0;padding:0;background:transparent;color:var\(--foreground,inherit\);font-family:"Inter Variable", system-ui;\}/);
  assert.doesNotMatch(css, /<\/style>|<script>|--bad/);
});

test("the CSP forbids every request: no fetch, no frames, pictures only as data:/blob:", () => {
  assert.match(WIDGET_CSP, /default-src 'none'/);
  assert.match(WIDGET_CSP, /connect-src 'none'/);
  assert.match(WIDGET_CSP, /img-src data: blob:;/);
  assert.doesNotMatch(WIDGET_CSP, /'self'|\*|http:/);
});

test("size reports: only this mount's token, clamped", () => {
  assert.deepEqual(sizeOf({ type: "jeff-widget-size", token: "t", height: 5000, width: 300.4 }, "t"), { height: WIDGET_MAX_H, width: 300 });
  assert.deepEqual(sizeOf({ type: "jeff-widget-size", token: "t", height: 3 }, "t"), { height: WIDGET_MIN_H, width: 0 });
  assert.equal(sizeOf({ type: "jeff-widget-size", token: "other", height: 300 }, "t"), null);
  assert.equal(sizeOf({ type: "jeff-widget-size", token: "t", height: Infinity }, "t"), null);
});

test("sends: only from this frame, only after a click, capped and throttled", () => {
  const msg = (text: unknown) => ({ type: "jeff-widget-send", token: "t", id: 1, text });
  const ok = { fromFrame: true, clicked: true, now: 10_000, last: 0 };
  assert.deepEqual(checkSend(msg(" Zeig Q3 "), "t", ok), { id: 1, text: "Zeig Q3", ack: { ok: true } });
  assert.equal(checkSend(msg("x"), "t", { ...ok, fromFrame: false }), null); // another window: no answer at all
  assert.equal(checkSend(msg("x"), "other", ok), null);
  assert.equal(checkSend(msg("x"), "t", { ...ok, clicked: false })?.ack.ok, false); // on load, without a click
  assert.deepEqual(checkSend(msg("x".repeat(SEND_MAX + 1)), "t", ok)?.ack, { ok: false, error: "too-long", max: SEND_MAX });
  assert.deepEqual(checkSend(msg(""), "t", ok)?.ack, { ok: false, error: "invalid" });
  assert.deepEqual(checkSend(msg(42), "t", ok)?.ack, { ok: false, error: "invalid" });
  assert.deepEqual(checkSend(msg("/model gpt"), "t", ok)?.ack, { ok: false, error: "invalid" }); // no slash commands
  assert.deepEqual(checkSend(msg("x"), "t", { ...ok, last: ok.now - SEND_GAP_MS + 1 })?.ack, { ok: false, error: "too-fast" });
});
