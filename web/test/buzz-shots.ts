// Screenshots of Jeff's Buzz view with invented data (web/test/buzz/main.tsx), headless, never on screen.
// Run: BUZZ_SHOTS=<dir outside the repo> node web/test/buzz-shots.ts [names…]
// Light and dark, 1440 and 1100 wide (1100 also with a session open beside), and the states a test should
// see: channel, thread sheet, thread in the side column, groups while dragging, menus, empty, error, offline.
// Prints the measured edges (search, cards, conversation, column, composer) as JSON.
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.BUZZ_SHOTS;
if (!OUT) throw new Error("BUZZ_SHOTS=<dir> (outside the repo)");
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);

// Relay pictures in the harness: one invented drawing (a landscape), served where Jeff's media proxy would be.
const media = {
  name: "buzz-media",
  configureServer(server: { middlewares: { use: (path: string, fn: (req: unknown, res: { setHeader: (k: string, v: string) => void; end: (b: string) => void }) => void) => void } }) {
    server.middlewares.use("/api/buzz/media", (_req, res) => {
      res.setHeader("Content-Type", "image/svg+xml");
      res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 480"><rect width="720" height="480" fill="#dbeafe"/><circle cx="560" cy="120" r="56" fill="#fde68a"/><path d="M0 380l180-170 140 120 110-90 290 230H0z" fill="#86efac"/><path d="M0 480V400l220-90 200 80 300-60v150z" fill="#4ade80"/></svg>`);
    });
  },
};
const vite = await createServer({ configFile: false, root: import.meta.dirname + "/buzz", cacheDir: import.meta.dirname + "/../../node_modules/.vite-buzz-test", plugins: [react(), media], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
await vite.listen();
const url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });

export const edges = (page: Page) =>
  page.evaluate(() => {
    const q = (s: string) => [...document.querySelectorAll(s)].map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
    // top and bottom against the window height: nothing may run off the bottom edge
    const vq = () => Object.fromEntries([".rd-stage", ".mo-page.bz", ".bz-read", ".bz-read > .mo-comp", ".bz-thread.sheet", ".bz-side"].map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return [s, r ? [Math.round(r.top), Math.round(r.bottom)] : null]; }).concat([["win", [0, innerHeight]]]));
    return { search: q(".bz-search"), cards: q(".bz-card"), read: q(".bz-read"), col: q(".bz-read > .bz-msgs .bz-col"), comp: q(".bz-read > .mo-comp"), sheet: q(".bz-thread.sheet"), pane: q(".bz-pane"), v: vq() };
  });

async function shot(name: string, o: { w: number; h?: number; dark?: boolean; state?: string; ch?: string; act?: (p: Page) => Promise<void> }) {
  if (only.length && !only.some((x) => name.includes(x))) return;
  const page = await browser.newPage({ viewport: { width: o.w, height: o.h ?? 900 }, deviceScaleFactor: 2, colorScheme: o.dark ? "dark" : "light" });
  await page.goto(url + "?" + new URLSearchParams({ ...(o.dark ? { dark: "1" } : {}), ...(o.state ? { state: o.state } : {}), ...(o.ch ? { ch: o.ch } : {}) }));
  await page.waitForSelector(".bz-side, .mo-page.bz");
  await page.waitForTimeout(500);
  if (o.act) await o.act(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT!, `${name}.png`) });
  console.log(name, JSON.stringify(await edges(page)));
  await page.close();
}

const openThread = async (p: Page) => {
  await p.locator(".bz-thr").first().click();
  await p.waitForSelector(".bz-thread");
};
const dragHold = async (p: Page) => {
  // A drag in progress, held over the Kunden card. Headless Chrome does not start HTML5 drags from
  // mouse events, so the drag events are dispatched with one shared DataTransfer.
  const dt = await p.evaluateHandle(() => new DataTransfer());
  await p.dispatchEvent('.bz-row[data-row="ch-design"]', "dragstart", { dataTransfer: dt });
  await p.dispatchEvent('[data-card="group:w-kunden"]', "dragenter", { dataTransfer: dt });
  await p.dispatchEvent('[data-card="group:w-kunden"]', "dragover", { dataTransfer: dt });
};

