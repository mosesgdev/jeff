// The layer behind the window when a place has a background: picture, built-in wallpaper or short video,
// optionally as halftone, with dim and blur. After each render it measures the brightness behind the stage
// and runs the readability guard: raise the surface opacity, or (inside an area) switch light/dark, until
// text keeps a 4.5:1 contrast. Ported from jeff-app-mockup.html v16 (bgRender, halftone, measure, guardCalc).
import { useEffect, useRef } from "react";
import { bgSource, dims, drawFit, guardOf, lookOf, setGuard, SOLID_VEIL, type Look } from "./look.ts";

const mk = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const RM = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** CSS colour → [r, g, b]. */
function rgbOf(col: string): [number, number, number] {
  const x = mk(1, 1).getContext("2d", { willReadFrequently: true })!;
  x.fillStyle = col;
  x.fillRect(0, 0, 1, 1);
  const d = x.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

// Halftone, drawn per pixel into an ImageData (dots, lines or a grid on a rotated cell lattice, 1px soft
// edge). It used to build one Path2D with a sub-path per cell: on a large window that is hundreds of
// thousands of path calls and blocked the app for about ten seconds on every change.
function halftone(x: CanvasRenderingContext2D, el: CanvasImageSource, ap: Look, W: number, H: number, dpr: number, ink: string, paper: string) {
  const cell = Math.max(2, ap.dot) * dpr;
  const a = (ap.ang * Math.PI) / 180;
  const con = ap.con / 100;
  // luminance grid: two samples per cell
  const lw = Math.max(16, Math.round((W / cell) * 2));
  const lh = Math.max(10, Math.round((H / cell) * 2));
  const l = mk(lw, lh);
  const lx = l.getContext("2d", { willReadFrequently: true })!;
  lx.fillStyle = "#fff";
  lx.fillRect(0, 0, lw, lh);
  if (ap.blur) lx.filter = `blur(${Math.max(0.5, (ap.blur * lw) / innerWidth)}px)`;
  drawFit(lx, el, lw, lh, ap.fit, ap.fx, ap.fy, lw / innerWidth);
  lx.filter = "none";
  const d = lx.getImageData(0, 0, lw, lh).data;
  const L = new Float32Array(lw * lh);
  for (let i = 0, o = 0; i < L.length; i++, o += 4) L[i] = 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
  const Ls = Array.from(L.filter((_, i) => i % 4 === 0)).sort((m, n) => m - n);
  const lo = Ls[(Ls.length * 0.03) | 0];
  const hi = Ls[(Ls.length * 0.97) | 0];
  const rg = Math.max(40, hi - lo);
  const mid = (lo + hi) / 2;
  const [ir, ig, ib] = rgbOf(ink);
  const [pr, pg, pb] = rgbOf(paper);
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const cx = W / 2;
  const cy = H / 2;
  const img = x.createImageData(W, H);
  const out = img.data;
  const shape = ap.shape;
  for (let Y = 0; Y < H; Y++) {
    const dy = Y + 0.5 - cy;
    for (let X = 0; X < W; X++) {
      const dx = X + 0.5 - cx;
      // into lattice space
      const u = (dx * c + dy * sn) / cell;
      const v = (-dx * sn + dy * c) / cell;
      const ui = Math.round(u);
      const vi = Math.round(v);
      const fu = (u - ui) * cell;
      const fv = (v - vi) * cell;
      // cell centre back in screen space, for its tone
      const CX = cx + ui * cell * c - vi * cell * sn;
      const CY = cy + ui * cell * sn + vi * cell * c;
      const xi = Math.min(lw - 1, Math.max(0, ((CX / W) * lw) | 0));
      const yi = Math.min(lh - 1, Math.max(0, ((CY / H) * lh) | 0));
      const k = Math.min(1, Math.max(0, ((mid - L[yi * lw + xi]) / rg) * con + 0.5));
      let cov = 0;
      if (k >= 0.03) {
        let dist: number;
        if (shape === "dot") dist = Math.hypot(fu, fv) - Math.sqrt(k) * cell * 0.62;
        else if (shape === "line") dist = Math.abs(fv) - k * cell * 0.48;
        else {
          const hw = Math.sqrt(k) * cell * 0.5;
          dist = Math.max(Math.abs(fu), Math.abs(fv)) - hw;
        }
        cov = dist <= -0.5 ? 1 : dist >= 0.5 ? 0 : 0.5 - dist;
      }
      const o = (Y * W + X) * 4;
      out[o] = pr + (ir - pr) * cov;
      out[o + 1] = pg + (ig - pg) * cov;
      out[o + 2] = pb + (ib - pb) * cov;
      out[o + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
}

const lin = (g: number) => (g <= 0.04045 ? g / 12.92 : Math.pow((g + 0.055) / 1.055, 2.4));
const crt = (a: number, b: number) => {
  const A = lin(a);
  const C = lin(b);
  return (Math.max(A, C) + 0.05) / (Math.min(A, C) + 0.05);
};
/** Lowest surface opacity (and light/dark) that keeps 4.5:1 for secondary text over what is behind the stage. */
function guardCalc(k: string, lum: [number, number], baseDark: boolean) {
  const ap = lookOf(k);
  const flipOk = k !== "global";
  const dm = 1 - ap.dim / 100;
  const lo = lum[0] * dm;
  const hi = lum[1] * dm;
  const base = ap.surf === "glass" ? ap.op / 100 : ap.surf === "clear" ? 0 : SOLID_VEIL;
  // A halftone is all edges: text over hard ink/paper stripes needs more cover than the ratio alone says.
  const op0 = ap.ht ? Math.max(base, 0.92) : base;
  const ok = (dk: boolean, o: number) => crt(dk ? 0.659 : 0.4, o * (dk ? 0.098 : 0.99) + (1 - o) * (dk ? hi : lo)) >= 4.5;
  let r: { flip: boolean; op: number } | null = null;
  for (let o = op0; o <= 1.0001 && !r; o += 0.01) {
    if (ok(baseDark, o)) r = { flip: false, op: o };
    else if (flipOk && ok(!baseDark, o)) r = { flip: true, op: o };
  }
  if (!r) r = { flip: false, op: 1 };
  r.op = Math.min(1, r.op);
  setGuard(k, { ...r, adj: r.flip || r.op > base + 0.005 });
}

export function htColors(ap: Look, areaColor: string | undefined, areaDark: boolean): [string, string] {
  if (ap.col === "duo") return [ap.ink, ap.paper];
  if (ap.col === "area") return [areaColor ?? "#7a7a7a", areaDark ? "#121212" : "#f4f2ee"];
  return ["#1d1d1b", "#f3efe6"];
}

/** `k` = the place ("global" or an area id). `sig` changes whenever anything that affects the picture changes. */
export function Background({ k, ground, areaColor, stage, sig }: { k: string; ground: string; areaColor?: string; stage: () => HTMLElement | null; sig: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const vd = useRef<HTMLVideoElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const last = useRef("");
  // Brightness behind the stage per place (10th and 90th percentile), kept so the guard can rerun when only
  // surfaces, dim or light/dark change and the picture itself is not redrawn.
  const lums = useRef<Record<string, [number, number]>>({});
  const src = bgSource(k);
  const ap = lookOf(k);

  useEffect(() => {
    let raf = 0;
    let vt = 0;
    const render = (force: boolean) => {
      const c = cv.current;
      const v = vd.current;
      if (!c || !v) return;
      clearTimeout(vt);
      const s = bgSource(k);
      const l = lookOf(k);
      if (!s) {
        if (v.dataset.u && !v.paused) v.pause();
        last.current = "";
        return;
      }
      const W = innerWidth;
      const H = innerHeight;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const bl = l.blur ? `blur(${l.blur}px)` : "none";
      const sc = l.blur ? "scale(1.06)" : "none";
      const isV = s.type === "video";
      if (isV) {
        if (v.dataset.u !== s.url) {
          v.dataset.u = s.url;
          v.src = s.url;
        }
        v.style.objectFit = l.fit === "contain" ? "contain" : "cover";
        v.style.objectPosition = `${l.fx * 100}% ${l.fy * 100}%`;
        if (RM() || document.hidden) v.pause();
        else if (v.paused) v.play().catch(() => {});
      } else if (v.dataset.u) {
        v.pause();
        v.removeAttribute("src");
        v.dataset.u = "";
        v.load();
      }
      if (isV && !l.ht) {
        v.style.opacity = "1";
        v.style.filter = bl;
        v.style.transform = sc;
        c.style.opacity = "0";
        last.current = "";
        measure(null, v, dpr);
        return;
      }
      v.style.opacity = "0";
      c.style.opacity = "1";
      const el = isV ? v : s.el;
      const { dim: _d, op: _o, gblur: _g, surf: _s, rail: _r, ...rest } = l;
      const sg = JSON.stringify([k, rest, s.url, W, H, dpr, ground]);
      if (isV && l.ht && !v.paused) vt = window.setTimeout(() => requestAnimationFrame(() => render(true)), 200);
      if (!force && sg === last.current) return;
      if (!dims(el)[0]) return;
      last.current = sg;
      const w = Math.round(W * dpr);
      const h = Math.round(H * dpr);
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const x = c.getContext("2d")!;
      if (l.ht) {
        const [i, p] = htColors(l, areaColor, l.dark);
        halftone(x, el, l, w, h, dpr, i, p);
        c.style.filter = "none";
        c.style.transform = "none";
        // The guard's 32x20 sample averages fine lines into a mid grey, but text sits on the pure ink and paper
        // pixels: measure against those two colours instead.
        const yl = (q: [number, number, number]) => (0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]) / 255;
        const a2 = yl(rgbOf(i));
        const b2 = yl(rgbOf(p));
        lums.current[k] = [Math.min(a2, b2), Math.max(a2, b2)];
        guardCalc(k, lums.current[k], lookOf(k).dark);
        return;
      } else {
        x.fillStyle = ground || "#f3f3f3";
        x.fillRect(0, 0, w, h);
        drawFit(x, el, w, h, l.fit, l.fx, l.fy, dpr);
        c.style.filter = bl;
        c.style.transform = sc;
      }
      measure(c, null, dpr);
    };
    const measure = (c: HTMLCanvasElement | null, v: HTMLVideoElement | null, dpr: number) => {
      try {
        const st = stage()?.getBoundingClientRect();
        if (!st) return;
        const m = mk(32, 20);
        const x = m.getContext("2d", { willReadFrequently: true })!;
        if (c) x.drawImage(c, st.left * dpr, st.top * dpr, st.width * dpr, st.height * dpr, 0, 0, 32, 20);
        else if (v) {
          const s = 8;
          const f = mk(Math.ceil(innerWidth / s), Math.ceil(innerHeight / s));
          const fx = f.getContext("2d")!;
          const l = lookOf(k);
          fx.fillStyle = "#808080";
          fx.fillRect(0, 0, f.width, f.height);
          drawFit(fx, v, f.width, f.height, l.fit, l.fx, l.fy, 1 / s);
          x.drawImage(f, st.left / s, st.top / s, st.width / s, st.height / s, 0, 0, 32, 20);
        }
        const d = x.getImageData(0, 0, 32, 20).data;
        const g: number[] = [];
        for (let i = 0; i < d.length; i += 4) g.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
        g.sort((a, b) => a - b);
        lums.current[k] = [g[Math.floor(g.length * 0.1)], g[Math.floor(g.length * 0.9)]];
        guardCalc(k, lums.current[k], lookOf(k).dark);
      } catch {
        /* a tainted or empty canvas: no guard */
      }
    };
    // A halftone redraw is expensive: while a slider moves, draw once it rests for a moment.
    let dt = 0;
    const run = () =>
      (raf = requestAnimationFrame(() => {
        render(false);
        const lm = lums.current[k];
        if (lm && bgSource(k)) guardCalc(k, lm, lookOf(k).dark);
      }));
    if (lookOf(k).ht && last.current) dt = window.setTimeout(run, 140);
    else run();
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => render(false));
    };
    const onVis = () => {
      const v = vd.current;
      if (!v?.dataset.u) return;
      if (RM() || document.hidden) v.pause();
      else v.play().catch(() => {});
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(dt);
      clearTimeout(vt);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [k, sig, ground, areaColor]);

  useEffect(() => {
    if (dim.current) dim.current.style.opacity = String(ap.dim / 100);
  }, [ap.dim]);

  return (
    <div className="rd-bgl" hidden={!src} aria-hidden="true">
      <canvas ref={cv} />
      <video ref={vd} muted loop playsInline preload="auto" />
      <div ref={dim} className="rd-bgdim" />
    </div>
  );
}

export { guardOf };
