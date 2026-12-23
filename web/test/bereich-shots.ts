// Headless shots of the Bereich and project pages with made-up data (web/test/bereich/main.tsx), light and dark, at
// 1440 and 1100 px, navbar on top. Never a window on screen. Run: OUT=<dir> node web/test/bereich-shots.ts
// (needs Google Chrome; set CHROME_PATH otherwise). Prints what each page shows, for a quick check.
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "bereich-shots";
const ONLY = process.env.ONLY?.split(",");
mkdirSync(OUT, { recursive: true });
const vite = await createServer({ configFile: false, root: import.meta.dirname + "/bereich", cacheDir: import.meta.dirname + "/../../node_modules/.vite-bereich-shots", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
await vite.listen();
const port = (vite.httpServer!.address() as { port: number }).port;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
const variants = (ONLY ?? ["bereich", "bereich0", "projekt", "projekt-leer", "projekt-zu", "lang", "lang-projekt", "auto", "einstellungen", "koordinator-leer", "koordinator"]);
const errors: string[] = [];
for (const v of variants)
  for (const dark of [false, true])
    for (const width of [1440, 1100]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
      page.on("pageerror", (e) => errors.push(`${v}: ${e.message}`));
      await page.goto(`http://127.0.0.1:${port}/?v=${v}${dark ? "&dark=1" : ""}`);
      await page.waitForTimeout(900);
      const file = `${OUT}/${v}-${dark ? "dark" : "light"}-${width}.png`;
      await page.screenshot({ path: file });
      // Up to 1100px the column is closed; the navbar's switch opens it as a sheet from the right.
      if (width === 1100 && v !== "auto") {
        await page.click('button[aria-label="Seitenspalte"]');
        await page.waitForTimeout(400);
        await page.screenshot({ path: file.replace(".png", "-spalte.png") });
        await page.keyboard.press("Escape");
      }
      // The coordinator's column, tab "Kontext" (at 1100 in the sheet, opened above).
      if (v === "koordinator") {
        if (width === 1100) await page.click('button[aria-label="Seitenspalte"]'), await page.waitForTimeout(400);
        await page.getByRole("tab", { name: "Kontext" }).click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: file.replace(".png", "-kontext.png") });
        if (width === 1100) await page.keyboard.press("Escape");
      }
      // The start composer's project choice, opened: "Automatisch" on top (the Bereich's default).
      if (v === "bereich") {
        await page.locator(".rd-hpick").first().click();
        await page.waitForTimeout(250);
        await page.screenshot({ path: file.replace(".png", "-pick.png") });
        await page.keyboard.press("Escape");
      }
      if (!dark && width === 1440) console.log(v, "·", (await page.locator(".rd-phead-sub").first().textContent().catch(() => "")) ?? "");
      await page.close();
    }
await browser.close();
await vite.close();
if (errors.length) console.log("Fehler:\n" + errors.join("\n"));
console.log("ok", OUT);
