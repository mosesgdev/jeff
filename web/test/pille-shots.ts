// Pictures of the strip above the composer (DESIGN.md "Status-Pille"), made-up data, headless, the navbar on top:
// at the end, a little scrolled up and far up, light and dark.   node web/test/pille-shots.ts <directory>
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright-core";
import { endBrowser } from "./end.ts";

const out = process.argv[2];
if (!out) throw new Error("directory missing");
const vite = await createServer({ configFile: false, root: import.meta.dirname + "/pille", cacheDir: import.meta.dirname + "/../../node_modules/.vite-pille-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
await vite.listen();
const url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
for (const dark of [0, 1]) {
  const p = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 2 });
  await p.goto(`${url}?s=alles&long=1&file=1&dark=${dark}`);
  await p.waitForSelector(".rd-chat p");
  await p.waitForTimeout(800);
  if (!(await p.evaluate(() => !!document.querySelector("header.tb") && !document.querySelector(".rd-rail")))) throw new Error("navbar missing");
  for (const up of [0, 20, 44, 400]) {
    await p.locator(".rd-scr").hover();
    if (up) await p.mouse.wheel(0, -2);
    await p.evaluate((up) => { const s = document.querySelector(".rd-scr")!; s.scrollTop = s.scrollHeight - s.clientHeight - up; }, up);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${dark ? "dunkel" : "hell"}-${up}.png` });
  }
}
await endBrowser(browser);
await vite.close();
