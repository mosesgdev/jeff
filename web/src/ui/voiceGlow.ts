// GPT Live's voice glow on the web, the same look and driver as the iPhone (ios/Jeff/Design/VoiceGlow.swift): a
// soft, coloured glow rising from the bottom edge that grows with the voice, gathered into a beam that travels
// side to side while Jeff thinks. Look after libraries.dev "Voice Glow" (MIT), built fresh on a 2D canvas, no
// dependency. It only reads a level (0..1) the call's analysers already measure; it never touches the call.

export type GlowMode = "live" | "thinking" | "muted" | "error" | "off";

type RGB = [number, number, number];
const rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
/** Jeff's project hues, lifted for black and deepened for white; centre lobe outwards (as on iOS). */
const LOBES = {
  dark: ["#3f7dff", "#8d5bff", "#12c9a8", "#ff4d8d", "#22b2ff", "#ffa333", "#5d6bff"].map(rgb),
  light: ["#3d6ff2", "#8a5ef0", "#14b09c", "#ee4f8e", "#25a7e6", "#f5a13a", "#5662f2"].map(rgb),
};
const CORE = { dark: rgb("#ffffff"), light: rgb("#b9a4ff") };
const ERR = { dark: ["#f28482", "#e0605e", "#f5a09e"].map(rgb), light: ["#d93f3f", "#e86060", "#c93434"].map(rgb) };
/** Offset (lobe spacings), width, height (px on a 393 px phone), band. */
const SHAPE: [number, number, number, number][] = [
  [0, 100, 62, 0],
  [-1, 78, 54, 1],
  [1, 78, 54, 1],
  [-2, 68, 44, 2],
  [2, 68, 44, 2],
  [-3, 58, 36, 1],
  [3, 58, 36, 1],
];
/** exp(-1.9 d²) as gradient stops out to d = 1.5 (the shader's falloff on iOS). */
const FALL = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5].map((d) => [d / 1.5, Math.exp(-1.9 * d * d)] as const);

const follow = (prev: number, target: number, dt: number, attack: number, release: number) =>
  prev + (target - prev) * (1 - Math.exp(-dt / Math.max(0.001, target > prev ? attack : release)));
const shape = (raw: number, gate: number) => (raw <= gate ? 0 : Math.min(1, (1 - Math.exp((-3 * (raw - gate)) / (1 - gate))) / (1 - Math.exp(-3))));
const wrap = (x: number, span: number) => {
  const m = (x + span / 2) % span;
  return (m < 0 ? m + span : m) - span / 2;
};
const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/**
 * Runs the glow on `canvas` until the returned stop is called. `read` is sampled every frame: the mode and the
 * level. The canvas draws at half resolution (the glow is soft) and stays empty once faded out.
 */
