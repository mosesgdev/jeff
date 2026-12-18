// Dumps the real app's layout (boxes, fonts, colours per element) from the replayed snapshot, as the measure
// for the hand-written Elyx components. Headless. Run: node scripts/elyx/measure.ts <snapshot.json> <out dir>
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = process.argv[3];
const WEB = process.env.JEFF_WEB ?? "http://127.0.0.1:4410/";
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, reducedMotion: "reduce" });
await ctx.clock.setFixedTime(snap.time);
await ctx.route("**/*", async (route) => {
  const req = route.request();
  const u = new URL(req.url());
  if (u.pathname.startsWith("/api/") && req.method() !== "GET") return route.fulfill({ json: {} });
  if (req.resourceType() === "image" && !u.pathname.startsWith("/assets/") && u.pathname !== "/brand/jeff.png") return route.fulfill({ status: 404, body: "" });
  if (!u.pathname.startsWith("/api/") || req.resourceType() === "eventsource") return route.continue();
  const k = u.pathname + u.search;
  return k in snap.api ? route.fulfill({ json: snap.api[k] }) : route.fulfill({ status: 404, json: {} });
});
await ctx.routeWebSocket(/\/api\/gw/, (ws) => ws.onMessage((m) => {
  const f = JSON.parse(String(m));
  if (f.id == null) return;
  const r = snap.rpc[`${f.method}|${f.params?.session_id ?? f.params?.id ?? ""}`];
  ws.send(JSON.stringify(r ? { jsonrpc: "2.0", id: f.id, result: r } : { jsonrpc: "2.0", id: f.id, error: { code: -1, message: "x" } }));
}));
await ctx.addInitScript(() => {
  const Real = window.EventSource;
  window.EventSource = function (url: string, init?: EventSourceInit) {
    if (!String(url).includes("/api/live")) return new Real(url, init);
    const t = new EventTarget() as any;
    setTimeout(() => t.onopen?.(new Event("open")), 0);
    t.close = () => {};
    return t;
  } as unknown as typeof EventSource;
});
const page = await ctx.newPage();
const screens: [string, string][] = [
  ["home", "jeff"],
  ["bereich", "bereich:immo"],
  ["session", `bereich:immo|${snap.session}`],
  ["meeting", `bereich:immo|meeting:${snap.meeting}`],
];
for (const [name, hash] of screens) {
  await page.goto(WEB + "#" + hash);
  await page.reload();
  await page.waitForTimeout(2500);
  const lines = await page.evaluate(() => {
    const res: string[] = [];
    const walk = (el: Element, d: number) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (s.display === "none" || s.opacity === "0" || r.bottom < 0 || r.top > 900) return;
      if (s.display === "contents" || r.width === 0 || r.height === 0) {
        for (const c of el.children) walk(c, d);
        return;
      }
      if (s.visibility === "hidden") return;
      let own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim()).map((n) => n.textContent!.trim()).join(" ");
      // what the eye sees: a text cut by CSS ellipsis, as the longest start that fits plus "…"
      if (own && s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) {
        const c = document.createElement("canvas").getContext("2d")!;
        c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        c.letterSpacing = s.letterSpacing === "normal" ? "0px" : s.letterSpacing;
        const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        let n = own.length;
        while (n > 0 && c.measureText(own.slice(0, n).trimEnd() + "…").width > room) n--;
        own = own.slice(0, n).trimEnd() + "…";
      }
      const bits = [`${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""}`, `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}]`];
      if (s.backgroundColor !== "rgba(0, 0, 0, 0)") bits.push(`bg=${s.backgroundColor}`);
      if (s.backgroundImage !== "none") bits.push(`bgi=${s.backgroundImage.slice(0, 60)}`);
      if (s.boxShadow !== "none") bits.push(`sh=${s.boxShadow.slice(0, 40)}`);
      if (s.textAlign !== "start" && s.textAlign !== "left" && own) bits.push(`ta=${s.textAlign}`);
      if (s.borderRadius !== "0px") bits.push(`r=${s.borderRadius}`);
      for (const side of ["Top", "Bottom", "Left", "Right"] as const) if (s[`border${side}Width`] !== "0px") bits.push(`b${side[0]}=${s[`border${side}Width`]} ${s[`border${side}Color`]}`);
      if (s.padding !== "0px") bits.push(`p=${s.padding}`);
      if (s.display.includes("flex")) bits.push(`flex=${s.flexDirection} gap=${s.gap} ai=${s.alignItems} jc=${s.justifyContent}`);
      if (s.display === "grid") bits.push(`grid=${s.gridTemplateColumns} gap=${s.gap}`);
      if (own) bits.push(`font=${s.fontFamily.split(",")[0]} ${s.fontSize}/${s.lineHeight} w${s.fontWeight} ls=${s.letterSpacing} c=${s.color} "${own}"`);
      if (el.tagName === "svg" || el.tagName === "IMG" || el.tagName === "CANVAS") bits.push(`c=${s.color}`);
      res.push("  ".repeat(d) + bits.join(" "));
      if (el.tagName !== "svg") for (const c of el.children) walk(c, d + 1);
    };
    walk(document.body, 0);
    return res;
  });
  writeFileSync(`${out}/dom-${name}.txt`, lines.join("\n"));
  console.log(name, lines.length);
}
await browser.close();
