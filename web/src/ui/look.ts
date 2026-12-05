// Appearance (Aussehen) per place: "global" (Eingang and modules) and one per area. Background (none, a
// built-in wallpaper or an uploaded picture/short video), halftone, surfaces (Solide / Glas / Klar), and
// whether the place is light or dark. Settings and uploaded files stay on this device (IndexedDB "jeff-app"),
// as in the mockup. Values and defaults from jeff-app-mockup.html v16 (APDEF).
import { useSyncExternalStore } from "react";

export type Bg = "none" | "grad" | "grain" | "night" | "custom";
export type Surf = "solid" | "glass" | "clear";
export interface Look {
  dark: boolean;
  /** Ground tint chosen for an area without a background (one of the light or dark tints). */
  ground?: string;
  bg: Bg;
  fit: "cover" | "contain" | "tile";
  fx: number;
  fy: number;
  dim: number;
  blur: number;
  ht: boolean;
  dot: number;
  ang: number;
  con: number;
  shape: "dot" | "line" | "grid";
  col: "paper" | "area" | "duo";
  ink: string;
  paper: string;
  surf: Surf;
  op: number;
  gblur: number;
  rail: boolean;
}
export const LOOK_DEFAULT = (): Look => ({ dark: false, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false });
/** Veil behind the content for "Solide": most of the background stays hidden, a little shows through. */
export const SOLID_VEIL = 0.72;
export const WALLPAPER_NAME: Record<string, string> = { grad: "Verlauf", grain: "Papier", night: "Nacht" };
export const HALFTONE_PRESETS: Record<string, Partial<Look>> = {
  Zeitung: { dot: 6, ang: 45, con: 130, shape: "dot", col: "paper" },
  Fein: { dot: 3, ang: 30, con: 100, shape: "dot", col: "area" },
  Poster: { dot: 12, ang: 15, con: 180, shape: "line", col: "duo", ink: "#1f2a44", paper: "#f2dcc0" },
};
export const MEDIA_TYPES = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm))$/;
export const MEDIA_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";

export interface Media {
  type: "image" | "video";
  url: string;
  name: string;
  el: HTMLImageElement | HTMLVideoElement;
  blob: Blob;
  thumb: string;
}
/** Readability guard result per place: flip light/dark, raise surface opacity. */
export interface Guard {
  flip: boolean;
  op: number;
  adj: boolean;
}

type State = { looks: Record<string, Look>; media: Record<string, Media>; guard: Record<string, Guard>; loaded: boolean };
let state: State = { looks: {}, media: {}, guard: {}, loaded: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const lookOf = (k: string): Look => state.looks[k] ?? LOOK_DEFAULT();
export const mediaOf = (k: string): Media | undefined => state.media[k];
export const guardOf = (k: string): Guard | undefined => state.guard[k];
export const useLookState = () => useSyncExternalStore(subscribe, () => state);

let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = window.setTimeout(() => idbPut("settings", JSON.stringify(state.looks)), 400);
}
export function setLook(k: string, patch: Partial<Look>) {
  state = { ...state, looks: { ...state.looks, [k]: { ...lookOf(k), ...patch } } };
  emit();
  save();
}
/** Copies one place's look (and its picture) to the other places. */
export function copyLook(from: string, to: string[]) {
  const l = lookOf(from);
  const m = state.media[from];
  const looks = { ...state.looks };
  const media = { ...state.media };
  const guard = { ...state.guard };
  for (const k of to) {
    if (k === from) continue;
    looks[k] = { ...l };
    delete guard[k];
    if (m) {
      media[k] = m;
      idbPut("media:" + k, { blob: m.blob, name: m.name });
    }
  }
  state = { ...state, looks, media, guard };
  emit();
  save();
}
export function resetLook(k: string) {
  const looks = { ...state.looks };
  delete looks[k];
  const media = { ...state.media };
  if (media[k] && !Object.entries(media).some(([o, x]) => o !== k && x === media[k])) URL.revokeObjectURL(media[k].url);
  delete media[k];
  const guard = { ...state.guard };
  delete guard[k];
  state = { ...state, looks, media, guard };
  idbDel("media:" + k);
  emit();
  save();
}
export function setGuard(k: string, g: Guard) {
  const p = state.guard[k];
  if (p && p.flip === g.flip && Math.abs(p.op - g.op) <= 0.004 && p.adj === g.adj) return;
  state = { ...state, guard: { ...state.guard, [k]: g } };
  emit();
}