for (const dark of [false, true]) {
  const t = dark ? "dunkel" : "hell";
  for (const w of [1440, 1100]) {
    await shot(`kanal-${t}-${w}`, { w, dark });
    await shot(`thread-${t}-${w}`, { w, dark, act: openThread });
  }
  await shot(`seitenspalte-${t}-1100`, { w: 1100, dark, act: async (p) => (await openThread(p), await p.getByRole("button", { name: "In die Seitenspalte" }).click()) });
  await shot(`session-daneben-${t}-1100`, { w: 1100, dark, act: async (p) => (await openThread(p), await p.getByRole("button", { name: "Session starten" }).click().catch(() => {})) });
  await shot(`nachrichten-${t}`, { w: 1440, dark, ch: "termine" });
  await shot(`nachrichten-hover-${t}`, { w: 1440, dark, ch: "termine", act: async (p) => p.locator(".bz-msg").nth(1).locator(".bz-bubble").hover() });
  await shot(`beitrag-${t}`, { w: 1440, h: 1400, dark });
  await shot(`menue-nurlesen-${t}`, { w: 1440, dark, state: "pending", act: async (p) => (await p.locator(`.bz-row[data-row="${"0".repeat(61)}066"]`).hover(), await p.locator(`.bz-row[data-row="${"0".repeat(61)}066"] .bz-rmore`).click()) });
  await shot(`zeile-hover-${t}`, { w: 1440, dark, act: async (p) => p.locator('.bz-row[data-row="ch-agenten"]').hover() });
  await shot(`gruppen-ziehen-${t}`, { w: 1440, dark, act: dragHold });
  await shot(`menue-zeile-${t}`, { w: 1440, dark, act: async (p) => p.locator('.bz-row[data-row="ch-design"]').click({ button: "right" }) });
  await shot(`menue-karte-${t}`, { w: 1440, dark, act: async (p) => p.locator('[data-card="group:w-kunden"] .bz-ch-h').click({ button: "right" }) });
  await shot(`leer-${t}`, { w: 1440, dark, state: "empty" });
  await shot(`fehler-${t}`, { w: 1440, dark, state: "error" });
  await shot(`offline-${t}`, { w: 1440, dark, state: "offline" });
  // Message actions: the ⋯ menu in Buzz's groups, the reminder times, the pinned list, the forward dialog, a forwarded copy
  const kira = async (p: Page) => (await p.locator(".bz-msg", { hasText: "Kannst du kurz auf den Entwurf" }).first().locator(".bz-bubble").hover(), await p.locator(".bz-msg", { hasText: "Kannst du kurz auf den Entwurf" }).first().getByRole("button", { name: "Mehr" }).click());
  await shot(`menue-nachricht-${t}`, { w: 1440, dark, state: "acts", act: kira });
  await shot(`menue-erinnern-${t}`, { w: 1440, dark, state: "acts", act: async (p) => (await kira(p), await p.getByRole("menuitem", { name: "Erinnern …" }).click()) });
  for (const w of [1440, 1100]) await shot(`suche-${t}-${w}`, { w, dark, act: async (p) => (await p.getByRole("textbox", { name: "Nachrichten, Kanäle und Personen suchen" }).fill("Export"), await p.waitForSelector(".bz-hit"), await p.waitForTimeout(150)) });
  await shot(`suchfilter-${t}`, { w: 1440, dark, act: async (p) => (await p.getByRole("textbox", { name: "Nachrichten, Kanäle und Personen suchen" }).focus(), void (await p.waitForSelector(".bz-guide"))) });
  for (const w of [1440, 1100]) await shot(`finden-${t}-${w}`, { w, dark, act: async (p) => (await p.getByRole("textbox", { name: /Nachricht an/ }).click(), await p.keyboard.press("Meta+f"), await p.getByRole("textbox", { name: "Im Gespräch suchen" }).fill("export"), await p.keyboard.press("Enter"), await p.waitForTimeout(200)) });
  await shot(`kanal-verlinken-${t}`, { w: 1440, dark, act: async (p) => (await p.getByRole("textbox", { name: /Nachricht an/ }).pressSequentially("Siehe #kun"), void (await p.getByRole("menu", { name: "Kanal verlinken" }).waitFor())) });
  await shot(`emoji-${t}`, { w: 1440, dark, act: async (p) => (await p.getByRole("textbox", { name: /Nachricht an/ }).pressSequentially("Super :ta"), void (await p.getByRole("menu", { name: "Emoji" }).waitFor())) });
  await shot(`kanal-chip-${t}`, { w: 1440, dark, state: "acts", act: async (p) => void (await p.locator(".bz-chref").first().scrollIntoViewIfNeeded()) });
  const neu = async (p: Page, item: string) => (await p.getByRole("button", { name: "Neu", exact: true }).click(), await p.getByRole("menuitem", { name: item }).click(), void (await p.getByRole("dialog").waitFor()));
  const kanalmenu = async (p: Page, item?: string) => (await p.getByRole("button", { name: "Kanalaktionen" }).click(), item ? (await p.getByRole("menuitem", { name: item }).click(), void (await p.getByRole("dialog").waitFor())) : void (await p.waitForTimeout(200)));
  for (const w of [1440, 1100]) await shot(`neu-menu-${t}-${w}`, { w, dark, act: async (p) => void (await p.getByRole("button", { name: "Neu", exact: true }).click()) });
  for (const w of [1440, 1100]) await shot(`neuer-kanal-${t}-${w}`, { w, dark, act: async (p) => (await neu(p, "Neuer Kanal …"), await p.getByLabel("Name").fill("projekt-süd"), void (await p.getByLabel("Beschreibung").fill("Alles zum Projekt Süd"))) });
  for (const w of [1440, 1100]) await shot(`kanaele-durchsuchen-${t}-${w}`, { w, dark, act: (p) => neu(p, "Kanäle durchsuchen …") });
  for (const w of [1440, 1100]) await shot(`neue-nachricht-${t}-${w}`, { w, dark, act: async (p) => (await neu(p, "Neue Nachricht …"), await p.getByLabel("Person suchen").fill("Jo"), await p.getByRole("option", { name: /Jonas/ }).click(), void (await p.getByRole("dialog").getByLabel("Nachricht").fill("Hallo Jonas, kurz zum Angebot:"))) });
  for (const w of [1440, 1100]) await shot(`kanalaktionen-${t}-${w}`, { w, dark, act: (p) => kanalmenu(p) });
  for (const w of [1440, 1100]) await shot(`kanaldetails-${t}-${w}`, { w, dark, act: (p) => kanalmenu(p, "Kanaldetails") });
  for (const w of [1440, 1100]) await shot(`archivieren-${t}-${w}`, { w, dark, act: (p) => kanalmenu(p, "Kanal archivieren …") });
  for (const w of [1440, 1100]) await shot(`beitreten-${t}-${w}`, { w, dark, ch: "einkauf" });
  const aktiv = async (p: Page) => (await p.getByRole("button", { name: "Aktivität" }).click(), void (await p.locator(".bz-arow").first().waitFor()));
  const rpick = async (p: Page) => { const m = p.locator(".bz-msg").filter({ hasText: "Sieht gut aus." }); await m.hover(); await m.getByRole("button", { name: "Reagieren" }).click(); await p.locator(".bz-ep-c").first().hover(); };
  for (const w of [1440, 1100]) await shot(`emoji-reaktion-${t}-${w}`, { w, dark, state: "kinds", act: rpick });
  await shot(`emoji-suche-${t}`, { w: 1440, dark, state: "kinds", act: async (p) => (await rpick(p), await p.getByLabel("Emoji suchen").fill("par")) });
  await shot(`emoji-composer-${t}`, { w: 1440, dark, state: "kinds", act: async (p) => void (await p.locator(".bz-read > .mo-comp").getByRole("button", { name: "Emoji", exact: true }).click()) });
  for (const w of [1440, 1100]) await shot(`nachrichtenarten-${t}-${w}`, { w, dark, state: "kinds", act: async (p) => void (await p.locator(".bz-msg").filter({ hasText: "Export-Lauf" }).scrollIntoViewIfNeeded()) });
  await shot(`auch-im-kanal-${t}`, { w: 1440, dark, state: "kinds", act: async (p) => (await p.locator(".bz-msg").filter({ hasText: "Gute Idee" }).getByRole("button", { name: "Antwort im Thread" }).click(), await p.waitForTimeout(300), void (await p.locator(".bz-thread").getByText("Auch an #allgemein senden").click())) });
  for (const w of [1440, 1100]) await shot(`aktivitaet-${t}-${w}`, { w, dark, act: aktiv });
  for (const w of [1440, 1100]) await shot(`aktivitaet-offen-${t}-${w}`, { w, dark, act: async (p) => (await aktiv(p), await p.locator('.bz-arow[data-act^="thread:"] .bz-arow-b').click(), void (await p.waitForFunction(() => document.querySelector(".bz-pane")?.textContent?.includes("Kommt heute Abend")))) });
  await shot(`aktivitaet-menu-${t}`, { w: 1440, dark, act: async (p) => (await aktiv(p), await p.locator('.bz-arow[data-act^="mention:"]').last().click({ button: "right" })) });
  await shot(`aktivitaet-von-${t}`, { w: 1440, dark, act: async (p) => (await aktiv(p), await p.locator('.bz-arow[data-act^="dm:"]').hover(), void (await p.getByRole("button", { name: "Von Allen" }).click())) });
  await shot(`aktivitaet-leer-${t}`, { w: 1440, dark, state: "noact", act: async (p) => (await p.getByRole("button", { name: "Aktivität" }).click(), await p.getByRole("switch", { name: "Ungelesen" }).click(), void (await p.locator(".bz-act-e").waitFor())) });
  const gesp = async (p: Page) => (await p.getByRole("button", { name: /^Gespeichert/ }).click(), void (await p.locator(".bz-svr").first().waitFor()));
  for (const w of [1440, 1100]) await shot(`gespeichert-${t}-${w}`, { w, dark, act: gesp });
  for (const w of [1440, 1100]) await shot(`gespeichert-offen-${t}-${w}`, { w, dark, act: async (p) => (await gesp(p), await p.locator('.bz-svr[data-saved$="2"] .bz-svr-b').click(), void (await p.waitForFunction(() => document.querySelector(".bz-pane")?.textContent?.includes("Export-Lauf")))) });
  await shot(`gespeichert-erinnern-${t}`, { w: 1440, dark, act: async (p) => (await gesp(p), void (await p.locator('.bz-svr[data-saved$="3"]').getByRole("button", { name: /Erinnerung setzen/ }).click())) });
  await shot(`gespeichert-label-${t}`, { w: 1440, dark, act: async (p) => (await gesp(p), void (await p.locator('.bz-svr[data-saved$="3"]').getByRole("button", { name: /Label ändern/ }).click())) });
  await shot(`gespeichert-eigene-zeit-${t}`, { w: 1440, dark, act: async (p) => (await gesp(p), await p.locator('.bz-svr[data-saved$="2"]').getByRole("button", { name: /Später erinnern/ }).click(), await p.getByRole("menuitem", { name: "Eigene Zeit und Notiz …" }).click(), void (await p.getByRole("dialog").waitFor())) });
  await shot(`gespeichert-erledigt-${t}`, { w: 1440, dark, act: async (p) => (await gesp(p), await p.getByRole("tab", { name: /Erledigt/ }).click(), await p.locator('.bz-svr[data-saved$="5"]').hover()) });
  await shot(`gespeichert-rueckgaengig-${t}`, { w: 1440, dark, act: async (p) => (await gesp(p), await p.getByRole("tab", { name: /Erledigt/ }).click(), await p.getByRole("button", { name: "Alle löschen" }).click(), void (await p.locator(".bz-sv-undo").waitFor())) });
  await shot(`gespeichert-leer-${t}`, { w: 1440, dark, state: "nosaved", act: async (p) => (await p.getByRole("button", { name: /^Gespeichert/ }).click(), void (await p.locator(".bz-act-e").waitFor())) });
  await shot(`merken-ungelesen-${t}`, { w: 1440, dark, act: async (p) => { const m = p.locator(".bz-read .bz-msg").filter({ hasText: "Kann man das alte Formular" }).first(); await m.hover(); await m.getByRole("button", { name: "Mehr", exact: true }).click(); } });
  const chipsDraft = async (p: Page) => {
    const box = p.locator(".bz-read > .mo-comp textarea");
    await box.click();
    for (const [typed, tab] of [["@Tom", true], ["kannst du mit @.Rh", true], ["und @Le", true], ["**bis Freitag** auf `export.ts` schauen? Infos: https://www.example-handbuch.de/kapitel/export ", false]] as const) {
      await box.pressSequentially(typed);
      if (tab) await box.press("Tab");
    }
    await p.waitForTimeout(900);
  };
  for (const w of [1440, 1100]) await shot(`composer-chips-${t}-${w}`, { w, dark, act: chipsDraft });
  await shot(`composer-hinzufuegen-${t}`, { w: 1440, dark, act: async (p) => (await chipsDraft(p), void (await p.getByRole("switch", { name: "Beim Senden hinzufügen" }).click())) });
  await shot(`composer-erwaehnen-still-${t}`, { w: 1440, dark, act: async (p) => (await p.locator(".bz-read > .mo-comp textarea").click(), void (await p.locator(".bz-read > .mo-comp textarea").pressSequentially("Info an @.R"))) });
  for (const w of [1440, 1100]) await shot(`formatieren-${t}-${w}`, { w, dark, act: async (p) => { await p.getByRole("button", { name: "Formatierung" }).click(); await p.locator(".bz-read > .mo-comp textarea").fill("Bitte bis **Freitag** prüfen:\n- Angebot\n- Plan"); } });
  for (const w of [1440, 1100]) await shot(`canvas-${t}-${w}`, { w, dark, act: async (p) => (await p.getByRole("button", { name: "Canvas ansehen" }).click(), void (await p.locator(".bz-cnv h1").waitFor())) });
  for (const w of [1440, 1100]) await shot(`profil-${t}-${w}`, { w, dark, act: async (p) => { await p.locator(".bz-read .bz-head").getByRole("button", { name: "Profil von Mara" }).first().hover(); await p.getByRole("dialog", { name: "Profil von Mara" }).waitFor(); } });
  await shot(`profil-status-${t}`, { w: 1440, dark, act: async (p) => { await p.locator(".bz-read .bz-head").getByRole("button", { name: "Profil von Tomás" }).first().click(); await p.getByRole("dialog").waitFor(); } });
  for (const w of [1440, 1100]) await shot(`thread-titel-${t}-${w}`, { w, dark, state: "titles", act: async (p) => void (await p.locator(".bz-ttl").first().scrollIntoViewIfNeeded()) });
  await shot(`status-setzen-${t}`, { w: 1440, dark, act: async (p) => { const a = p.locator(".bz-read .bz-head").getByRole("button", { name: "Profil von Alex" }).last(); await a.focus(); await p.keyboard.press("Enter"); await p.getByRole("button", { name: "Status setzen" }).click(); await p.getByRole("dialog", { name: "Dein Status" }).waitFor(); } });
  await shot(`tastatur-${t}`, { w: 1440, dark, act: async (p) => { const b = p.locator(".bz-read > .mo-comp textarea"); await b.click(); await b.press("ArrowUp"); for (let i = 0; i < 12 && !(await p.locator(".bz-msg:focus-visible:not(.first)").count()); i++) await p.keyboard.press("ArrowUp"); } });
  await shot(`thread-kanal-${t}`, { w: 1440, dark, act: async (p) => { await p.getByText("6 Antworten").first().click(); await p.waitForSelector(".bz-thread .bz-msg"); await p.locator(".bz-thread .bz-tchan").hover(); } });
  const cnv = async (p: Page) => (await p.getByRole("button", { name: "Canvas ansehen" }).click(), void (await p.locator(".bz-cnv h1").waitFor()));
  for (const w of [1440, 1100]) await shot(`canvas-bearbeiten-${t}-${w}`, { w, dark, act: async (p) => { await cnv(p); await p.getByRole("radio", { name: "Bearbeiten" }).click(); const b = p.getByRole("textbox", { name: "Canvas", exact: true }); await b.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length)); await b.focus(); await p.keyboard.type("\n\n- `Budget` bis **Ende Mai**"); } });
  await shot(`canvas-quelle-${t}`, { w: 1440, dark, act: async (p) => (await cnv(p), await p.getByRole("radio", { name: "Bearbeiten" }).click(), void (await p.getByRole("button", { name: "Markdown-Quelle" }).click())) });
  await shot(`canvas-konflikt-${t}`, { w: 1440, dark, state: "canvasconflict", act: async (p) => { await cnv(p); await p.getByRole("radio", { name: "Bearbeiten" }).click(); const b = p.getByRole("textbox", { name: "Canvas", exact: true }); await b.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(14, 14)); await b.focus(); await p.keyboard.type("Ein Satz dazu. "); await p.getByRole("button", { name: "Speichern" }).click(); await p.getByRole("alert").waitFor(); } });
  for (const w of [1440, 1100]) await shot(`canvas-versionen-${t}-${w}`, { w, dark, act: async (p) => { await cnv(p); await p.getByRole("button", { name: "Versionen" }).click(); await p.getByRole("list", { name: "Gespeicherte Versionen" }).getByRole("button").nth(1).click(); } });
  await shot(`canvas-wiederherstellen-${t}`, { w: 1440, dark, act: async (p) => { await cnv(p); await p.getByRole("button", { name: "Versionen" }).click(); await p.getByRole("list", { name: "Gespeicherte Versionen" }).getByRole("button").nth(1).click(); await p.getByRole("button", { name: "Diese Version wiederherstellen" }).click(); } });
  for (const w of [1440, 1100]) await shot(`kanalkopf-${t}-${w}`, { w, dark, act: async (p) => (await p.locator(".bz-mem").click(), void (await p.locator(".bz-mems").waitFor())) });
  await shot(`gemerkt-${t}`, { w: 1440, dark, state: "acts", act: async (p) => { const m = p.locator(".bz-msg").filter({ has: p.locator(".bz-savm.fill") }).first(); await m.scrollIntoViewIfNeeded(); await m.hover(); await p.waitForTimeout(200); } });
  await shot(`pins-${t}`, { w: 1440, dark, state: "acts", act: async (p) => p.getByRole("button", { name: "Angeheftete Nachrichten", exact: true }).click() });
  await shot(`weiterleiten-${t}`, { w: 1440, dark, state: "acts", act: async (p) => (await kira(p), await p.getByRole("menuitem", { name: "Weiterleiten …" }).click(), await p.getByLabel("Ziel suchen").fill("kunden-n"), await p.locator(".bz-dlg").getByRole("button", { name: "kunden-nord" }).click(), await p.getByLabel("Notiz (optional)").fill("Zur Info")) });
  for (const w of [1440, 1100]) await shot(`weitergeleitet-${t}-${w}`, { w, dark, state: "acts" });
  // Typing: two people above the composer, an agent at work in the list and in its sidebar row
  const typing = async (p: Page) => {
    const at = Math.floor(Date.now() / 1000) + 30; // stays for the shot
    const hex = (n: number) => n.toString(16).padStart(64, "0");
    for (const [pk, bot] of [[1, false], [2, false], [3, true]] as const) await p.evaluate((e) => (window as any).__live(e), { t: "buzz.typing", community: "demo", channel: "ch-allgemein", root: null, pubkey: hex(pk), at, bot });
    await p.waitForTimeout(300);
  };
  for (const w of [1440, 1100]) await shot(`tippen-${t}-${w}`, { w, dark, act: typing });
  // Media: five pictures as masonry with +N, file and voice cards, the viewer
  for (const w of [1440, 1100]) await shot(`medien-${t}-${w}`, { w, dark, state: "media", act: async (p) => (await p.locator(".bz-masonry").scrollIntoViewIfNeeded(), await p.waitForTimeout(300)) });
  await shot(`betrachter-${t}`, { w: 1440, dark, state: "media", act: async (p) => (await p.locator(".bz-mtile").nth(1).click(), await p.waitForTimeout(300)) });
  // History: the "Neu" line above the first unread message, and the jump capsule once the reader scrolled away
  await shot(`neu-trenner-${t}`, { w: 1440, dark, state: "long" });
  for (const w of [1440, 1100]) await shot(`zum-neuesten-${t}-${w}`, { w, dark, state: "long", act: async (p) => (await p.locator(".bz-msgs").hover(), await p.mouse.wheel(0, -1500), await p.waitForTimeout(400)) });
}
await browser.close();
await vite.close();
