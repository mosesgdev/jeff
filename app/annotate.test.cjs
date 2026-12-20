// Annotate mode, main-process checks: what the picker and the page world send is page data; only the right shapes
// and sizes pass. Run: node --test app/annotate.test.cjs (part of pnpm test).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { checkEvent, checkReact, checkArgs, cropRect, STYLE_KEYS } = require("./annotate.cjs");

const el = (o = {}) => ({ tag: "button", id: "go", classes: ["a", 7, "b"], attrs: { type: "button", onclick: "evil()" }, text: "Los", html: "<button>Los</button>", path: "main > button", rect: { x: 1, y: 2, width: 3, height: 4 }, styles: { color: "red", "-webkit-evil": "x", display: 5 }, source: null, ...o });
const pick = (o = {}) => ({ t: "element", x: 10, y: 20, rect: { x: 1, y: 2, width: 30, height: 40 }, viewport: { width: 800, height: 600, dpr: 2 }, el: el(), ...o });

test("app page arguments: a positive tab id and a boolean, nothing else", () => {
  assert.deepEqual(checkArgs(3, true), { tab: 3, on: true });
  assert.deepEqual(checkArgs("4", false), { tab: 4, on: false });
  for (const [id, on] of [[0, true], [-1, true], [1.5, true], [NaN, true], ["x", true], [2, "yes"], [2, 1], [2 ** 60, true], [{}, true]]) assert.equal(checkArgs(id, on), null, `${id} ${on}`);
});

test("picker events: only known shapes pass", () => {
  assert.deepEqual(checkEvent({ t: "esc", extra: 1 }), { t: "esc" });
  assert.deepEqual(checkEvent({ t: "hover", key: 3, x: 1, y: 2 }), { t: "hover", key: 3, x: 1, y: 2 });
  for (const bad of [null, "esc", 5, {}, { t: "run" }, { t: "hover", key: "1", x: 1, y: 2 }, { t: "hover", key: 1, x: Infinity, y: 2 }, pick({ rect: null }), pick({ viewport: null }), pick({ x: "1" }), pick({ el: null }), pick({ el: el({ tag: "<img onerror=x>" }) })])
    assert.equal(checkEvent(bad), null, JSON.stringify(bad));
});

test("an element pick keeps allowlisted styles and attributes, cuts sizes, drops the rest", () => {
  const m = checkEvent(pick({ el: el({ text: "x".repeat(5000), html: "y".repeat(50_000), id: "i".repeat(500) }) }));
  assert.equal(m.t, "element");
  assert.equal(m.el.tag, "button");
  assert.deepEqual(m.el.classes, ["a", "b"]);
  assert.deepEqual(m.el.attrs, { type: "button" });
  assert.deepEqual(m.el.styles, { color: "red" });
  assert.equal(m.el.text.length, 300);
  assert.equal(m.el.html.length, 2001);
  assert.equal(m.el.id.length, 100);
  assert.ok(Object.keys(m.el.styles).every((k) => STYLE_KEYS.includes(k)));
  assert.deepEqual(m.viewport, { width: 800, height: 600, dpr: 2 });
});

test("an area may come without an element; Astro source needs a file and a line:column", () => {
  const a = checkEvent(pick({ t: "area", el: null }));
  assert.equal(a.t, "area");
  assert.equal(a.el, null);
  const s = checkEvent(pick({ el: el({ source: { file: "/r/src/H.astro", loc: "12:3" } }) }));
  assert.deepEqual(s.el.source, { file: "/r/src/H.astro", loc: "12:3" });
  assert.deepEqual(checkEvent(pick({ el: el({ source: { file: "/r/H.astro", loc: "drop table" } }) })).el.source, { file: "/r/H.astro", loc: "" });
  assert.equal(checkEvent(pick({ el: el({ source: { file: 7 } }) })).el.source, null);
});

test("React info from the page world: names must look like names, a source needs a real line", () => {
  assert.deepEqual(checkReact({ components: ["Header", "App", "<script>", 5, "x".repeat(200)], source: null }), { components: ["Header", "App"], source: null });
  assert.deepEqual(checkReact({ components: [], source: { file: "/a/H.tsx", line: 42, column: 5 } }), { components: [], source: { file: "/a/H.tsx", line: 42, column: 5 } });
  assert.equal(checkReact({ source: { file: "/a/H.tsx", line: 0 } }).source, null);
  assert.equal(checkReact({ source: { file: "/a/H.tsx", line: 1.5 } }).source, null);
  assert.deepEqual(checkReact(null), { components: [], source: null });
  assert.deepEqual(checkReact("x"), { components: [], source: null });
});

test("crop: a margin around the pick, never outside the view", () => {
  assert.deepEqual(cropRect({ x: 100, y: 50, width: 40, height: 20 }, { width: 800, height: 600 }), { x: 92, y: 42, width: 56, height: 36 });
  assert.deepEqual(cropRect({ x: -50, y: -10, width: 2000, height: 3000 }, { width: 800, height: 600 }), { x: 0, y: 0, width: 800, height: 600 });
});
