// Session header, narrow (a pane beside the session) and wide, with a running server worker and a long title:
// headless Chrome (never a window on screen), light and dark, navbar on top. Read-only: non-GET requests answer
// locally, the live stream stays quiet, the Electron shell is a stub so the browser pane opens without a real tab.
// Checks: nothing in the header runs past its row, the header never scrolls sideways, the title shows >= 12 chars.
// Run: JEFF_URL=http://127.0.0.1:5173 OUT=dir node web/test/session-head-narrow-shots.ts
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "session-head-narrow-shots";
mkdirSync(OUT, { recursive: true });
type S = { id: string; area: string | null; archived?: boolean; side?: boolean; state: string; harness: string; title: string; workers?: unknown[] };
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: S[] };
const s = sessions.find((x) => !x.archived && !x.side && x.area && x.harness === "hermes" && x.state === "replied") ?? sessions.find((x) => !x.archived && !x.side && x.area && x.state === "replied")!;
const TITLE = "Start build server und Vorschau für die neue Objektseite prüfen";
const WORKERS = [{ id: "proc-shot", label: "pnpm dev --port 4480", startedAt: Date.now() - 600_000, server: true, port: 4480 }];
const patch = (j: unknown): unknown => {
  if (Array.isArray(j)) return j.map(patch);
  if (j && typeof j === "object") {
    const o = j as Record<string, unknown>;
    if (o.id === s.id && "state" in o) return { ...o, title: TITLE, workers: WORKERS };
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, patch(v)]));
  }
  return j;
};

