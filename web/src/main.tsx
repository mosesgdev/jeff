import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/tokens.css";
import App from "./ui/index.tsx";
import { JeffAvatar } from "./ui/ui.tsx";
import { Spotlight } from "./ui/views/Spotlight.tsx";

// In the Mac window the traffic lights sit over the rail: the rail makes room and is the drag area.
const shellKind = new URLSearchParams(location.search).get("shell");
if (shellKind === "mac") document.body.classList.add("shell-mac");
// The floating quick panel (⌥J, app/spotlight.cjs): its own slim page, not the app frame.
const spotlight = shellKind === "spotlight";
if (spotlight) document.body.classList.add("shell-spotlight");

// #icon-render: the Jeff figure alone, large and still, for the icons (scripts/app-icon.ts captures them headless).
const iconOnly = location.hash === "#icon-render";
if (iconOnly) {
  document.body.style.cssText = "margin:0;background:#ebe8e1";
  // A 1024px icon as a PNG data URL, Jeff's face (the 3D render) on the warm light ground:
  // "mac" Apple's grid (824px body, 185px corners, transparent margin), "ios" full bleed without alpha (the system
  // rounds it), "fav" the face alone on transparent (favicon, brand mark).
  (window as unknown as { __icon: (kind?: "mac" | "ios" | "fav") => string }).__icon = (kind = "mac") => {
    const jeff = document.querySelector<HTMLCanvasElement>(".rd-jav canvas");
    const c = document.createElement("canvas");
    c.width = c.height = 1024;
    const g = c.getContext("2d")!;
    const ground = (y0: number, y1: number) => {
      const bg = g.createLinearGradient(0, y0, 0, y1);
      bg.addColorStop(0, "#f4f1ea");
      bg.addColorStop(1, "#e3dfd5");
      return bg;
    };
    if (kind === "mac") {
      g.beginPath();
      g.roundRect(100, 100, 824, 824, 185);
      g.fillStyle = ground(100, 924);
      g.fill();
    } else if (kind === "ios") {
      g.fillStyle = ground(0, 1024);
      g.fillRect(0, 0, 1024, 1024);
    }
    // The figure's box: the face fills 82% of it (jeffAvatar.ts FILL).
    const box = kind === "mac" ? 680 : kind === "ios" ? 840 : 1120;
    if (jeff) g.drawImage(jeff, 512 - box / 2, 512 - box / 2, box, box);
    return c.toDataURL("image/png");
  };
}

// The bundle runs: the watchdog in index.html stands down.
(window as unknown as { __jeffUp: boolean }).__jeffUp = true;

// Stylesheet guard: a page that got its script but not its CSS (caught mid-deploy) would show raw HTML.
// When the design tokens are missing, load again; at most three times in a row, then leave it.
setTimeout(() => {
  const root = document.querySelector(".rd");
  if (!root) return; // nothing drawn yet (connecting): the next start checks again
  const ok = getComputedStyle(root).getPropertyValue("--h").trim() !== "";
  const n = Number(sessionStorage.getItem("jeff.cssRetry") ?? 0);
  if (ok) sessionStorage.removeItem("jeff.cssRetry");
  else if (n < 3) (sessionStorage.setItem("jeff.cssRetry", String(n + 1)), setTimeout(() => location.reload(), 800 * (n + 1)));
}, 1500);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {iconOnly ? (
      <div className="rd" style={{ width: 512, height: 512, display: "grid", placeItems: "center", background: "#ebe8e1", color: "#111", ["--jbg" as string]: "#fff" }}>
        <JeffAvatar k="icon" size={330} frozen />
      </div>
    ) : spotlight ? (
      <Spotlight />
    ) : (
      <App />
    )}
  </StrictMode>,
);
