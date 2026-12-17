// Renders Jeff's icons from the live figure (web/src/main.tsx #icon-render, jeffAvatar.ts), headless: no window
// on screen. Writes app/icon.png + app/icon.icns (Mac), the iOS AppIcon (1024, no alpha) and the favicon / brand
// mark web/public/brand/jeff.png (160px). Then: scripts/make-app.sh for the Mac bundle, an iOS build for the phone.
// Run: node scripts/app-icon.ts (needs Google Chrome; set CHROME_PATH otherwise).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright-core";

const root = join(import.meta.dirname, "..");
const vite = await createServer({ configFile: false, root: join(root, "web"), plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
await vite.listen();
const port = (vite.httpServer!.address() as { port: number }).port;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${port}/#icon-render`);
  await page.waitForFunction(() => !!document.querySelector(".rd-jav canvas") && typeof (window as any).__icon === "function");
  await page.waitForTimeout(500);
  const png = async (kind: string) => Buffer.from((await page.evaluate((k) => (window as any).__icon(k), kind)).split(",")[1], "base64");
  const tmp = mkdtempSync(join(tmpdir(), "jeff-icon-"));
  const mac = join(root, "app/icon.png");
  writeFileSync(mac, await png("mac"));
  const ios = join(root, "ios/Jeff/Resources/Assets.xcassets/AppIcon.appiconset/icon.png");
  writeFileSync(join(tmp, "ios.png"), await png("ios"));
  // iOS wants no alpha channel: through a best-quality JPEG (drops the channel) and back to PNG.
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "100", join(tmp, "ios.png"), "--out", join(tmp, "ios.jpg")], { stdio: "ignore" });
  execFileSync("sips", ["-s", "format", "png", join(tmp, "ios.jpg"), "--out", ios], { stdio: "ignore" });
  writeFileSync(join(tmp, "fav.png"), await png("fav"));
  execFileSync("sips", ["-z", "160", "160", join(tmp, "fav.png"), "--out", join(root, "web/public/brand/jeff.png")], { stdio: "ignore" });
  // The .icns from the Mac PNG, every size Apple asks for.
  const set = join(tmp, "icon.iconset");
  execFileSync("mkdir", [set]);
  for (const s of [16, 32, 128, 256, 512]) {
    execFileSync("sips", ["-z", String(s), String(s), mac, "--out", join(set, `icon_${s}x${s}.png`)], { stdio: "ignore" });
    execFileSync("sips", ["-z", String(s * 2), String(s * 2), mac, "--out", join(set, `icon_${s}x${s}@2x.png`)], { stdio: "ignore" });
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", join(root, "app/icon.icns")]);
  rmSync(tmp, { recursive: true, force: true });
  console.log("icons: app/icon.png, app/icon.icns, iOS AppIcon, web/public/brand/jeff.png");
} finally {
  await browser.close();
  await vite.close();
}
