// Jeff's Buzz messages beside Buzz Desktop's, headless: the three reference messages (invented copies in
// web/test/buzz/main.tsx, channel "termine") cropped from Jeff's view and placed next to a screenshot of the
// original, light and dark, plus the measured values of the message parts as JSON.
// Run: BUZZ_SHOTS=<dir outside the repo> BUZZ_ORIGINAL=<png of Buzz Desktop> node web/test/buzz-compare.ts
// The original screenshot holds real messages: it stays outside the repo, like the output.
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Page } from "playwright-core";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.BUZZ_SHOTS;
const ORIGINAL = process.env.BUZZ_ORIGINAL;
if (!OUT) throw new Error("BUZZ_SHOTS=<dir> (outside the repo)");
mkdirSync(OUT, { recursive: true });

const vite = await createServer({ configFile: false, root: import.meta.dirname + "/buzz", cacheDir: import.meta.dirname + "/../../node_modules/.vite-buzz-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
await vite.listen();
const url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });

/** Box and style numbers of the first message's parts (px, rounded). */
const measure = (p: Page) =>
  p.evaluate(() => {
    const q = (s: string, root: ParentNode = document) => root.querySelector(s) as HTMLElement | null;
    const r = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
    const cs = (el: Element | null) => (el ? getComputedStyle(el) : null);
    const msgs = [...document.querySelectorAll<HTMLElement>(".bz-msg")];
    const m = msgs[0];
    const bub = q(".bz-bubble", m)!;
    const b = cs(bub)!;
    const rxEl = q(".bz-rx", bub);
    const chip = q(".bz-rc", bub);
    const add = q(".bz-rc.add", bub);
    const thr = q(".bz-thr", m);
    const face = q(".bz-thr .mo-av", m);
    const at = q(".bz-at", bub);
    const atFace = q(".bz-at .mo-av", bub);
    const link = q(".bz-a", bub);
    const avatar = q(".bz-face .mo-av", m);
    const name = q(".bz-name", m);
    const time = q(".bz-time", m);
    const nb = (x: string | undefined) => Math.round(parseFloat(x ?? "0") * 10) / 10;
    return {
      "1 reactions": {
        inBubble: !!rxEl && bub.contains(rxEl),
        marginTop: nb(cs(rxEl)?.marginTop),
        marginLeft: nb(cs(rxEl)?.marginLeft),
        chipHeight: Math.round(r(chip)?.height ?? 0),
        chipBorder: cs(chip)?.borderTopWidth,
        chipText: chip?.innerText,
        addButton: !!add,
        bubbleBottomRadius: b.borderBottomLeftRadius,
      },
      "2 replies": {
        text: thr?.innerText,
        fontSize: cs(thr)?.fontSize,
        fontWeight: cs(thr)?.fontWeight,
        border: cs(thr)?.borderTopWidth,
        background: cs(thr)?.backgroundColor,
        faceSize: Math.round(r(face)?.width ?? 0),
        faces: m.querySelectorAll(".bz-thr .mo-av").length,
        connector: cs(thr ? thr : null) && getComputedStyle(thr!, "::before").borderLeftWidth,
        connectorRadius: thr && getComputedStyle(thr, "::before").borderBottomLeftRadius,
        unreadDot: !!q(".bz-dot", msgs[2]),
      },
      "3 mention": { text: at?.innerText, at: at?.innerText.includes("@"), faceSize: Math.round(r(atFace)?.width ?? 0), radius: cs(at)?.borderTopLeftRadius, weight: cs(at)?.fontWeight },
      "4 link": { shown: link?.innerText, tooltip: link?.title, icon: !!q(".bz-lico", link ?? document), card: !!document.querySelector(".bz-card-l"), cardFor: document.querySelector<HTMLAnchorElement>(".bz-card-l")?.title },
      "6 bubble": {
        padding: b.padding,
        radius: b.borderTopLeftRadius,
        fontSize: b.fontSize,
        lineHeight: b.lineHeight,
        width: Math.round(r(bub)!.width),
        maxWidth: cs(bub.parentElement)!.maxWidth,
        bg: b.backgroundColor,
      },
      "7 avatar": { size: Math.round(r(avatar)?.width ?? 0), topVsBubbleTop: Math.round((r(avatar)?.top ?? 0) - r(bub)!.top), followUpsWithAvatar: msgs.filter((x) => !x.classList.contains("first") && x.querySelector(".bz-face .mo-av")).length },
      "9 byline": { name: `${cs(name)?.fontSize}/${cs(name)?.lineHeight} ${cs(name)?.fontWeight}`, time: `${cs(time)?.fontSize}/${cs(time)?.lineHeight}`, status: (q(".bz-status", msgs[1]) as HTMLElement | null)?.innerText },
    };
  });

for (const dark of [false, true]) {
  const t = dark ? "dunkel" : "hell";
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await page.goto(url + "?" + new URLSearchParams({ ch: "termine", ...(dark ? { dark: "1" } : {}) }));
  await page.waitForSelector(".bz-card-l");
  await page.waitForTimeout(400);
  const col = (await page.locator(".bz-col").boundingBox())!;
  const last = (await page.locator(".bz-msg").last().boundingBox())!;
  const jeff = join(OUT, `vergleich-jeff-${t}.png`);
  await page.screenshot({ path: jeff, clip: { x: col.x - 8, y: col.y + 40, width: 760, height: last.y + last.height - col.y - 30 } });
  // The hover bar on the second message, for point 5.
  const bub = page.locator(".bz-msg").nth(1).locator(".bz-bubble");
  await bub.hover();
  const bar = (await page.locator(".bz-msg").nth(1).locator(".bz-acts").boundingBox())!;
  const bb = (await bub.boundingBox())!;
  const m = { ...(await measure(page)), "5 hover bar": { rightGapToBubbleEdge: Math.round(bb.x + bb.width - (bar.x + bar.width)), bottomOverBubbleTop: Math.round(bar.y + bar.height - bb.y), height: Math.round(bar.height), buttons: await page.locator(".bz-msg").nth(1).locator(".bz-acts > button").count() } };
  console.log(t, JSON.stringify(m, null, 1));
  writeFileSync(join(OUT, `vergleich-masse-${t}.json`), JSON.stringify(m, null, 1));
  await page.close();
  if (ORIGINAL) {
    const sheet = await browser.newPage({ viewport: { width: 1520, height: 700 }, deviceScaleFactor: 2 });
    const img = (f: string) => `data:image/png;base64,${readFileSync(f).toString("base64")}`;
    await sheet.setContent(`<body style="margin:0;padding:24px;display:flex;gap:24px;align-items:flex-start;background:${dark ? "#161616" : "#fafafa"};font:13px -apple-system,sans-serif;color:${dark ? "#ddd" : "#333"}">
      <figure style="margin:0"><figcaption style="margin-bottom:8px">Buzz Desktop (Original)</figcaption><img src="${img(ORIGINAL)}" style="width:718px;display:block;border-radius:8px"></figure>
      <figure style="margin:0"><figcaption style="margin-bottom:8px">Jeff (${t}, erfundene Daten)</figcaption><img src="${img(jeff)}" style="width:718px;display:block;border-radius:8px"></figure></body>`);
    await sheet.screenshot({ path: join(OUT, `vergleich-${t}.png`), fullPage: true });
    await sheet.close();
  }
}
await browser.close();
await vite.close();
