// Polish pass (make-interfaces-feel-better): screenshots of every view of the RUNNING app, light and dark, 1440x860,
// navbar on top, plus measurements: hit areas under 40px, places where one control's hit area steals clicks from
// its neighbour (elementFromPoint on the neighbour's visible edge), and the right edge of counts and chevrons in
// the side column. Read-only: every non-GET request is answered locally.
// Run: JEFF_URL=http://127.0.0.1:4410 OUT=dir node web/test/polish-shots.ts
import { chromium, type Page } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "") + "/";
const OUT = process.env.OUT ?? "polish-shots";
const THEMES = (process.env.THEMES ?? "light,dark").split(",") as ("light" | "dark")[];
mkdirSync(OUT, { recursive: true });
type S = { id: string; area: string | null; archived?: boolean; side?: boolean; state: string; harness: string; project?: string | null; parent?: string | null; activeAt?: number; updatedAt: number };
const cfg = (await (await fetch(BASE + "api/config")).json()) as { areas: { id: string }[] };
const { sessions } = (await (await fetch(BASE + "api/sessions")).json()) as { sessions: S[] };
const live = sessions.filter((s) => !s.archived && !s.side && s.area);
const act = (s: S) => s.activeAt ?? s.updatedAt;
const newest = (xs: S[]) => [...xs].sort((a, b) => act(b) - act(a))[0];
const t3 = newest(live.filter((s) => s.harness.startsWith("t3") && s.state !== "done")) ?? newest(live);
const areaCount = cfg.areas.map((a) => ({ id: a.id, n: live.filter((s) => s.area === a.id).length })).sort((a, b) => b.n - a.n);
const withProject = newest(live.filter((s) => s.project));
const A1 = areaCount[0].id;
const A2 = areaCount.find((a) => a.id !== A1 && live.some((s) => s.area === a.id && s.project))?.id ?? areaCount[1]?.id ?? A1;

const SHELL_STUB = () => {
  const off = () => () => {};
  const never = () => new Promise(() => {});
  (window as unknown as { jeffShell: unknown }).jeffShell = {
    kind: "electron",
    notify: async () => {},
    onNotifyOpen: off,
    setBadge: async () => {},
    setTheme: async () => {},
    onKey: off,
    onOpen: off,
    browser: { list: async () => ({ active: null, tabs: [] }), open: async () => 1, activate: async () => {}, close: async () => {}, navigate: async () => {}, back: async () => {}, forward: async () => {}, reload: async () => {}, setBounds: async () => {}, agent: never, onState: off, onNotice: off },
  };
};

