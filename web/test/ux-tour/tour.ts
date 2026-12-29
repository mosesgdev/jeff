// UX-Rundgang: walks fixed paths through the RUNNING Jeff app (headless Chrome, never a window on screen) and
// checks what Alex sees, in every width (955, 1100, 1440, 1926) and in light and dark, with the navbar on top (one extra
// run with the collapsed rail on the left, UX_TOUR_RAIL=0 skips it):
//   - the side list (the list beside an open session) has the same structure after every switch, also across
//     Bereiche (DOM snapshot compare; only the highlight and the status marks may change),
//   - nothing scrolls sideways (scrollWidth <= clientWidth on html, body and the main containers),
//   - a session's head stays in its column, no two parts on each other (kopf/geometry.ts, as in kopf.browser.test.ts),
//   - every Unter-Session renders under its parent session (side list, Bereich page, Jeff page),
//   - the Nebenbereich (SessionPane.tsx, Alex 21 Dec "wie T3"): nothing is open on entering a session (also when an
//     older stored state says the browser was open), beside every section and with none messages, status row and composer
//     stand centred in their column with the same edges, up to 560px (Alex, 28 Dec), the browser folds the list away and takes all but the chat's 360px, and every Unter-Session
//     shows exactly once on the session page (no cards in the chat).
// It writes a screenshot per step, report.json and report.md (with the checklist for the visual review:
// Wo bin ich? Was ist was? Welcher Status?). Exit code 1 when a hard check fails.
//
// Read-only: every non-GET request of the page is answered locally (no "gesehen", no presence, no browser
// results reach the server), the Electron shell is a stub so the browser pane opens without a real tab.
//
// Run:  pnpm ux-tour                      (against http://127.0.0.1:4410, the tunnel to mini1)
//       JEFF_URL=http://host:4410 UX_TOUR_OUT=dir UX_TOUR_WIDTHS=1440 UX_TOUR_THEMES=dark pnpm ux-tour
// Needs Google Chrome (or CHROME_PATH). Design rules it checks: DESIGN.md "Hierarchie".
import { chromium, type Browser, type Page } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { headGeometry, laneGeometry } from "../kopf/geometry.ts";

type S = { id: string; harness: string; area: string | null; title: string; state: string; parent: string | null; project: string | null; archived?: boolean; side?: boolean; branch?: boolean; activeAt?: number; updatedAt: number; createdAt: number };
type Area = { id: string; label: string };

const BASE = (process.env.JEFF_URL ?? "http://127.0.0.1:4410").replace(/\/$/, "") + "/";
const WIDTHS = (process.env.UX_TOUR_WIDTHS ?? "955,1100,1440,1926").split(",").map(Number);
const THEMES = (process.env.UX_TOUR_THEMES ?? "light,dark").split(",") as ("light" | "dark")[];
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const OUT = resolve(process.env.UX_TOUR_OUT ?? join(import.meta.dirname, "../../../.ux-tour", stamp));
mkdirSync(OUT, { recursive: true });

const fails: { combo: string; step: string; check: string; detail: string }[] = [];
const notes: { combo: string; step: string; detail: string }[] = [];
const shots: { combo: string; step: string; file: string; what: string }[] = [];
const metrics: Record<string, unknown>[] = [];