const cases = [
  { name: "1600-ohne-pane", w: 1600, pane: null },
  { name: "1600-browser", w: 1600, pane: "browser" },
  { name: "1600-terminal", w: 1600, pane: "terminal" },
  { name: "1100-ohne-pane", w: 1100, pane: null },
  { name: "1100-browser", w: 1100, pane: "browser" },
  { name: "1100-terminal", w: 1100, pane: "terminal" },
  // the narrowest the grip allows: the session column at 300px
  { name: "1600-browser-300", w: 1600, pane: "browser", chat: 300 },
  { name: "1100-terminal-300", w: 1100, pane: "terminal", chat: 300 },
  // the list beside the session pulled open again (the collapsed rail's sidebar button, "Liste zeigen"; the one run with the rail)
  { name: "1600-browser-liste", w: 1600, pane: "browser", unfold: true, nav: "left" },
  { name: "1100-terminal-liste", w: 1100, pane: "terminal", unfold: true, nav: "left" },
  // navbar on top (the default; explicit here): the head's own "Liste zeigen"
  { name: "1600-browser-navbar", w: 1600, pane: "browser", nav: "top" },
  // navbar at 1100 without a pane: the column is ~440px, the head is narrow by its width (UX-Rundgang 531>440)
  { name: "1100-navbar", w: 1100, pane: null, nav: "top" },
] as { name: string; w: number; pane: string | null; chat?: number; unfold?: boolean; nav?: string }[];
const only = process.env.CASES?.split(",");
const themes = (process.env.THEMES ?? "light,dark").split(",") as ("light" | "dark")[];
const fails: string[] = [];
const out: Record<string, unknown> = {};
const browser = await chromium.launch({ headless: true, channel: "chrome" });
for (const theme of themes) {
  for (const c of cases.filter((x) => !only || only.includes(x.name))) {
    const ctx = await browser.newContext({ viewport: { width: c.w, height: 820 }, colorScheme: theme, deviceScaleFactor: 2 });
    await ctx.addInitScript(([pane, id, chat, nav]) => {
      try {
        localStorage.setItem("jeff.rail", "c");
        localStorage.setItem("jeff.nav", (nav as string) || "top");
        Object.keys(localStorage).filter((k) => /pane/i.test(k)).forEach((k) => localStorage.removeItem(k));
        if (chat) localStorage.setItem("jeff-pane-chat", String(chat));
        if (pane) localStorage.setItem(`jeff-pane:${id}`, JSON.stringify({ show: pane, url: "about:blank", term: pane === "terminal", n: 1, btw: null }));
      } catch {}
      const off = () => () => {};
      const never = () => new Promise(() => {});
      (window as unknown as { jeffShell: unknown }).jeffShell = {
        kind: "electron", notify: async () => {}, onNotifyOpen: off, setBadge: async () => {}, setTheme: async () => {}, onKey: off, onOpen: off,
        browser: { list: async () => ({ active: null, tabs: [] }), open: async () => 1, activate: async () => {}, close: async () => {}, navigate: async () => {}, back: async () => {}, forward: async () => {}, reload: async () => {}, setBounds: async () => {}, agent: never, onState: off, onNotice: off },
      };
      const Real = window.EventSource;
      class Quiet extends EventTarget {
        onopen: ((e: Event) => void) | null = null; onmessage: ((e: MessageEvent) => void) | null = null; onerror: ((e: Event) => void) | null = null;
        readyState = 1; url: string;
        constructor(url: string) { super(); this.url = url; setTimeout(() => this.onopen?.(new Event("open")), 0); }
        close() {}
      }
      window.EventSource = function (url: string, init?: EventSourceInit) {
        return String(url).includes("/api/live") ? new Quiet(String(url)) : new Real(url, init);
      } as unknown as typeof EventSource;
    }, [c.pane, s.id, c.chat ?? 0, c.nav ?? ""] as const);
    const page = await ctx.newPage();
    await page.route("**/api/**", async (r) => {
      if (r.request().method() !== "GET") {
        // a POST on a session ("gesehen" on opening it) answers with the session as it is; the page takes it over
        const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
        const x = m ? sessions.find((y) => y.id === decodeURIComponent(m[1])) : undefined;
        return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x ? patch(x) : {}) });
      }
      if (!/\/api\/sessions/.test(r.request().url())) return r.continue();
      const res = await r.fetch();
      if (!(res.headers()["content-type"] ?? "").includes("json")) return r.fulfill({ response: res });
      return r.fulfill({ response: res, json: patch(await res.json()) });
    });
    page.on("pageerror", (e) => fails.push(`${theme}-${c.name}: ${(e.stack ?? e.message).split("\n").slice(0, 3).join(" | ")}`));
    if (process.env.DEBUG) page.on("console", (m) => console.error("console", m.type(), m.text().slice(0, 300)));
    await page.goto(BASE + "#eingang");
    await page.evaluate(
      ([dark, keys]) => new Promise<void>((res) => {
        const r = indexedDB.open("jeff-app", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          const base = { dark, bg: "none", fit: "cover", fx: 0.5, fy: 0.5, dim: 0, blur: 0, ht: false, dot: 6, ang: 45, con: 120, shape: "dot", col: "paper", ink: "#1d1d1b", paper: "#f3efe6", surf: "solid", op: 75, gblur: 20, rail: false };
          const tx = r.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put(JSON.stringify(Object.fromEntries((keys as string[]).map((k) => [k, base]))), "settings");
          tx.oncomplete = () => res();
        };
      }),
      [theme === "dark", ["global", ...cfg.areas.map((a) => a.id)]] as [boolean, string[]],
    );
    await page.goto(BASE + `#session:${encodeURIComponent(s.id)}`);
    await page.reload();
    await page.waitForSelector(".rd-ses-hi .rd-srv", { state: "attached", timeout: 15000 }).catch(() => fails.push(`${theme}-${c.name}: no server badge`));
    await page.waitForTimeout(1800);
    if (c.unfold) {
      await page.locator('.rd-rail .rd-rtg button[aria-label="Liste zeigen"]').click().catch(() => fails.push(`${theme}-${c.name}: no "Liste zeigen" in the rail`));
      await page.waitForTimeout(600);
    }
    const m = await page.evaluate(() => {
      const hi = document.querySelector(".rd-ses-hi");
      if (!hi) return null;
      // below 760px the row shows the pane alone (views.css @container): nothing of the head to measure
      if (!hi.getClientRects().length) return { hidden: true, side: [...document.querySelectorAll<HTMLElement>(".rd-rail .rd-rtg button, .rd-ses-hi button[aria-label=\"Liste zeigen\"], .rd-list-btn, .rd-pane-back")].filter((e) => e.getClientRects().length).map((e) => e.getAttribute("aria-label")) };
      const row = hi.getBoundingClientRect();
      const kids = [...hi.querySelectorAll<HTMLElement>(":scope > *")].filter((k) => getComputedStyle(k).display !== "none" && k.getBoundingClientRect().width > 0);
      const t = document.querySelector<HTMLElement>(".rd-ses-t")!;
      const visibleChars = (() => {
        // characters that fit: measure the title's text in its own font against its box (minus the ellipsis)
        const cv = document.createElement("canvas").getContext("2d")!;
        const cs = getComputedStyle(t);
        cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const txt = t.textContent ?? "";
        const room = t.clientWidth - (t.scrollWidth > t.clientWidth ? cv.measureText("…").width : 0);
        let n = 0;
        while (n < txt.length && cv.measureText(txt.slice(0, n + 1)).width <= room) n++;
        return n;
      })();
      const pane = document.querySelector(".rd-pane-h");
      const pr = pane?.getBoundingClientRect();
      const paneOver = pane ? [...pane.querySelectorAll<HTMLElement>("button")].filter((b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().right > pr!.right + 0.5).map((b) => b.getAttribute("aria-label")) : [];
      // every sidebar-icon button the eye can find: the rail's, the heads' "Liste zeigen", the full pane's way back
      const side = [...document.querySelectorAll<HTMLElement>(".rd-rail .rd-rtg button, .rd-ses-hi button[aria-label=\"Liste zeigen\"], .rd-list-btn, .rd-pane-back")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden").map((e) => e.getAttribute("aria-label"));
      return {
        side,
        column: Math.round(document.querySelector(".rd-ses-col")!.getBoundingClientRect().width),
        row: Math.round(row.width),
        over: kids.filter((k) => k.getBoundingClientRect().right > row.right + 0.5 || k.getBoundingClientRect().left < row.left - 0.5).map((k) => k.className || k.tagName),
        // a scroll container (overflow other than visible) in the head that is wider than its box
        hscroll: [hi, hi.parentElement!].some((e) => getComputedStyle(e).overflowX !== "visible" && e.scrollWidth > e.clientWidth + 1),
        pastColumn: (() => { const col = document.querySelector(".rd-ses-c")!.getBoundingClientRect(); return kids.filter((k) => k.getBoundingClientRect().right > col.right + 0.5).length; })(),
        titleW: Math.round(t.getBoundingClientRect().width),
        visibleChars,
        tip: t.getAttribute("data-tip"),
        paneOver,
        heights: kids.map((k) => `${(k.className || k.tagName).split(" ")[0]}:${Math.round(k.getBoundingClientRect().height)}`),
      };
    });
    out[`${theme}-${c.name}`] = m;
    if (!m) fails.push(`${theme}-${c.name}: no header`);
    else if ("hidden" in m) {
      if (m.side.length !== 1) fails.push(`${theme}-${c.name}: ${m.side.length} sidebar buttons (${m.side.join(", ")})`);
    } else {
      if (m.over.length) fails.push(`${theme}-${c.name}: runs past the row: ${m.over.join(", ")}`);
      if (m.paneOver.length) fails.push(`${theme}-${c.name}: pane head cut: ${m.paneOver.join(", ")}`);
      if (m.pastColumn) fails.push(`${theme}-${c.name}: ${m.pastColumn} controls past the session column`);
      if (m.hscroll) fails.push(`${theme}-${c.name}: header scrolls sideways`);
      // never two; none only with the navbar and nothing folded (its own side switch sits in the navbar)
      if (m.side.length !== (c.nav === "top" && !c.pane ? 0 : 1)) fails.push(`${theme}-${c.name}: ${m.side.length} sidebar buttons (${m.side.join(", ")})`);
      if (m.visibleChars < 12) fails.push(`${theme}-${c.name}: title shows ${m.visibleChars} chars`);
    }
    await page.screenshot({ path: join(OUT, `${theme}-${c.name}.png`) });
    await page.screenshot({ path: join(OUT, `${theme}-${c.name}-kopf.png`), clip: { x: 0, y: 0, width: c.w, height: 60 } });
    // narrow: the server pill is one button; its menu holds the stop
    // (or the overflow menu holds it, when the head had no room for the pill)
    const pill = page.locator(":is(.rd-ses-hi .rd-srv.short, .rd-ses-hi .rd-more):visible").first();
    if (m && "hidden" in m) {
      /* the session gave way to the pane */
    } else if (c.pane && (await pill.count())) {
      await pill.click();
      await page.waitForTimeout(300);
      const item = await page.evaluate(() => [...document.querySelectorAll(".rd-menu .rd-mi")].map((e) => e.textContent?.trim()));
      if (!item.some((t) => /Server .* stoppen/.test(t ?? ""))) fails.push(`${theme}-${c.name}: no stop in the server menu (${item.join(" | ")})`);
      if (c.name === "1600-browser") await page.screenshot({ path: join(OUT, `${theme}-${c.name}-menu.png`), clip: { x: 0, y: 0, width: 700, height: 200 } });
    } else if (c.pane) fails.push(`${theme}-${c.name}: no short server pill`);
    await ctx.close();
  }
}
await browser.close();
console.log(JSON.stringify({ session: s.id, out, fails }, null, 1));
process.exit(fails.length ? 1 : 0);