export function runGlow(canvas: HTMLCanvasElement, read: () => { mode: GlowMode; level: number }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let level = 0;
  const bands = [0, 0, 0];
  let flow = 0,
    t = 0,
    last = 0,
    presence = 0,
    gather = 0,
    held = 0,
    red = 0,
    calm = 0,
    sweepT = 0,
    raf = 0,
    dark = false,
    frame = 0;
  const isDark = () => {
    const m = /#?([0-9a-f]{6})/i.exec(getComputedStyle(canvas).getPropertyValue("--stage"));
    if (!m) return window.matchMedia("(prefers-color-scheme: dark)").matches;
    const [r, g, b] = rgb(`#${m[1]}`);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 1 / 60;
    last = now;
    t += dt;
    if (frame++ % 30 === 0) dark = isDark();
    const { mode, level: raw } = read();
    const still = reduce.matches;

    presence = follow(presence, mode === "off" ? 0 : 1, dt, 0.35, 0.45);
    const thinking = mode === "thinking";
    gather = follow(gather, thinking && !still ? 1 : 0, dt, 0.45, 0.5);
    held = follow(held, thinking ? 1 : 0, dt, 0.4, 0.5);
    red = follow(red, mode === "error" ? 1 : 0, dt, 0.25, 0.4);
    calm = follow(calm, mode === "muted" || mode === "error" ? 1 : 0, dt, 0.3, 0.3);

    const target = mode === "live" ? shape(Math.min(1, Math.max(0, raw)), 0.04) : 0;
    level = follow(level, target, dt, 0.07, 0.32);
    const wob = still ? [1, 1, 1] : [1, 0.72 + 0.28 * Math.sin(t * 9.1), 0.6 + 0.4 * Math.sin(t * 13.7 + 2)];
    for (let b = 0; b < 3; b++) bands[b] = follow(bands[b], target * wob[b], dt, 0.06, 0.37);

    const breathe = still ? 0.5 : 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / (3.2 + 1.8 * calm));
    const idle = 0.2 * (1 - calm) + 0.1 * calm * (1 - red);
    let eff = level + (1 - level) * idle * (red > 0.5 ? 0.6 : breathe);
    eff = Math.max(eff, 0.42 * held);

    // Size the canvas (half resolution) to its box.
    const W = canvas.clientWidth,
      H = canvas.clientHeight;
    const q = 0.5 * Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round(W * q)),
      ph = Math.max(1, Math.round(H * q));
    if (canvas.width !== pw || canvas.height !== ph) (canvas.width = pw), (canvas.height = ph);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    if (presence < 0.002) return;
    ctx.setTransform(q, 0, 0, q, 0, 0);

    const k = Math.min(W, 520) / 393;
    const hMul = 0.55 + 2.25 * eff;
    const wMul = 0.9 + 0.35 * eff;
    const s = 58 * k;
    const span = s * SHAPE.length;
    if (!still && mode === "live") flow = (flow + 46 * k * eff * dt) % span;
    sweepT = gather > 0.01 ? sweepT + dt : 0;
    const cx = W / 2 + Math.sin((2 * Math.PI * sweepT) / 2.6) * Math.min(W, 520) * 0.3 * gather;
    const squeeze = 1 - 0.85 * gather;
    const pal = dark ? LOBES.dark : LOBES.light;
    const reds = dark ? ERR.dark : ERR.light;
    const strength = dark ? 1 : 0.85;

    const lobe = (x: number, y: number, rx: number, ry: number, c: RGB, a: number) => {
      if (a < 0.002) return;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.5);
      const [r, gg, b] = c.map(Math.round);
      for (const [o, f] of FALL) g.addColorStop(o, `rgba(${r},${gg},${b},${(a * f).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    };
    ctx.globalCompositeOperation = "source-over";
    // Last lobe first: the centre ends on top, the core above all (as the shader composites on iOS).
    for (let i = SHAPE.length - 1; i >= 0; i--) {
      const [ox, w, h, band] = SHAPE[i];
      const x = wrap(ox * s + flow, span);
      const env = Math.max(0, 1 - (x / (span / 2 + 4 * k)) ** 2);
      const lift = 0.65 + 0.6 * bands[band];
      lobe(
        cx + x * squeeze * wMul,
        H + 6 * k,
        w * k * 0.95 * wMul * (1 - 0.45 * gather),
        h * k * 1.7 * hMul * (1 + 0.25 * gather) * (0.85 + 0.25 * lift),
        mix(pal[i], reds[i % reds.length], red),
        env * Math.min(1, 0.55 + 0.45 * lift) * strength,
      );
    }
    const coreA = (0.2 + 0.5 * eff) * (1 - 0.6 * calm) * (dark ? 0.7 : 0.55);
    lobe(cx, H + 2 * k, 150 * k * wMul * (1 - 0.45 * gather), 16 * k * (0.6 + hMul * 0.5), mix(dark ? CORE.dark : CORE.light, reds[0], red), coreA);

    // The ceiling the glow rises in, and the overall opacity, in one mask (destination-in clears the rest).
    const opacity = presence * presence * (3 - 2 * presence) * (0.55 + 0.45 * eff) * (1 - 0.3 * calm);
    const crx = Math.min(W, 520) * 0.62 * wMul * (1 - 0.48 * gather);
    const cry = Math.min(H, 150 * k * hMul);
    ctx.globalCompositeOperation = "destination-in";
    ctx.save();
    ctx.translate(cx, H);
    ctx.scale(crx, cry);
    const m = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const d of [0, 0.45, 0.6, 0.75, 0.9, 1]) {
      const u = Math.min(1, Math.max(0, (d - 0.45) / 0.55));
      m.addColorStop(d, `rgba(0,0,0,${(opacity * (1 - u * u * (3 - 2 * u))).toFixed(3)})`);
    }
    ctx.fillStyle = m;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