async function api<T>(path: string): Promise<T> {
  // The server restarts on a deploy: wait for it (up to 90 s).
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(BASE + path.replace(/^\//, ""));
      if (r.ok) return (await r.json()) as T;
      throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (i > 45) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

// ------------------------------------------------------------------ what to open (from the real data)
const cfg = await api<{ areas: Area[] }>("/api/config");
const { sessions: all } = await api<{ sessions: S[] }>("/api/sessions");
const byId = new Map(all.map((s) => [s.id, s]));
const act = (s: S) => s.activeAt ?? s.updatedAt;
const live = all.filter((s) => !s.archived);
const top = live.filter((s) => !s.side && (!s.parent || s.branch || !byId.get(s.parent) || byId.get(s.parent)!.archived));
const kidsOf = (id: string) => live.filter((k) => k.parent === id && !k.branch);
const areaIds = new Set(cfg.areas.map((a) => a.id));
const areasRanked = [...areaIds].map((id) => ({ id, n: top.filter((s) => s.area === id).length })).filter((a) => a.n > 0).sort((a, b) => b.n - a.n).map((a) => a.id);
if (areasRanked.length < 2) throw new Error("Zu wenig Sessions in Bereichen für den Rundgang.");
const newest = (xs: S[]) => [...xs].sort((a, b) => act(b) - act(a))[0];
const notDone = (s: S) => s.state !== "done";
const pick: { id: string; why: string }[] = [];
for (const a of areasRanked.slice(0, 3)) {
  const s = newest(top.filter((x) => x.area === a && notDone(x) && !kidsOf(x.id).length)) ?? newest(top.filter((x) => x.area === a));
  if (s) pick.push({ id: s.id, why: `Session in ${a}` });
}
const parent = newest(top.filter((s) => s.area && areaIds.has(s.area) && kidsOf(s.id).filter((k) => !k.side).length > 0));
if (parent) pick.splice(2, 0, { id: parent.id, why: `Session mit ${kidsOf(parent.id).length} Unter-Sessions` });
const doneOne = newest(top.filter((s) => s.area === areasRanked[0] && s.state === "done" && !pick.some((p) => p.id === s.id)));
if (doneOne) pick.push({ id: doneOne.id, why: "erledigte Session" });
pick.push({ id: pick[0].id, why: "zurück zur ersten" });
const withProject = newest(top.filter((s) => s.project && s.area));
const projectView = withProject ? `bereich:${withProject.area}/${encodeURIComponent(withProject.project!)}` : null;

// ------------------------------------------------------------------ in the page
const SHELL_STUB = () => {
  const off = () => () => {};
  // The terminal's socket never reaches the server (read-only: no shell on mini1 for the tour).
  const WS = window.WebSocket;
  (window as unknown as { WebSocket: unknown }).WebSocket = function (this: unknown, url: string | URL, p?: string | string[]) {
    if (String(url).includes("/api/term")) return { readyState: 0, send() {}, close() {}, binaryType: "arraybuffer" };
    return new WS(url, p);
  } as unknown as typeof WebSocket;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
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

/** The side list's structure: Bereich title, group heads and rows (R = session, K = Unter-Session), in order. */
const sideSnap = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector(".rd-split.open .rd-split-l");
    // Under 980px of window the session takes the whole stage, the list is not on screen (DESIGN.md "Thread pane").
    if (!root || root.closest(".folded") || !root.getClientRects().length) return null;
    const out: string[] = [];
    // The accordion (SessionTree): which Bereich is open is part of the snapshot, first.
    const card = root.querySelector<HTMLElement>("[data-active] > [data-side-head]");
    const proj = root.querySelector<HTMLElement>("[data-active] .st-p.open > [data-side-head]");
    const scoped = root.querySelector<HTMLElement>("[data-scope]");
    if (card) out.push(`ACTIVE:${card.dataset.sideHead}${proj ? "|" + proj.dataset.sideHead : ""}`);
    else if (scoped) out.push(`ACTIVE:a:${scoped.dataset.scope}`);
    for (const el of root.querySelectorAll<HTMLElement>("[data-side-head], .rd-h1, .nl-h, .nl-row, .nl-done, [data-side-row]")) {
      if (el.matches(".nl-row, [data-side-row]")) out.push(`${el.matches(".kid, [data-kid]") ? "K" : "R"}:${el.dataset.id}`);
      else out.push(`H:${el.dataset.sideHead ?? (el.textContent ?? "").replace(/\d+/g, "#").trim()}`);
    }
    return out;
  });

/** Elements that scroll sideways (scrollWidth > clientWidth), html and body included. */
const hscroll = (page: Page) =>
  page.evaluate(() => {
    const sel = ["html", "body", ".rd-root", ".rd-stage", ".rd-withside", ".rd-split", ".rd-split-l", ".rd-split-r", ".rd-ses-row", ".rd-ses-col", ".rd-ses-c", ".rd-pane", ".rd-side", ".rd-pad", ".rd-bscroll", ".nl-scroll"];
    const bad: string[] = [];
    for (const s of sel)
      for (const el of document.querySelectorAll<HTMLElement>(s)) {
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "clip") bad.push(`${s} ${el.scrollWidth}>${el.clientWidth} (overflow-x ${getComputedStyle(el).overflowX})`);
      }
    // Anything else the user can scroll sideways with the trackpad (code blocks and tables may: they scroll on purpose).
    for (const el of document.querySelectorAll<HTMLElement>(".rd-stage *")) {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1 && !el.closest("pre, code, table, textarea, input, .xterm, [data-hscroll]"))
        bad.push(`.${[...el.classList].join(".") || el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth} (overflow-x ${ox})`);
    }
    const d = document.documentElement;
    if (d.scrollWidth > window.innerWidth + 1) bad.push(`Seite ${d.scrollWidth}>${window.innerWidth}`);
    // Try it the way a trackpad does: nothing may move.
    window.scrollTo(400, window.scrollY);
    if (window.scrollX) bad.push(`window.scrollX=${window.scrollX}`);
    window.scrollTo(0, window.scrollY);
    return [...new Set(bad)];
  });

