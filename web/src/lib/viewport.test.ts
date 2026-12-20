// Device sizes in the browser pane: fitting a device into the stage and moving between page and stage coordinates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEVICES, LABEL_H, PAD, deviceKey, deviceLabel, fitDevice, isDevice, toPage, toStage } from "./viewport.ts";

test("desktop fills the stage at 1:1, no label", () => {
  assert.deepEqual(fitDevice({ width: 700.6, height: 900.2 }, "desktop"), { device: "desktop", view: { x: 0, y: 0, width: 700, height: 900 }, scale: 1, label: null });
  assert.equal(fitDevice({ width: 10, height: 900 }, "desktop"), null);
});

test("a device that fits shows at 100 %, centred under the label", () => {
  const f = fitDevice({ width: 1000, height: 1000 }, "mobile")!;
  assert.equal(f.scale, 1);
  assert.deepEqual(f.view, { x: 305, y: LABEL_H, width: 390, height: 844 });
  assert.equal(f.label, "Mobil 390×844 · 100 %");
});

test("a smaller stage scales the device down; it keeps its aspect and stays inside", () => {
  const stage = { width: 620, height: 640 };
  const f = fitDevice(stage, "mobile")!;
  const availH = stage.height - LABEL_H - PAD;
  assert.ok(Math.abs(f.scale - availH / 844) < 0.001, `scale ${f.scale}`);
  assert.equal(f.label, `Mobil 390×844 · ${Math.round(f.scale * 100)} %`);
  assert.ok(f.view.y + f.view.height <= stage.height - PAD + 0.5);
  assert.ok(Math.abs(f.view.width / f.view.height - 390 / 844) < 0.01);
  assert.equal(f.view.x, Math.round((stage.width - f.view.width) / 2));
  // Laptop is limited by the width.
  const l = fitDevice({ width: 700, height: 900 }, "laptop")!;
  assert.ok(Math.abs(l.scale - (700 - 2 * PAD) / 1440) < 0.001);
  assert.ok(l.view.width <= 700 - 2 * PAD);
  assert.equal(l.label, `Laptop 1440×900 · ${Math.round(l.scale * 100)} %`);
});

test("too small a stage shows nothing", () => {
  assert.equal(fitDevice({ width: 50, height: 800 }, "tablet"), null);
  assert.equal(fitDevice({ width: 800, height: 60 }, "tablet"), null);
});

test("page ↔ stage: a pick's rect lands where Alex saw it, and back", () => {
  const f = fitDevice({ width: 500, height: 560 }, "mobile")!; // ~62 %
  const r = { x: 100, y: 200, width: 50, height: 20 };
  const s = toStage(f, r);
  assert.ok(Math.abs(s.x - (f.view.x + 100 * f.scale)) < 1e-9);
  assert.ok(Math.abs(s.y - (f.view.y + 200 * f.scale)) < 1e-9);
  assert.ok(Math.abs(s.width - 50 * f.scale) < 1e-9);
  const back = toPage(f, { x: s.x, y: s.y })!;
  assert.ok(Math.abs(back.x - 100) < 1e-9 && Math.abs(back.y - 200) < 1e-9);
  // Outside the view: none.
  assert.equal(toPage(f, { x: f.view.x - 1, y: f.view.y + 5 }), null);
  // A rect partly outside the page is cut to the view.
  const cut = toStage(f, { x: 350, y: 800, width: 200, height: 200 });
  assert.ok(cut.x + cut.width <= f.view.x + f.view.width + 1e-9 && cut.y + cut.height <= f.view.y + f.view.height + 1e-9);
  // Desktop: the identity.
  const d = fitDevice({ width: 800, height: 600 }, "desktop")!;
  assert.deepEqual(toStage(d, r), r);
});

test("labels, names, keys", () => {
  assert.equal(deviceLabel("desktop", 1), null);
  assert.equal(deviceLabel("tablet", 0.5), "Tablet 820×1180 · 50 %");
  assert.deepEqual(Object.values(DEVICES).map((d) => [d.width, d.height]), [[1440, 900], [820, 1180], [390, 844]]);
  assert.ok(isDevice("mobile") && !isDevice("phone") && !isDevice(null));
  const k = (key: string, o = {}) => deviceKey({ key, code: `Digit${key}`, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...o });
  assert.deepEqual(["1", "2", "3", "4"].map((n) => k(n)), ["desktop", "laptop", "tablet", "mobile"]);
  assert.equal(k("5"), null);
  assert.equal(k("1", { metaKey: true }), null);
  assert.equal(k("1", { ctrlKey: false }), null);
});
