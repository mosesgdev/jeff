// Test page for the Jeff figure (web/test/avatar.browser.test.ts drives it headless).
// window.probe(size, pose, work) paints one pose (under 100px through the figure's own WebGL canvas, as on the
// page) and returns where the head is: the bounding box of its pixels and how many are the eyes' white.
// window.show(dark, size) shows the figure live in each state, for recordings.
import { JAV } from "../../src/ui/jeffAvatar.ts";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";

const W = window as unknown as Record<string, unknown>;
const cv = (n: number) => Object.assign(document.createElement("canvas"), { width: n, height: n });
const direct: Record<number, HTMLCanvasElement> = {};
W.probe = (size: number, S: Record<string, number>, work: boolean) => {
  const n = size * 2;
  const b = cv(n);
  if (size < 100) {
    const g = (direct[n] ??= cv(n));
    g.dataset.gl = "1";
    (JAV as any)._draw(g, { ...S }, "#111", "#fff", 0, work, size);
    b.getContext("2d")!.drawImage(g, 0, 0);
  } else (JAV as any)._draw(b, { ...S }, "#111", "#fff", 0, work, size);
  const d = b.getContext("2d")!.getImageData(0, 0, n, n).data;
  let x0 = n, y0 = n, x1 = -1, y1 = -1, white = 0, dark = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      if (d[i + 3] < 128) continue;
      x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
      if (d[i] > 200) white++;
      else dark++;
    }
  return { n, x0, y0, x1, y1, white, dark, png: b.toDataURL() };
};
W.show = (dark: boolean, size: number) => {
  const root = document.getElementById("root")!;
  root.className = "rd" + (dark ? " dark" : "");
  document.body.style.background = dark ? "#141414" : "#fff";
  const fig = (k: string, m: string) => `<span class="rd-jav" data-jk="${k}" data-jm="${m}" data-sz="${size}" style="width:${size}px;height:${size}px"></span>`;
  root.innerHTML = `<div style="display:flex;gap:24px;padding:24px">${["idle", "work", "need", "done"].map((m) => fig("f-" + m, m)).join("")}</div>`;
  JAV.req();
};