/** Every Unter-Session row sits right under its parent (side list, Bereich page, Jeff page). */
const kidCheck = (page: Page, parents: Record<string, string | null>) =>
  page.evaluate((parents) => {
    const bad: string[] = [];
    const isKid = (el: Element) => el.matches(".kid, .rd-kid, .jh-kid, [data-kid]");
    const rows = [...document.querySelectorAll<HTMLElement>(".nl-row, .rd-run, .jh-row, [data-side-row]")].filter((r) => !r.matches(".jh-more, .rd-pg-more"));
    let lastTop: HTMLElement | null = null;
    const shown = new Set(rows.map((r) => r.dataset.id).filter(Boolean));
    for (const r of rows) {
      if (!isKid(r)) {
        lastTop = r;
        const p = r.dataset.id ? parents[r.dataset.id] : null;
        if (p && shown.has(p)) bad.push(`${r.dataset.id} steht oben, obwohl die Eltern-Session ${p} in derselben Liste ist`);
        continue;
      }
      // A kid row: in the same list as a parent row before it, with nothing but kid rows between
      const list = r.closest(".nl, .rd-pg-b, .rd-need, .jh-card, .rd-col, [data-side]");
      if (!lastTop || !list?.contains(lastTop)) {
        bad.push(`Unter-Session ${r.dataset.id ?? r.textContent?.slice(0, 30)} ohne Eltern-Zeile davor`);
        continue;
      }
      const want = r.dataset.id ? parents[r.dataset.id] : undefined;
      if (want !== undefined && lastTop.dataset.id && want !== lastTop.dataset.id) bad.push(`Unter-Session ${r.dataset.id} steht unter ${lastTop.dataset.id}, gehört zu ${want}`);
    }
    return bad;
  }, parents);

const parentsMap = Object.fromEntries(all.map((s) => [s.id, s.parent && !s.branch ? s.parent : null]));