/* ---------- media ---------- */
const mk = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: w, height: h });
export const dims = (el: any): [number, number] => [el.naturalWidth || el.videoWidth || el.width || 0, el.naturalHeight || el.videoHeight || el.height || 0];
export function drawFit(x: CanvasRenderingContext2D, el: CanvasImageSource, W: number, H: number, fit: Look["fit"], fx: number, fy: number, vs?: number) {
  const [w, h] = dims(el);
  if (!w || !h) return;
  if (fit === "tile") {
    const k = (vs || 1) * Math.min(1, 420 / w);
    const tw = Math.max(4, w * k);
    const th = Math.max(4, h * k);
    for (let yy = 0; yy < H; yy += th) for (let xx = 0; xx < W; xx += tw) x.drawImage(el, xx, yy, tw, th);
    return;
  }
  const k = fit === "contain" ? Math.min(W / w, H / h) : Math.max(W / w, H / h);
  const dw = w * k;
  const dh = h * k;
  x.drawImage(el, (W - dw) * fx, (H - dh) * fy, dw, dh);
}
export function thumbOf(el: CanvasImageSource) {
  const t = mk(100, 80);
  drawFit(t.getContext("2d")!, el, 100, 80, "cover", 0.5, 0.5);
  try {
    return t.toDataURL("image/jpeg", 0.8);
  } catch {
    return "";
  }
}

/** Built-in wallpapers, drawn once on a canvas (the mockup's wp()). */
const WP: Record<string, HTMLCanvasElement> = {};
const WPT: Record<string, string> = {};
export function wallpaper(n: string): HTMLCanvasElement {
  if (WP[n]) return WP[n];
  const c = mk(1600, 1000);
  const x = c.getContext("2d")!;
  const blob = (cx: number, cy: number, r: number, col: string, end: string) => {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, col);
    g.addColorStop(1, end);
    x.fillStyle = g;
    x.fillRect(0, 0, 1600, 1000);
  };
  if (n === "grad") {
    const g = x.createLinearGradient(0, 0, 1600, 1000);
    g.addColorStop(0, "#e7edf6");
    g.addColorStop(1, "#f7ece4");
    x.fillStyle = g;
    x.fillRect(0, 0, 1600, 1000);
    blob(320, 260, 640, "rgba(120,150,210,.85)", "rgba(255,255,255,0)");
    blob(1260, 760, 720, "rgba(226,140,110,.8)", "rgba(255,255,255,0)");
    blob(980, 180, 520, "rgba(160,196,150,.7)", "rgba(255,255,255,0)");
  }
  if (n === "grain") {
    x.fillStyle = "#efe9de";
    x.fillRect(0, 0, 1600, 1000);
    const t = mk(400, 250);
    const tx = t.getContext("2d")!;
    const d = tx.createImageData(400, 250);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.random() * 26 - 13;
      d.data[i] = 239 + v;
      d.data[i + 1] = 233 + v;
      d.data[i + 2] = 222 + v;
      d.data[i + 3] = 255;
    }
    tx.putImageData(d, 0, 0);
    x.drawImage(t, 0, 0, 1600, 1000);
    x.strokeStyle = "rgba(120,100,70,.06)";
    x.lineWidth = 1.5;
    for (let i = 0; i < 180; i++) {
      const a = Math.random() * 1600;
      const b2 = Math.random() * 1000;
      const l = 20 + Math.random() * 60;
      const r = Math.random() * Math.PI;
      x.beginPath();
      x.moveTo(a, b2);
      x.lineTo(a + Math.cos(r) * l, b2 + Math.sin(r) * l);
      x.stroke();
    }
    blob(800, 500, 1000, "rgba(0,0,0,0)", "rgba(90,70,40,.12)");
  }
  if (n === "night") {
    const g = x.createLinearGradient(0, 0, 0, 1000);
    g.addColorStop(0, "#141a26");
    g.addColorStop(1, "#07080b");
    x.fillStyle = g;
    x.fillRect(0, 0, 1600, 1000);
    blob(1150, 240, 620, "rgba(64,86,138,.5)", "rgba(0,0,0,0)");
    blob(300, 820, 560, "rgba(92,64,110,.32)", "rgba(0,0,0,0)");
  }
  return (WP[n] = c);
}
export const wallpaperThumb = (n: string) => WPT[n] || (WPT[n] = thumbOf(wallpaper(n)));

