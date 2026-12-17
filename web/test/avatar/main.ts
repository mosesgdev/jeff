// Test page for the Jeff figure (web/test/avatar.browser.test.ts drives it headless).
// window.cmp(size, pose, fg, bg, t, work) paints one pose with the old and the new code and returns how many
// pixels differ (and by how much at most); under 100px through the figure's own WebGL canvas, as on the page.
// window.show(dark, size) shows the old and the new figure live in each state, for recordings.
import { JAV as NEW } from "../../src/ui/jeffAvatar.ts";
import { JAV as OLD } from "./jeffAvatar.old.ts";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";

const W = window as unknown as Record<string, unknown>;
const cv = (n: number) => Object.assign(document.createElement("canvas"), { width: n, height: n });
const direct: Record<number, HTMLCanvasElement> = {};
const px = (c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
W.cmp = (size: number, S: Record<string, number>, fg: string, bg: string, t: number, work: boolean) => {
  const n = size * 2;
  const a = cv(n);
  const b = cv(n);
  (OLD as any)._draw(a, { ...S }, fg, bg, t, work);
  (NEW as any)._draw(b, { ...S }, fg, bg, t, work, size);
  // an animated figure under 100px draws straight into its own WebGL canvas: read it back the same way
  if (size < 100) {
    // one per size, like one per figure on the page (a browser keeps only so many WebGL contexts)
    const g = (direct[n] ??= cv(n));
    g.dataset.gl = "1";
    (NEW as any)._draw(g, { ...S }, fg, bg, t, work, size);
    const c = b.getContext("2d")!;
    c.clearRect(0, 0, n, n);
    c.drawImage(g, 0, 0);
  }
  const x = px(a);
  const y = px(b);
  let diff = 0;
  let max = 0;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(x[i] - y[i]);
    if (d) diff++, (max = Math.max(max, d));
  }
  return { diff, max, of: x.length, a: a.toDataURL(), b: b.toDataURL() };
};
// The old and the new figure side by side, each state in a row, for a recording (old ones carry .rd-javo,
// which only the old code animates).
W.show = (dark: boolean, size: number) => {
  const root = document.getElementById("root")!;
  root.className = "rd" + (dark ? " dark" : "");
  const bg = dark ? "#141414" : "#fff";
  const ink = dark ? "#f2f2f2" : "#111";
  document.body.style.background = bg;
  const fig = (cls: string, k: string, m: string) =>
    `<span class="${cls}" data-jk="${k}" data-jm="${m}" data-sz="${size}" style="position:relative;display:inline-flex;width:${size}px;height:${size}px"></span>`;
  root.innerHTML =
    `<style>.rd-javo>canvas,.rd-jav>canvas{position:absolute;inset:0;width:100%;height:100%}.lab{font:13px system-ui;color:${ink};opacity:.6}</style>` +
    `<table style="border-spacing:24px 10px"><tr><td></td>` +
    ["idle", "work", "need"].map((m) => `<td class="lab">${m}</td>`).join("") +
    `</tr>` +
    [["vorher", "rd-javo", "o-"], ["nachher", "rd-jav", "n-"]].map(([l, cls, k]) => `<tr><td class="lab">${l}</td>` + ["idle", "work", "need"].map((m) => `<td>${fig(cls, k + m, m)}</td>`).join("") + `</tr>`).join("") +
    `</table>`;
  OLD.req();
  NEW.req();
};
// One figure, old or new, in one state (for measuring what each costs).
W.one = (impl: "old" | "new", mode: string, size: number) => {
  const root = document.getElementById("root")!;
  root.className = "rd";
  root.innerHTML = `<style>.rd-javo>canvas,.rd-jav>canvas{position:absolute;inset:0;width:100%;height:100%}</style><span class="${impl === "old" ? "rd-javo" : "rd-jav"}" data-jk="${impl}-${mode}" data-jm="${mode}" data-sz="${size}" style="position:relative;display:inline-flex;margin:16px;width:${size}px;height:${size}px"></span>`;
  (impl === "old" ? OLD : NEW).req();
};