async function run() {
  const browser: Browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  try {
    // The navbar on top is the main case (Alex, 22 Dec: he only uses the navbar), in every width and theme; one run
    // with the collapsed rail on the left (⌘⇧S, still valid per device). Never the open rail (200px).
    const combos: { theme: "light" | "dark"; w: number; nav: "top" | "left" }[] = [
      ...THEMES.flatMap((theme) => WIDTHS.map((w) => ({ theme, w, nav: "top" as const }))),
      ...(process.env.UX_TOUR_RAIL === "0" ? [] : [{ theme: THEMES[0], w: WIDTHS.includes(1440) ? 1440 : WIDTHS[0], nav: "left" as const }]),
    ];
    const build = async () => (await api<{ build: string }>("/api/build").catch(() => ({ build: "?" }))).build;
    for (const { theme, w, nav } of combos) {
      // Another session may deploy while the tour runs; the page then reloads itself mid-check. A run whose build
      // changed under it says nothing about either build: its findings are noted and the run is repeated once.
      for (let attempt = 0; attempt < 2; attempt++) {
        const b0 = await build();
        const mark = fails.length;
        const combo = `${w}-${theme}${nav === "left" ? "-leiste" : ""}`;
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: theme, deviceScaleFactor: 1 });
        await ctx.addInitScript(SHELL_STUB);
        await ctx.addInitScript((n: string) => { try { localStorage.setItem("jeff.rail", "c"); localStorage.setItem("jeff.nav", n); } catch {} }, nav);
        // An older stored pane state ("browser was open") for every session the tour opens: it must not come back.
        await ctx.addInitScript((ids: string[]) => { try { for (const id of ids) if (!localStorage.getItem("jeff-pane:" + id)) localStorage.setItem("jeff-pane:" + id, JSON.stringify({ show: "browser", url: "https://example.com/", term: true, full: false })); } catch {} }, [...pick.map((p) => p.id), ...(parent ? [parent.id] : [])]);
        const page = await ctx.newPage();
        // Read-only: a POST on a session answers with the session as it is now, as the server would (the page takes that
        // answer over). Not as it was when the tour began: a session that answered meanwhile would get its old time back
        // and the list would sort by it (the red "von-jeff-2" of 29 Dec).
        await page.route("**/api/**", async (r) => {
          if (r.request().method() === "GET") return r.continue();
          const m = /\/api\/sessions\/([^/]+)\/[a-z]+$/.exec(new URL(r.request().url()).pathname);
          const id = m ? decodeURIComponent(m[1]) : null;
          const s = id ? ((await api<{ sessions: S[] }>("/api/sessions").catch(() => null))?.sessions.find((x) => x.id === id) ?? byId.get(id)) : undefined;
          return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(s ?? {}) });
        });
        page.on("pageerror", (e) => notes.push({ combo, step: "Seite", detail: `JS-Fehler: ${(e.stack ?? e.message).split("\n").slice(0, 4).join(" ")}` }));
        // light/dark for every place (Aussehen lives in IndexedDB on the device)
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
          [theme === "dark", ["global", ...areaIds]] as [boolean, string[]],
        );
        const go = async (hash: string) => {
          await page.evaluate((h) => (location.hash = h), hash);
          await page.waitForTimeout(900);
        };
        const shot = async (step: string, what: string) => {
          const file = join(OUT, `${combo}-${String(shots.filter((s) => s.combo === combo).length + 1).padStart(2, "0")}-${step}.png`);
          await page.screenshot({ path: file });
          shots.push({ combo, step, file, what });
        };
        const nbOpen = () => page.evaluate(() => !!document.querySelector(".rd-ses-row > .rd-pane:not([hidden])"));
        /** The text column stands centred, same edges, min(560px, room) wide (the deploy's gate checks the same). */
        const laneCheck = async (step: string) => {
          const g = await page.evaluate(laneGeometry);
          const bad = g.flatMap((l) => l.bad);
          if (!g.length || bad.length) fails.push({ combo, step, check: "Chat mittig in seiner Spalte", detail: bad.join("; ") || "kein Chat" });
          return g;
        };
        const checks = async (step: string) => {
          const h = await hscroll(page);
          if (h.length) fails.push({ combo, step, check: "seitliches Scrollen", detail: h.join("; ") });
          // the session's head: nothing past the chat column, nothing on each other (the deploy's gate checks the same)
          const g = await page.evaluate(headGeometry);
          if (g?.bad.length) fails.push({ combo, step, check: "Session-Kopf", detail: `${g.width}px: ${g.bad.join("; ")}` });
          const k = await kidCheck(page, parentsMap);
          if (k.length) fails.push({ combo, step, check: "Unter-Session unter Eltern", detail: k.slice(0, 6).join("; ") + (k.length > 6 ? ` (+${k.length - 6})` : "") });
          // One status word for finished (Alex, 19 Dec): "Fertig"; "Erledigt" only names the action.
          const old = await page.evaluate(() => [...document.querySelectorAll(".rd-stl, .jh-s, .st-g, .st-word")].filter((e) => /Erledigt/.test((e.textContent ?? "") + (e.getAttribute("aria-label") ?? ""))).length);
          if (old) fails.push({ combo, step, check: "ein Status-Wort „Fertig“", detail: `${old}× „Erledigt“ als Status` });
          // The navigation form: exactly one of rail and navbar.
          const navs = await page.evaluate(() => ({ rail: !!document.querySelector(".rd-rail"), top: !!document.querySelector(".tb") }));
          if (navs.rail === navs.top || navs.top !== (nav === "top")) fails.push({ combo, step, check: "Navigationsform", detail: `Leiste ${navs.rail}, Navbar ${navs.top}, erwartet ${nav === "top" ? "Navbar" : "Leiste"}` });
        };
        // The Bereich dashboard (Alex, 19 Dec): the state at a glance, no empty fillers, the side list's marks.
        const dashCheck = async (step: string) => {
          const d = await page.evaluate(() => {
            const stage = document.querySelector(".rd-stage")!;
            const text = (stage as HTMLElement).innerText;
            return {
              dash: !!document.querySelector(".bd-wrap"),
              fillers: ["Gerade nichts offen", "Keine Dokumente.", "Keine Meetings.", "Noch keine Dokumente", "Noch keine Meetings", "Im Eingang wartet nichts"].filter((t) => text.includes(t)),
              tilesNoIcon: [...document.querySelectorAll(".bd-tile")].filter((t) => !t.querySelector(".st-pi")).length,
              projectHeads: document.querySelectorAll(".rd-pgroup").length,
            };
          });
          if (!d.dash) fails.push({ combo, step, check: "Bereich-Dashboard", detail: "kein Dashboard" });
          if (d.fillers.length) fails.push({ combo, step, check: "Bereich-Dashboard ohne Leer-Zeilen", detail: d.fillers.join(", ") });
          if (d.tilesNoIcon) fails.push({ combo, step, check: "Projektkacheln mit Icon", detail: `${d.tilesNoIcon} ohne Icon` });
          if (d.projectHeads) fails.push({ combo, step, check: "Dashboard wiederholt keinen Baum", detail: `${d.projectHeads} Projektgruppen` });
        };
        await page.reload();
        await page.waitForSelector(".rd-rail, .tb", { timeout: 30_000 });
        await page.waitForTimeout(1500);

        // 1. Bereich pages (wide) and a project
        for (const a of areasRanked.slice(0, 2)) {
          await go(`bereich:${a}`);
          await checks(`bereich-${a}`);
          await dashCheck(`bereich-${a}`);
          await shot(`bereich-${a}`, `Bereich ${a}, Dashboard`);
        }
        if (projectView) {
          await go(projectView);
          await checks("projekt");
          await shot("projekt", `Projektansicht ${decodeURIComponent(projectView)}`);
        }
        await go("jeff");
        await checks("jeff");
        await shot("jeff", "Jeffs Seite (alle Bereiche)");
        if (nav === "top") {
          // the Bereich dropdown in the navbar, with what waits and runs per Bereich
          await go(`bereich:${areasRanked[0]}`);
          await page.locator(".tb-sel").click();
          await page.waitForTimeout(300);
          const items = await page.locator(".tb-menu .tb-mi:not(.tb-co)").count();
          if (items !== cfg.areas.length) fails.push({ combo, step: "dropdown", check: "Bereichswechsel per Dropdown", detail: `${items} von ${cfg.areas.length} Bereichen` });
          await shot("dropdown", "Navbar: Bereich-Dropdown offen");
          await page.keyboard.press("Escape");
          if (await page.locator(".tb-menu").count()) await page.locator(".tb-sel").click();
        }

        // 2. Switching sessions, across Bereiche: the side list keeps its structure
        // What each session looked like when a snapshot was taken: a session that changes meanwhile (a running one
        // answers, a new state) re-sorts by activity on its own; only those may move, and they are only noted.
        const sig = async () => new Map((await api<{ sessions: S[] }>("/api/sessions")).sessions.map((x) => [x.id, `${x.state}|${x.activeAt ?? 0}|${x.updatedAt}|${x.archived ? 1 : 0}`]));
        // The accordion opens the Bereich of the open session: its skeleton (every Bereich, in order) is the same
        // everywhere, and everything is the same compared with the last time the same Bereich was open in the same view:
        // a Bereich's own list and Jeff's page (every Bereich a line) differ on purpose (DESIGN.md "Hierarchie"), also
        // when both have the same Bereich open.
        const skel = new Map<string, { sk: string[]; own: Set<string> }>();
        type Snap = { snap: string[]; step: string; sig: Map<string, string> };
        const byView = new Map<string, Snap>(); // view + what is open in it
        const lastIn = new Map<string, Snap>(); // the newest of each view
        let last: Snap | undefined;
        let prevOpen = "";
        const seenOpen = new Set<string>();
        const compare = async (step: string, opened: string) => {
          const snap = await sideSnap(page);
          if (!snap) return notes.push({ combo, step, detail: "keine Seitenliste sichtbar" });
          const nowSig = await sig();
          // Beside an open session the side list ends in the start composer (Bereich.tsx StartComposer), and the
          // list keeps its height free (--comp-h), so the composer never covers the last row.
          const comp = await page.evaluate(() => {
            const cw = document.querySelector<HTMLElement>(".rd-split-l .st-pad > .rd-cw");
            const sc = document.querySelector<HTMLElement>(".rd-split-l .st-pad .nl-scroll");
            if (!cw || !sc) return { ok: false, detail: cw ? "keine Liste" : "kein Composer" };
            const ph = cw.querySelector("textarea, input:not([type=file])")?.getAttribute("placeholder") ?? "";
            const pad = parseFloat(getComputedStyle(sc).paddingBottom);
            const h = cw.getBoundingClientRect().height;
            return { ok: /^(Nachricht an|Auftrag für T3)/.test(ph) && pad >= h, detail: `Placeholder „${ph}“, Abstand ${pad}px, Composer ${h}px` };
          });
          if (!comp.ok) fails.push({ combo, step, check: "Composer unten in der Seitenleiste", detail: comp.detail });
          const os = byId.get(opened);
          if (os && !os.archived && snap.some((e) => e.startsWith("ACTIVE:"))) {
            const marked = await page.evaluate((id) => !!document.querySelector(`.rd-split-l .st-row.on[data-id="${CSS.escape(id)}"]`), opened);
            if (!marked) fails.push({ combo, step, check: "offene Session sichtbar und markiert", detail: `${os.title.slice(0, 60)} nicht in der Seitenliste markiert` });
          }
          const active = snap.find((e) => e.startsWith("ACTIVE:"));
          // The view: "*" = every Bereich (Jeff's page), else the one Bereich the list shows; "-" = not to tell.
          const scope = snap.some((e) => e.startsWith("H:a:")) ? "*" : (/^ACTIVE:(?:a:|p:)([^/|]+)/.exec(active ?? "")?.[1] ?? "-");
          if (active) {
            // In a Bereich the list is that Bereich (its projects are the skeleton); on Jeff's page every Bereich.
            // The open session always shows, so an erledigte one brings its project line along while it is open:
            // that one line (of the session opened now or just before) may come and go, nothing else.
            const own = new Set([opened, prevOpen].map((id) => byId.get(id)).filter(Boolean).map((x) => `H:p:${x!.area ?? "-"}/${x!.project ?? "-"}`));
            // compare without the lines of the open sessions then and now
            const prior = skel.get(scope);
            const both = new Set([...own, ...(prior?.own ?? [])]);
            const all = snap.filter((e) => e.startsWith("H:a:") || e.startsWith("H:p:"));
            const want = prior?.sk.filter((e) => !both.has(e));
            const got = all.filter((e) => !both.has(e));
            if (!prior) skel.set(scope, { sk: all, own });
            else if (JSON.stringify(want) !== JSON.stringify(got)) fails.push({ combo, step, check: "Gerüst der Seitenliste gleich", detail: `${JSON.stringify(want).slice(0, 200)} → ${JSON.stringify(got).slice(0, 200)}` });
          }
          // Nothing marked as open: against the newest of the same view; no view to tell at all: against the newest.
          const view = `${scope} ${active ?? "-"}`;
          const prev = active ? byView.get(view) : (lastIn.get(scope) ?? (scope === "-" ? last : undefined));
          const now: Snap = { snap, step, sig: nowSig };
          byView.set(view, now);
          lastIn.set(scope, now);
          last = now;
          metrics.push({ combo, step, liste: view, eintraege: snap.length, verglichenMit: prev?.step ?? null });
          if (!prev) return void (prevOpen = opened);
          const { snap: base, step: baseStep, sig: baseSig } = prev;
          const heads = (x: string[]) => x.filter((e) => e.startsWith("H:"));
          const ids = (x: string[]) => x.filter((e) => !e.startsWith("H:")).map((e) => e.slice(2));
          // sessions that changed between the two snapshots (live) are left out of the order comparison
          const moved = new Set(ids(snap).filter((i) => baseSig.has(i) && nowSig.get(i) !== baseSig.get(i)));
          if (moved.size) notes.push({ combo, step, detail: `live geändert, darf wandern: ${moved.size} (zählt nicht)` });
          const both = ids(base).filter((i) => ids(snap).includes(i) && !moved.has(i));
          const ord = (x: string[]) => x.filter((e) => e.startsWith("H:") || both.includes(e.slice(2)));
          const diff: string[] = [];
          if (JSON.stringify(heads(base)) !== JSON.stringify(heads(snap))) diff.push(`Köpfe ${JSON.stringify(heads(base)).slice(0, 160)} → ${JSON.stringify(heads(snap)).slice(0, 160)}`);
          else if (JSON.stringify(ord(base)) !== JSON.stringify(ord(snap))) diff.push("Reihenfolge/Einrückung der gemeinsamen Zeilen anders");
          const gone = ids(base).filter((i) => !ids(snap).includes(i));
          const added = ids(snap).filter((i) => !ids(base).includes(i));
          // rows that come or go because of the switch itself: the opened session, the one before, their children
          const prevOpen0 = prevOpen;
          const near = new Set([opened, prevOpen, ...all.filter((k) => k.parent === opened || k.parent === prevOpen).map((k) => k.id)]);
          prevOpen = opened;
          // In the accordion the open session itself always shows (also an erledigte one): only others count.
          const own = snap.some((e) => e.startsWith("ACTIVE:")) ? new Set([opened, prevOpen0, ...seenOpen]) : new Set<string>();
          seenOpen.add(opened);
          const self = [...gone, ...added].filter((i) => !own.has(i) && (near.has(i) || pick.some((p) => p.id === i)));
          if (self.length) diff.push(`Zeilen kommen/gehen beim Öffnen: ${self.join(", ")}`);
          if (gone.length + added.length > self.length) notes.push({ combo, step, detail: `live: ${added.length} neu, ${gone.length} weg (zählt nicht)` });
          if (diff.length) fails.push({ combo, step, check: `Seitenliste gleich wie nach „${baseStep}“`, detail: `${diff.join("; ")} (${base.length} → ${snap.length} Einträge)` });
        };
        for (const [i, p] of pick.entries()) {
          await go(`session:${p.id}`);
          await page.waitForTimeout(400);
          const step = `wechsel-${i + 1}`;
          await compare(step, p.id);
          await checks(step);
          if (await nbOpen()) fails.push({ combo, step, check: "beim Betreten kein Bereich offen", detail: "Nebenbereich offen, ohne gefragt zu sein" });
          await shot(step, `${p.why}: ${byId.get(p.id)?.title.slice(0, 60)} (über Eingang/Benachrichtigung geöffnet)`);
          if (i === 0) {
            // and one switch by a click in the side list itself
            const other = await page.evaluate(() => {
              const r = [...document.querySelectorAll<HTMLElement>(".rd-split-l .nl-row:not(.on):not(.kid), .rd-split-l [data-side-row]:not(.on):not([data-kid])")].filter((e) => e.getClientRects().length).at(-1);
              return r?.dataset.id ?? null;
            });
            if (other) {
              await page.locator(`.rd-split-l [data-id="${other}"] button, .rd-split-l button[data-id="${other}"]`).first().click();
              await page.waitForTimeout(900);
              await compare("klick-in-liste", other);
              await checks("klick-in-liste");
              await shot("klick-in-liste", "Session per Klick in der Seitenliste");
            }
          }
        }
        // from Jeff's page into a session, twice: the second time its list is compared with the first
        for (const step of ["von-jeff", "von-jeff-2"]) {
          await go("jeff");
          const first = await page.evaluate(() => (document.querySelector<HTMLElement>(".jh-row:not(.jh-kid):not(.jh-more), [data-side-row]")?.dataset.id ?? null));
          await page.locator(".jh-row:not(.jh-kid):not(.jh-more)").first().click().catch(() => {});
          await page.waitForTimeout(900);
          await compare(step, first ?? "");
          await checks(step);
          await shot(step, "Session von Jeffs Seite aus geöffnet");
        }

        // 3. The Nebenbereich beside a session with Unter-Sessions: nothing open, the chat centred, each one once.
        const host = (parent ?? byId.get(pick[0].id)!).id;
        // a side question kept beside it from an earlier visit (its tab only, nothing opens): its own, else any to look at
        const sideOf = (live.find((k) => k.side && k.parent === host) ?? newest(live.filter((k) => k.side)))?.id;
        if (sideOf) await page.evaluate(([h, b]) => localStorage.setItem("jeff-pane:" + h, JSON.stringify({ btw: b, url: "https://example.com/" })), [host, sideOf]);
        await go("jeff");
        await go(`session:${host}`);
        if (await nbOpen()) fails.push({ combo, step: "nebenbereich", check: "beim Betreten kein Bereich offen", detail: "offen nach dem Betreten" });
        const lane: Record<string, unknown> = { vorher: await laneCheck("nebenbereich") };
        const kidIds = kidsOf(host).map((k) => k.id);
        const moves: [string, () => Promise<unknown>][] = [
          ["unter", () => page.locator(".nb-toggle").click({ timeout: 5000 })],
          ["browser", () => page.locator('.nb-sw:has-text("Browser")').click({ timeout: 5000 })],
          ["terminal", () => page.keyboard.press("Meta+Alt+KeyT")],
          ...(sideOf ? [["nebenfrage", () => page.locator('.nb-sw[aria-label^="Nebenfrage"]').click({ timeout: 5000 })] as [string, () => Promise<unknown>]] : []),
          ["zu", () => page.locator(".nb-head .nb-x").click({ timeout: 5000 })],
          ["hotkey", () => page.keyboard.press("Meta+Alt+KeyU")],
          ["esc", () => page.keyboard.press("Escape")],
        ];
        const web: Record<string, unknown> = {};
        for (const [k, f] of moves) {
          await f().catch((e) => notes.push({ combo, step: `nebenbereich-${k}`, detail: `nicht bedienbar: ${String(e).slice(0, 120)}` }));
          await page.waitForTimeout(700);
          lane[k] = await laneCheck(`nebenbereich-${k}`);
          const open = await nbOpen();
          if (open !== !["zu", "esc"].includes(k)) fails.push({ combo, step: `nebenbereich-${k}`, check: "Nebenbereich auf und zu", detail: `offen=${open}` });
          const lay = await page.evaluate(() => {
            const row = document.querySelector(".rd-ses-row")?.getBoundingClientRect();
            const pane = document.querySelector(".rd-ses-row > .rd-pane:not([hidden])")?.getBoundingClientRect();
            const col = document.querySelector(".rd-ses-row > .rd-ses-col")?.getBoundingClientRect();
            const split = document.querySelector<HTMLElement>(".rd-split");
            const lw = Number.parseFloat(split ? getComputedStyle(split).getPropertyValue("--split-list") : "") || 340;
            // Alex, 23 Dec: beside a pane the chat gets 560px, the list its width, the pane >= 640px; else the list folds
            const tight = !!split && split.clientWidth < Math.max(280, lw) + 12 + 560 + 12 + 640;
            return { folded: !!document.querySelector(".rd-split.folded"), tight, row: Math.round(row?.width ?? 0), pane: Math.round(pane?.width ?? 0), col: Math.round(col?.width ?? 0) };
          });
          if (k === "browser") {
            // the browser: list folded away, the page takes all but the chat's 560px (360 to 560 on a narrow row, views.css
            // --chat-min) and the divider
            web[combo] = lay;
            const want = Math.min(560, Math.max(360, lay.row - 652)) + 12;
            if (!lay.folded) fails.push({ combo, step: "nebenbereich-browser", check: "Liste beim Browser eingeklappt", detail: "Liste offen" });
            if (lay.col > want || lay.pane < lay.row - want) fails.push({ combo, step: "nebenbereich-browser", check: "Browser maximal breit", detail: `Browser ${lay.pane}px, Chat ${lay.col}px, Zeile ${lay.row}px` });
          } else {
            // the list folds beside a pane only without room (Split.tsx ROW_WANT)
            if (lay.folded && !lay.tight && k !== "zu" && k !== "esc") fails.push({ combo, step: `nebenbereich-${k}`, check: "Liste nur ohne Platz eingeklappt", detail: "Liste eingeklappt" });
            if (["zu", "esc"].includes(k) && lay.folded) fails.push({ combo, step: `nebenbereich-${k}`, check: "Liste nach dem Schließen zurück", detail: "Liste eingeklappt" });
          }
          if (k === "unter" || k === "hotkey") {
            // each Unter-Session exactly once on the session page, none as a card in the chat (a card to a web page, such as
            // its PR with the same title, is not one), at most once on the left
            const c = await page.evaluate(([ids, titles]) => ({
              row: (ids as string[]).map((id) => document.querySelectorAll(`.rd-ses-row [data-id="${CSS.escape(id)}"]`).length),
              list: (ids as string[]).map((id) => document.querySelectorAll(`.rd-split-l [data-id="${CSS.escape(id)}"]`).length),
              cards: [...document.querySelectorAll(".rd-chat .rd-rc:not([data-link])")].filter((e) => (titles as string[]).some((t) => (e.textContent ?? "").includes(t))).length,
            }), [kidIds, kidIds.map((id) => byId.get(id)!.title.slice(0, 40))]);
            const bad = kidIds.filter((_, i) => c.row[i] !== 1 || c.list[i] > 1).map((id, i) => `${id.slice(-8)}: Bereich ${c.row[i]}×, Liste ${c.list[i]}×`);
            if (bad.length || c.cards) fails.push({ combo, step: `nebenbereich-${k}`, check: "jede Unter-Session genau einmal", detail: [...bad, c.cards ? `${c.cards} Karten im Chat` : ""].filter(Boolean).join("; ") });
            await checks(`nebenbereich-${k}`);
            await shot(`nebenbereich-${k}`, "Nebenbereich: Unter-Sessions");
          }
          if (k === "browser" || k === "terminal" || k === "nebenfrage") {
            await checks(`nebenbereich-${k}`);
            await shot(`nebenbereich-${k}`, k === "browser" ? "Nebenbereich: Browser, Liste eingeklappt, Browser maximal breit" : k === "terminal" ? "Nebenbereich: Terminal, Chat mittig" : "Nebenbereich: Nebenfrage, Chat mittig");
          }
        }
        metrics.push({ combo, browser: web[combo] });
        metrics.push({ combo, spalten: lane, nebenbereich: await page.evaluate(() => ({ html: document.documentElement.scrollWidth, vw: innerWidth })) });
        await ctx.close();
        if ((await build()) !== b0 && attempt === 0) {
          const dropped = fails.splice(mark);
          notes.push({ combo, step: "Deploy", detail: `neuer Build während des Laufs, ${dropped.length} Befunde verworfen, Lauf wiederholt` });
          continue;
        }
        break;
      }
    }
  } finally {
    await browser.close();
  }
}

