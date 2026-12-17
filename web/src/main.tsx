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

// #icon-render: the Jeff figure alone, large and still, for the app icon (scripts/app-icon.sh captures it).
const iconOnly = location.hash === "#icon-render";
if (iconOnly) {
  document.body.style.cssText = "margin:0;background:#ebe8e1";
  // The 1024px icon as a PNG data URL: Apple's grid (824px body, 185px corners), Jeff's 3D render inside.
  (window as unknown as { __icon: () => string }).__icon = () => {
    const jeff = document.querySelector<HTMLCanvasElement>(".rd-jav canvas");
    const c = document.createElement("canvas");
    c.width = c.height = 1024;
    const g = c.getContext("2d")!;
    g.beginPath();
    g.roundRect(100, 100, 824, 824, 185);
    const bg = g.createLinearGradient(0, 100, 0, 924);
    bg.addColorStop(0, "#f4f1ea");
    bg.addColorStop(1, "#e3dfd5");
    g.fillStyle = bg;
    g.fill();
    if (jeff) g.drawImage(jeff, 512 - 330, 512 - 330 + 10, 660, 660);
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
