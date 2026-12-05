// The layer behind the window when a place has a background: picture, built-in wallpaper or short video,
// optionally as halftone, with dim and blur. After each render it measures the brightness behind the stage
// and runs the readability guard: raise the surface opacity, or (inside an area) switch light/dark, until
// text keeps a 4.5:1 contrast. Ported from jeff-app-mockup.html v16 (bgRender, halftone, measure, guardCalc).
import { useEffect, useRef } from "react";
import { bgSource, dims, drawFit, guardOf, lookOf, setGuard, SOLID_VEIL, type Look } from "./look.ts";

const mk = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const RM = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function halftone(x: CanvasRenderingContext2D, el: CanvasImageSource, ap: Look, W: number, H: number, dpr: number, ink: string, paper: string) {
  // At most ~420 cells across the diagonal: small dots on a big window otherwise mean several hundred
  // thousand paths per redraw, which blocked the app for seconds on every slider step.
  const cell = Math.max(Math.max(2, ap.dot) * dpr, Math.hypot(W, H) / 420);
  const a = (ap.ang * Math.PI) / 180;
  const con = ap.con / 100;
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
  x.fillStyle = paper;
  x.fillRect(0, 0, W, H);
  const Ls: number[] = [];
  for (let i = 0; i < d.length; i += 16) Ls.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
  Ls.sort((m, n) => m - n);
  const lo = Ls[(Ls.length * 0.03) | 0];
  const hi = Ls[(Ls.length * 0.97) | 0];
  const rg = Math.max(40, hi - lo);
  const mid = (lo + hi) / 2;
  const P = new Path2D();
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const R = Math.hypot(W, H) / 2 + cell;
  const cx = W / 2;
  const cy = H / 2;
  const T = Math.PI * 2;
  for (let v = -R; v < R; v += cell)
    for (let u = -R; u < R; u += cell) {
      const X = cx + u * c - v * sn;
      const Y = cy + u * sn + v * c;
      if (X < -cell || Y < -cell || X > W + cell || Y > H + cell) continue;
      const xi = Math.min(lw - 1, Math.max(0, ((X / W) * lw) | 0));
      const yi = Math.min(lh - 1, Math.max(0, ((Y / H) * lh) | 0));
      const o = (yi * lw + xi) * 4;
      const k = Math.min(1, Math.max(0, ((mid - (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2])) / rg) * con + 0.5));
      if (k < 0.03) continue;
      if (ap.shape === "dot") {
        const r = Math.sqrt(k) * cell * 0.62;
        P.moveTo(X + r, Y);
        P.arc(X, Y, r, 0, T);
      } else {
        const hw = ap.shape === "line" ? cell / 2 + 0.5 : Math.sqrt(k) * cell * 0.5;
        const hh = ap.shape === "line" ? k * cell * 0.48 : hw;
        const q = [
          [-hw, -hh],
          [hw, -hh],
          [hw, hh],
          [-hw, hh],
        ].map(([m, n]) => [X + m * c - n * sn, Y + m * sn + n * c]);
        P.moveTo(q[0][0], q[0][1]);
        P.lineTo(q[1][0], q[1][1]);
        P.lineTo(q[2][0], q[2][1]);
        P.lineTo(q[3][0], q[3][1]);
        P.closePath();
      }
    }
  x.fillStyle = ink;
  x.fill(P);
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
  const op0 = ap.surf === "glass" ? ap.op / 100 : ap.surf === "clear" ? 0 : SOLID_VEIL;
  const ok = (dk: boolean, o: number) => crt(dk ? 0.659 : 0.4, o * (dk ? 0.098 : 0.99) + (1 - o) * (dk ? hi : lo)) >= 4.5;
  let r: { flip: boolean; op: number } | null = null;
  for (let o = op0; o <= 1.0001 && !r; o += 0.01) {
    if (ok(baseDark, o)) r = { flip: false, op: o };
    else if (flipOk && ok(!baseDark, o)) r = { flip: true, op: o };
  }
  if (!r) r = { flip: false, op: 1 };
  r.op = Math.min(1, r.op);
  setGuard(k, { ...r, adj: r.flip || r.op > op0 + 0.005 });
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