await run();

// ------------------------------------------------------------------ report
const ok = !fails.length;
const report = { at: new Date().toISOString(), base: BASE, ok, picks: pick.map((p) => ({ ...p, title: byId.get(p.id)?.title, area: byId.get(p.id)?.area })), fails, notes, shots, metrics };
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
const md = [
  `# UX-Rundgang ${report.at}`,
  "",
  `Gegen ${BASE} · ${WIDTHS.join(", ")} px · ${THEMES.join(", ")} · ${ok ? "**grün**" : `**rot: ${fails.length} Befunde**`}`,
  "",
  "## Harte Prüfungen",
  "",
  ...(ok ? ["Alle bestanden: Seitenliste stabil, kein seitliches Scrollen, Unter-Sessions unter ihren Eltern."] : ["| Breite/Theme | Schritt | Prüfung | Befund |", "| --- | --- | --- | --- |", ...fails.map((f) => `| ${f.combo} | ${f.step} | ${f.check} | ${f.detail.replace(/\|/g, "/")} |`)]),
  "",
  "## Hinweise",
  "",
  ...(notes.length ? notes.map((n) => `- ${n.combo} ${n.step}: ${n.detail}`) : ["Keine."]),
  "",
  "## Checkliste visuelle Bewertung (je Screenshot)",
  "",
  "1. **Wo bin ich?** Bereich, Projekt und offene Session sind ohne Suchen zu erkennen (Kopf, Markierung in der Seitenliste).",
  "2. **Was ist was?** Bereich, Projekt, Session und Unter-Session haben je ihr Merkmal (Farbe/Logo, Ordner, Einrückung mit Linie + Runner-Badge).",
  "3. **Welcher Status?** Jede Zeile mit Status zeigt Icon und Wort (braucht dich, läuft, neu), nicht nur Farbe.",
  "4. **Ruhe:** nichts springt, nichts ragt über den Rand, keine doppelten Leisten.",
  "",
  "| Screenshot | Was | Wo bin ich? | Was ist was? | Status? |",
  "| --- | --- | --- | --- | --- |",
  ...shots.map((s) => `| ${s.file} | ${s.what} |  |  |  |`),
  "",
].join("\n");
writeFileSync(join(OUT, "report.md"), md);
console.log(md.split("## Checkliste")[0]);
console.log(`Bericht: ${join(OUT, "report.md")}`);
process.exit(ok ? 0 : 1);
