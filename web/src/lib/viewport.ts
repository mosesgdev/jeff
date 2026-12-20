// Device sizes in the browser pane beside a session (idea from Gui, https://github.com/brijr/gui, "Viewports"):
// Desktop fills the pane; Laptop, Tablet and Mobil render the page at exactly that CSS size (the shell emulates the
// device, app/browser.cjs) and, when the pane is smaller, show it scaled down, centred under a small label. The
// page's layout stays at device size; only the picture is smaller. No DOM, no React: tested in viewport.test.ts.
//
// The sizes must match DEVICES in app/browser.cjs (the shell checks the name, never trusts a size from here).

export type DeviceId = "desktop" | "laptop" | "tablet" | "mobile";
export type Device = { id: DeviceId; label: string; width: number; height: number; mobile: boolean };
export const DEVICES: Record<Exclude<DeviceId, "desktop">, Device> = {
  laptop: { id: "laptop", label: "Laptop", width: 1440, height: 900, mobile: false },
  tablet: { id: "tablet", label: "Tablet", width: 820, height: 1180, mobile: true },
  mobile: { id: "mobile", label: "Mobil", width: 390, height: 844, mobile: true },
};
/** In menu order; ⌃1–⌃4. */
export const DEVICE_ORDER: DeviceId[] = ["desktop", "laptop", "tablet", "mobile"];
export const deviceName = (id: DeviceId) => (id === "desktop" ? "Desktop" : DEVICES[id].label);
export const isDevice = (v: unknown): v is DeviceId => typeof v === "string" && (DEVICE_ORDER as string[]).includes(v);

export type Box = { x: number; y: number; width: number; height: number };
/** Where the page sits in the pane's stage (stage-relative CSS px) and how much it is scaled down. */
export type Fit = { device: DeviceId; view: Box; scale: number; label: string | null };

/** Room around a device frame: the label line above, a margin on the other sides. */
export const LABEL_H = 26;
export const PAD = 10;

/** "Mobil 390×844 · 62 %" */
export function deviceLabel(id: DeviceId, scale: number) {
  if (id === "desktop") return null;
  const d = DEVICES[id];
  return `${d.label} ${d.width}×${d.height} · ${Math.round(scale * 100)} %`;
}

/** The device's view in a stage of that size: Desktop fills it; a device sits centred under its label, at most
 *  1:1, scaled down to fit. null when the stage is too small to show anything. */
export function fitDevice(stage: { width: number; height: number }, id: DeviceId): Fit | null {
  const w = Math.floor(stage.width);
  const h = Math.floor(stage.height);
  if (id === "desktop") return w > 20 && h > 20 ? { device: id, view: { x: 0, y: 0, width: w, height: h }, scale: 1, label: null } : null;
  const d = DEVICES[id];
  const availW = w - 2 * PAD;
  const availH = h - LABEL_H - PAD;
  if (availW < 40 || availH < 40) return null;
  // Cut to three decimals (the shell gets exactly this number); the view's size is whole pixels.
  const scale = Math.floor(Math.min(1, availW / d.width, availH / d.height) * 1000) / 1000;
  const vw = Math.round(d.width * scale);
  const vh = Math.round(d.height * scale);
  return { device: id, view: { x: Math.round((w - vw) / 2), y: LABEL_H, width: vw, height: vh }, scale, label: deviceLabel(id, scale) };
}

/** A rect in the page (CSS px of the emulated viewport, as the picker reports it) in stage coordinates, cut to the
 *  view. */
export function toStage(fit: Fit, r: Box): Box {
  const x0 = Math.max(0, Math.min(fit.view.width, r.x * fit.scale));
  const y0 = Math.max(0, Math.min(fit.view.height, r.y * fit.scale));
  const x1 = Math.max(0, Math.min(fit.view.width, (r.x + r.width) * fit.scale));
  const y1 = Math.max(0, Math.min(fit.view.height, (r.y + r.height) * fit.scale));
  return { x: fit.view.x + x0, y: fit.view.y + y0, width: x1 - x0, height: y1 - y0 };
}

/** A point in the stage as a point in the page (the inverse of toStage), or null outside the view. */
export function toPage(fit: Fit, p: { x: number; y: number }): { x: number; y: number } | null {
  const x = (p.x - fit.view.x) / fit.scale;
  const y = (p.y - fit.view.y) / fit.scale;
  const d = fit.device === "desktop" ? { width: fit.view.width, height: fit.view.height } : DEVICES[fit.device];
  return x < 0 || y < 0 || x > d.width || y > d.height ? null : { x, y };
}

/** ⌃1–⌃4 → that device. */
export function deviceKey(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): DeviceId | null {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  const m = (e.code ?? "").match(/^Digit([1-4])$/) ?? e.key.match(/^([1-4])$/);
  return m ? DEVICE_ORDER[Number(m[1]) - 1] : null;
}