/** What to draw behind the window for this place, or null for the plain ground. */
export function bgSource(k: string): { type: "image" | "video"; el: CanvasImageSource & (HTMLCanvasElement | HTMLImageElement | HTMLVideoElement); url: string } | null {
  const l = lookOf(k);
  if (l.bg === "none") return null;
  if (l.bg === "custom") {
    const m = state.media[k];
    return m ? { type: m.type, el: m.el, url: m.url } : null;
  }
  return { type: "image", el: wallpaper(l.bg), url: "wp:" + l.bg };
}

/** A picture or short video for this place's background. Resolves with an error text, or null. */
export function setMedia(k: string, blob: Blob, name: string, persist: boolean): Promise<string | null> {
  return new Promise((res) => {
    const type = blob.type.startsWith("video") ? "video" : "image";
    const url = URL.createObjectURL(blob);
    const old = state.media[k];
    const done = (el: HTMLImageElement | HTMLVideoElement) => {
      if (old && old.url !== url) URL.revokeObjectURL(old.url);
      state = { ...state, media: { ...state.media, [k]: { type, url, name, el, blob, thumb: thumbOf(el) } } };
      if (persist) {
        state = { ...state, looks: { ...state.looks, [k]: { ...lookOf(k), bg: "custom" } } };
        idbPut("media:" + k, { blob, name });
        save();
      }
      emit();
      res(null);
    };
    const fail = () => {
      URL.revokeObjectURL(url);
      res("Die Datei ließ sich nicht lesen.");
    };
    if (type === "image") {
      const im = new Image();
      im.onload = () => done(im);
      im.onerror = fail;
      im.src = url;
    } else {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.onloadeddata = () => done(v);
      v.onerror = fail;
      v.src = url;
    }
  });
}
export function removeMedia(k: string) {
  const m = state.media[k];
  if (m && !Object.entries(state.media).some(([o, x]) => o !== k && x === m)) URL.revokeObjectURL(m.url);
  const media = { ...state.media };
  delete media[k];
  state = { ...state, media, looks: { ...state.looks, [k]: { ...lookOf(k), bg: "none" } } };
  idbDel("media:" + k);
  emit();
  save();
}

/* ---------- IndexedDB (this device only) ---------- */
let dbp: Promise<IDBDatabase | null> | null = null;
function db() {
  return (dbp ??= new Promise((res) => {
    try {
      const r = indexedDB.open("jeff-app", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch {
      res(null);
    }
  }));
}
function idbPut(key: string, val: unknown) {
  void db().then((d) => {
    try {
      d?.transaction("kv", "readwrite").objectStore("kv").put(val, key);
    } catch {
      /* storage full or blocked: the look just is not remembered */
    }
  });
}
function idbDel(key: string) {
  void db().then((d) => {
    try {
      d?.transaction("kv", "readwrite").objectStore("kv").delete(key);
    } catch {
      /* nothing to delete */
    }
  });
}
function idbGet(d: IDBDatabase, key: string): Promise<any> {
  return new Promise((res) => {
    try {
      const q = d.transaction("kv").objectStore("kv").get(key);
      q.onsuccess = () => res(q.result);
      q.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
}
let loading = false;
export async function loadLooks() {
  if (loading) return;
  loading = true;
  try {
    const d = await db();
    if (!d) return;
    const st = await idbGet(d, "settings");
    if (st) {
      const o = JSON.parse(st) as Record<string, Partial<Look>>;
      const looks: Record<string, Look> = {};
      for (const k of Object.keys(o)) looks[k] = { ...LOOK_DEFAULT(), ...o[k] };
      state = { ...state, looks };
    }
    for (const k of Object.keys(state.looks)) {
      const m = await idbGet(d, "media:" + k);
      if (m?.blob) await setMedia(k, m.blob, m.name, false);
      else if (state.looks[k].bg === "custom") state = { ...state, looks: { ...state.looks, [k]: { ...state.looks[k], bg: "none" } } };
    }
  } catch {
    /* a broken store means defaults */
  } finally {
    state = { ...state, loaded: true };
    emit();
  }
}