/** Hit areas: every visible control, its box with ::before, and whether a neighbour steals its visible edge. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const name = (el: Element) => {
      const c = [...el.classList].filter((x) => x.startsWith("rd-") || /^(st|nl|tb|bd|mo|jh|rd)-/.test(x)).slice(0, 2).join(".");
      return `${el.tagName.toLowerCase()}${c ? "." + c : ""}[${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 24)}]`;
    };
    const els = [...document.querySelectorAll<HTMLElement>("button, a[href], [role=button], [role=menuitem], input[type=checkbox], [role=switch]")].filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.pointerEvents !== "none" && +cs.opacity > 0.05 && !el.closest("[aria-hidden=true], .xterm");
    });
    const small: string[] = [];
    const steal: string[] = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const b = getComputedStyle(el, "::before");
      let w = r.width;
      let h = r.height;
      if (b.content !== "none" && b.position === "absolute") {
        const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);
        w = r.width - px(b.left) - px(b.right);
        h = r.height - px(b.top) - px(b.bottom);
      }
      // controls (not text rows in a list, which are full width)
      if ((w < 39.5 || h < 39.5) && r.width < 200) small.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)} hit ${Math.round(w)}x${Math.round(h)}`);
      // sample the visible element 1px inside each edge: the element there must be this control (or inside it)
      const pts = [
        [r.left + 1, r.top + r.height / 2],
        [r.right - 1, r.top + r.height / 2],
        [r.left + r.width / 2, r.top + 1],
        [r.left + r.width / 2, r.bottom - 1],
      ];
      for (const [x, y] of pts) {
        const hit = document.elementFromPoint(x, y);
        if (!hit) continue;
        const ctl = hit.closest("button, a[href], [role=button], [role=menuitem]");
        if (ctl && ctl !== el && !el.contains(ctl) && !ctl.contains(el)) {
          steal.push(`${name(ctl)} steals ${name(el)} at ${Math.round(x - r.left)},${Math.round(y - r.top)}`);
          break;
        }
      }
    }
    // side column: right edges of head counts, chevron glyphs (drawn path, not the slot) and row values (times, +/-)
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const edges = [...document.querySelectorAll<HTMLElement>(".rd-side")].flatMap((side) => {
      const out: Record<string, number[]> = { count: [], chev: [], rowval: [] };
      for (const h of side.querySelectorAll<HTMLElement>(".rd-sc-h")) {
        const n = h.querySelector(".rd-mono");
        if (n) out.count.push(r1(n.getBoundingClientRect().right));
        const p = h.querySelector(".rd-sc-chev svg path, .rd-sc-chev svg");
        if (p) out.chev.push(r1(p.getBoundingClientRect().right));
      }
      for (const r of side.querySelectorAll<HTMLElement>(".rd-sc-row")) {
        const last = [...r.children].filter((c) => !c.classList.contains("rd-sc-ico")).pop();
        if (last && last !== r.firstElementChild && /\d|jetzt|gestern/.test(last.textContent ?? "")) out.rowval.push(r1(last.getBoundingClientRect().right));
      }
      return [{ side: side.className, count: [...new Set(out.count)], chev: [...new Set(out.chev)], rowval: [...new Set(out.rowval)] }];
    });
    return { controls: els.length, small: [...new Set(small)], steal: [...new Set(steal)], edges };
  });

const result: Record<string, unknown> = { sessions: { t3: t3?.id, A1, A2 } };
const errs: string[] = [];
const browser = await chromium.launch({ headless: true, channel: "chrome" });
for (const theme of THEMES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: theme, deviceScaleFactor: 2 });
  await ctx.addInitScript(SHELL_STUB);
  await ctx.addInitScript(() => { try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", "top"); } catch {} });
  const page = await ctx.newPage();
  await page.route("**/api/**", (r) => {
    if (r.request().method() === "GET") return r.continue();
    const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
    const x = m ? sessions.find((y) => y.id === decodeURIComponent(m[1])) : undefined;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x ?? {}) });
  });
  page.on("pageerror", (e) => errs.push(`${theme}: ${(e.stack ?? e.message).split("\n").slice(0, 2).join(" | ")}`));
  await page.goto(BASE + "#eingang");
  await page.evaluate(
    ([dark, keys]) =>
      new Promise<void>((res) => {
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
  const shot = async (step: string, opts: { full?: boolean; measure?: boolean } = {}) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${theme}-${step}.png`), fullPage: !!opts.full });
    if (opts.measure !== false) result[`${theme}-${step}`] = await measure(page);
  };
  const go = async (view: string, wait = 2200) => {
    await page.goto(BASE + "#" + encodeURIComponent(view));
    await page.evaluate(() => Object.keys(localStorage).filter((k) => /pane/i.test(k)).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
    await page.waitForSelector(".rd-rail, .tb", { timeout: 30_000 });
    await page.waitForTimeout(wait);
  };
  const tryStep = async (step: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      errs.push(`${theme} ${step}: ${(e as Error).message.split("\n")[0]}`);
    }
  };

  await tryStep("jeff", async () => (await go("jeff"), await shot("01-jeff")));
  await tryStep("eingang", async () => (await go("eingang"), await shot("02-eingang")));
  await tryStep("bereich", async () => (await go(`bereich:${A1}`), await shot("03-bereich")));
  await tryStep("bereich2", async () => (await go(`bereich:${A2}`), await shot("04-bereich-projekte")));
  await tryStep("hover", async () => {
    await go(`bereich:${A1}`);
    const row = page.locator(".rd-run:visible, .jh-row:visible").first();
    await row.hover({ force: true });
    await shot("05-bereich-hover", { measure: false });
  });
  await tryStep("ctx", async () => {
    await page.locator(".rd-run:visible, .jh-row:visible").first().click({ button: "right", force: true });
    await shot("06-kontextmenue");
    result[`${theme}-ctxmenu-width`] = await page.evaluate(() => { const m = document.querySelector<HTMLElement>("[role=menu]"); return m ? { w: Math.round(m.getBoundingClientRect().width), items: m.querySelectorAll("[role=menuitem], .rd-mi").length } : null; });
    await page.keyboard.press("Escape");
  });
  if (t3) {
    await tryStep("session", async () => (await go(`session:${t3.id}`, 3000), await shot("07-session")));
    await tryStep("session-scroll", async () => {
      await page.evaluate(() => {
        const sc = [...document.querySelectorAll<HTMLElement>(".rd-stage *")].find((e) => e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY));
        if (sc) sc.scrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight - 600);
      });
      await shot("08-session-gescrollt", { measure: false });
    });
    await tryStep("focus-ring", async () => {
      await page.locator(".rd-stage textarea:visible").last().focus();
      await page.keyboard.press("Shift+Tab");
      await shot("09-session-fokusring", { measure: false });
    });
    await tryStep("tooltip", async () => {
      const b = page.locator(".rd-stage [data-tip]:visible").first();
      await b.hover();
      await page.waitForTimeout(900);
      await shot("10-tooltip", { measure: false });
    });
    await tryStep("split", async () => (await go(`bereich:${t3.area}|${t3.id}`, 3000), await shot("11-bereich-mit-session")));
    await tryStep("terminal", async () => {
      await go(`session:${t3.id}`, 2500);
      await page.locator('button[aria-label="Terminal neben der Session"]').click();
      await page.waitForTimeout(1800);
      await shot("12-terminal-pane");
    });
    await tryStep("menu", async () => {
      await go(`session:${t3.id}`, 2500);
      await page.locator('.rd-ses-hi .rd-ses-tools > .rd-ib[aria-haspopup="menu"]:not(.rd-more)').click({ timeout: 5000 });
      await shot("13-session-menue");
      await page.keyboard.press("Escape");
    });
  }
  for (const [i, m] of (["buzz", "mail", "whatsapp", "kalender", "browser"] as const).entries())
    await tryStep(m, async () => (await go(m, 3000), await shot(`${20 + i}-${m}`)));
  await tryStep("mail-scroll", async () => {
    await go("mail", 3000);
    await page.evaluate(() => { const sc = document.querySelector<HTMLElement>(".mo-scroll"); if (sc) sc.scrollTop = 160; });
    await shot("25-mail-gescrollt", { measure: false });
  });
  await tryStep("user-menu", async () => {
    await go("jeff");
    await page.locator(".rd-me").first().click();
    await shot("30-nutzermenue");
    await page.keyboard.press("Escape");
  });
  await tryStep("fokus", async () => {
    await go("eingang");
    await page.keyboard.press("Meta+Shift+F");
    await page.waitForTimeout(800);
    await shot("31-fokusmodus");
    await page.keyboard.press("Meta+Shift+F");
  });
  await tryStep("bauteile", async () => (await go("bauteile", 2500), await shot("40-bauteile", { full: true })));
  await ctx.close();
}
writeFileSync(join(OUT, "measure.json"), JSON.stringify({ ...result, errs }, null, 1));
console.log(JSON.stringify({ out: OUT, errs, sessions: result.sessions }, null, 1));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit(0);
