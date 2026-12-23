// The Kalender in a real browser (headless Chrome, never a window on screen), against a fake server in the test (page.route):
// opening writes nothing; calendars and routines hide; sweep the grid to create; edit in the inspector; drag to move (times
// only); an event with guests asks first; delete with undo; a 409 from Google shows Google's version; the routine switch;
// a suggestion accepted; a project assigned; "Mit Jeff besprechen" starts a session; month, day and list; ⌘N.
// Run: pnpm test:web (needs Google Chrome; set CHROME_PATH otherwise). CAL_SHOTS=<dir> saves screenshots (light and dark).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { endBrowser } from "./end.ts";
import { settled } from "./settle.ts";

let vite: ViteDevServer;
let browser: Browser;
let url = "";
const shots = process.env.CAL_SHOTS;

before(async () => {
  vite = await createServer({ configFile: false, root: import.meta.dirname + "/kalender", cacheDir: import.meta.dirname + "/../../node_modules/.vite-kal-test", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
  await vite.listen();
  url = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await endBrowser(browser);
  await vite?.close();
});

// Monday of this week, 00:00 (the machine runs in Europe/Berlin like the page).
const mon = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
})();
const at = (day: number, h: number) => mon + day * 864e5 + h * 3_600_000;
const me = { email: "alex@example.com", name: null, response: "accepted", self: true, organizer: true, optional: false };
let etagN = 1;
function ev(id: string, title: string, s: number, e: number, x: Record<string, unknown> = {}) {
  return {
    key: `primary/${id}`, id, calendarId: "primary", title, start: s, end: e, allDay: false, location: null, description: null, meetLink: null, attendees: [] as any[],
    organizer: { email: me.email, name: null, self: true }, recurring: false, recurrence: null, recurringEventId: null, htmlLink: `https://calendar.google.com/${id}`,
    etag: `"${id}-${etagN++}"`, updated: null, status: "confirmed", eventType: "default", canEdit: true, readOnlyReason: null, area: "immo", jeff: null, project: null, ...x,
  };
}
const ymd = (t: number) => new Date(t).toLocaleDateString("sv");

/** A fake Jeff server for the page: a week of events, two routines, one suggestion, one project. */
async function setup(page: Page, o: { dark?: boolean; at?: number; /** how long a PATCH takes to answer (Google: about half a second) */ patchMs?: number } = {}) {
  const calls: { m: string; p: string; b?: any }[] = [];
  const events = [
    ev("weekly0001", "Weekly Meeting", at(0, 9), at(0, 10), { meetLink: "https://meet.google.com/abc-defg-hij", attendees: [me, { email: "niklas@example.com", name: "Niklas", response: "accepted", self: false, organizer: false, optional: false }, { email: "rafael@example.com", name: "Rafael", response: "needsAction", self: false, organizer: false, optional: false }] }),
    ...[1, 2, 3].map((d) => ev(`standup00${d}`, "Daily Stand-Up", at(d, 9), at(d, 9.5), { recurring: true, recurringEventId: "standup" })),
    ev("review0001", "Produkt-Review", at(1, 10), at(1, 11.5), { location: "Büro, Raum 3" }),
    ev("design0001", "Design-Sync", at(1, 10.5), at(1, 11.5)),
    ev("focus00001", "Impact Recycling – Fokusblock", at(0, 14), at(0, 15.5), { area: "impact", jeff: { area: "impact", kind: "project", ref: null } }),
    ev("workshop01", "Workshop", at(2, 14), at(2, 17), { description: "Skizzen mitbringen." }),
    ev("dentist001", "Zahnarzt", at(3, 16.25), at(3, 17), { location: "Praxis Dr. Huber" }),
    ev("invite0001", "Erdmann x Makeautomation", at(4, 9.5), at(4, 10.25), { canEdit: false, readOnlyReason: "guest", organizer: { email: "e@example.com", name: null, self: false }, attendees: [{ ...me, organizer: false }, { email: "e@example.com", name: "Erdmann", response: "accepted", self: false, organizer: true, optional: false }] }),
    { ...ev("home000001", "Zuhause", new Date(ymd(mon) + "T00:00").getTime(), new Date(ymd(at(5, 0)) + "T00:00").getTime()), allDay: true, area: null },
  ];
  const job = (key: string, name: string, expr: string, enabled: boolean) => ({ key, profile: key.split("/")[0], id: key.split("/")[1], name, enabled, state: enabled ? "ok" : "paused", schedule: { kind: "cron", expr }, scheduleDisplay: expr, nextRun: null, lastRun: null, lastStatus: "ok", lastError: null, failures: 0, kind: "agent" });
  const jobs = [job("default/brief", "Daily Brief", "30 7 * * 1-5", true), job("immo/leads", "Leads prüfen", "0 12 * * *", false)];
  const routines = () => [0, 1, 2, 3, 4].flatMap((d) => [
    { key: `default/brief@${at(d, 7.5)}`, routineKey: "default/brief", profile: "default", id: "brief", name: "Daily Brief", at: at(d, 7.5), kind: "next", status: "scheduled", dense: false },
    { key: `immo/leads@${at(d, 12)}`, routineKey: "immo/leads", profile: "immo", id: "leads", name: "Leads prüfen", at: at(d, 12), kind: "next", status: jobs[1].enabled ? "scheduled" : "paused", dense: false },
  ]);
  let proposals = [{ id: "abc123", agent: "Jeff", calendarId: "primary", input: { title: "Steuer vorbereiten", start: at(3, 13), end: at(3, 14) }, reason: "Frist am Freitag", createdAt: 1, status: "pending" }];
  let n = 0;
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname, m = req.method();
    const b = req.postData() ? JSON.parse(req.postData()!) : undefined;
    if (m !== "GET") calls.push({ m, p, b });
    const json = (x: unknown, status = 200) => route.fulfill({ status, json: x });
    if (p === "/api/config") return json({ user: { name: "Alex" }, agent: { name: "Jeff" }, areas: [{ id: "immo", label: "immoautomation", color: "#5f8f6b", buzz: null }, { id: "impact", label: "Impact Recycling", color: "#b0763d", buzz: null }] });
    if (p === "/api/calendar/events" && m === "GET")
      return json({ calendars: [{ id: "primary", name: "alex@example.com", color: "#5f8f6b", primary: true, role: "owner", area: "immo" }], events, routines: routines(), routineJobs: jobs, calendarErrors: [], googleError: null, routinesError: null, proposals, fetchedAt: Date.now(), serverTime: Date.now() });
    if (p === "/api/calendar/changes") return json({ changes: [], proposals, serverTime: Date.now() });
    if (p === "/api/calendar/events" && m === "POST") {
      const id = `new${++n}xxxx`;
      const e = ev(id, b.input.title, b.input.start, b.input.end, { location: b.input.location || null });
      events.push(e);
      return json({ ok: true, event: e, readback: "ok" });
    }
    if (p === "/api/calendar/events" && (m === "PATCH" || m === "DELETE")) {
      const ms = m === "PATCH" ? (o.patchMs ?? 0) : 0;
      if (ms) await new Promise((ok) => setTimeout(ok, ms));
      const i = events.findIndex((e) => e.key === b.key);
      const cur = events[i];
      if (b.baseEtag !== cur.etag) return json({ error: "changed", conflict: "changed", current: cur }, 409);
      if (cur.attendees.some((a: any) => !a.self) && !b.confirmGuests) return json({ error: "guests", needConfirm: "guests" }, 428);
      if (m === "DELETE") return events.splice(i, 1), json({ ok: true });
      const next = { ...cur, etag: `"${cur.id}-${etagN++}"` } as any;
      for (const k of ["title", "start", "end", "location", "description"] as const) if (b.input[k] !== undefined) next[k] = b.input[k];
      events[i] = next;
      return json({ ok: true, event: next, readback: "ok" });
    }
    if (p === "/api/calendar/proposals/decide") {
      const pr = proposals.find((x) => x.id === b.id)!;
      proposals = proposals.filter((x) => x.id !== b.id);
      if (b.decision !== "approve") return json({ ok: true });
      const e = ev("prop000001", pr.input.title, pr.input.start, pr.input.end);
      events.push(e);
      return json({ ok: true, event: e });
    }
    if (p === "/api/calendar/routine") {
      const j = jobs.find((x) => x.key === b.key)!;
      Object.assign(j, { enabled: b.enabled, state: b.enabled ? "ok" : "paused" });
      return json({ ok: true, routine: j, readback: "ok" });
    }
    if (p === "/api/calendar/project") {
      for (const e of events) if (e.key === b.key || (b.series && `primary/${e.recurringEventId}` === b.series)) e.project = b.project;
      return json({ ok: true });
    }
    if (p === "/api/projects") return json({ projects: u.searchParams.get("area") === "immo" ? [{ id: "manychat", area: "immo", name: "ManyChat Clone", path: "", aliases: [], people: [], updated: 1, closed: null }] : [], vault: "x", vaultWant: "x" });
    if (p === "/api/sessions/start") return json({ id: "ses1", harness: "t3", state: "running", native: "x", title: b.title });
    if (p === "/api/sessions") return json({ sessions: [] });
    return json({}, 404);
  });
  await page.clock.setFixedTime(new Date(o.at ?? at(0, 9.4)));
  await page.goto(url + (o.dark ? "?dark=1" : ""));
  await page.locator("[data-cal-grid] [data-cal-card]").first().waitFor();
  await settled(page, "[data-cal-grid]"); // sweeping and dragging go by coordinates; the page glides in first
  return { calls, events, jobs };
}
const writes = (calls: { m: string; p: string }[]) => calls.filter((c) => c.p.startsWith("/api/calendar"));
const shot = async (page: Page, name: string) => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));
const newPage = () => browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, timezoneId: "Europe/Berlin", locale: "de-DE" });

test("week: shows the events, routines and the suggestion; opening writes nothing; calendars and routines hide", async () => {
  const page = await newPage();
  const { calls } = await setup(page);
  const cards = await page.locator("[data-cal-grid=week] [data-item]").allInnerTexts();
  assert.ok(cards.some((c) => c.includes("Weekly Meeting")) && cards.some((c) => c.includes("Workshop")));
  assert.ok((await page.locator(".cal-rt").count()) >= 5, "routines in the grid");
  assert.equal(await page.locator("[data-proposal]").count(), 1);
  assert.equal(await page.locator("[data-now-line]").count(), 1);
  assert.equal((await page.locator(".cal-dh").count()), 5, "Monday to Friday");
  assert.ok(await page.locator("[data-cal-next]").count(), "the next event in the inspector");
  await shot(page, "kal-week");
  await page.locator('[data-cal-toggle="routines"]').click();
  assert.equal(await page.locator(".cal-rt").count(), 0);
  await page.locator('[data-cal-toggle="primary"]').click();
  assert.equal(await page.locator("[data-cal-grid=week] [data-item]").count(), 0);
  await page.locator('[data-cal-toggle="primary"]').click();
  await page.locator('[data-cal-toggle="routines"]').click();
  assert.deepEqual(writes(calls), []);
  await page.close();
});

test("inspector, Mit Jeff besprechen, project", async () => {
  const page = await newPage();
  const { calls, events } = await setup(page);
  await page.locator("[data-item]", { hasText: "Weekly Meeting" }).click();
  await page.locator("[data-event-inspector] [data-cal-attendees]").waitFor();
  await shot(page, "kal-inspector");
  await page.locator("[data-cal-project]").selectOption("immo/manychat");
  await page.waitForFunction(() => true);
  assert.ok(calls.some((c) => c.p === "/api/calendar/project" && (c as any).b.project === "immo/manychat"));
  assert.equal(events[0].project, "immo/manychat");
  await page.locator("[data-cal-ask]").click();
  await page.waitForFunction(() => (window as any).opened.length > 0);
  assert.deepEqual(await page.evaluate(() => (window as any).opened), ["session:ses1"]);
  const start = calls.find((c) => c.p === "/api/sessions/start") as any;
  assert.equal(start.b.area, "immo");
  assert.equal(start.b.project, "manychat");
  assert.match(start.b.prompt, /Weekly Meeting/);
  // a series: the stand-ups take the project together
  await page.locator("[data-item]", { hasText: "Daily Stand-Up" }).first().click();
  await page.locator("[data-cal-project]").selectOption("immo/manychat");
  await page.waitForFunction(() => document.querySelector("[data-cal-project-filter]"));
  assert.equal(events.filter((e) => e.recurringEventId === "standup" && e.project === "immo/manychat").length, 3);
  // filter by project: only its events stay
  await page.locator("[data-cal-project-filter]").selectOption("immo/manychat");
  const left = await page.locator("[data-cal-grid=week] [data-item]").allInnerTexts();
  assert.ok(left.every((x) => /Weekly|Stand-Up/.test(x)), left.join("|"));
  await page.locator("[data-cal-project-filter]").selectOption("");
  await page.close();
});

test("create by sweeping, edit, move by drag (times only), delete with undo", async () => {
  const page = await newPage();
  const { calls } = await setup(page);
  await page.locator("[data-cal-scroll]").evaluate((el) => (el.scrollTop = 8 * 72));
  const col = page.locator("[data-cal-grid=week] [data-cal-day]").nth(3);
  const box = (await col.boundingBox())!;
  const y = (h: number) => box.y + h * 72;
  // sweep 11:00 → 12:30, cancel: nothing written
  await page.mouse.move(box.x + box.width / 2, y(11) + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y(12.5) - 2, { steps: 6 });
  await page.mouse.up();
  await page.locator('[data-event-inspector="new"] [data-f="title"]').waitFor();
  assert.equal(await page.locator('[data-f="startTime"]').inputValue(), "11:00");
  assert.equal(await page.locator('[data-f="endTime"]').inputValue(), "12:30");
  await shot(page, "kal-new");
  await page.locator('[data-event-inspector="new"] button', { hasText: "Abbrechen" }).click();
  assert.deepEqual(writes(calls), []);
  // again, for real
  await page.mouse.move(box.x + box.width / 2, y(11) + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y(12.5) - 2, { steps: 6 });
  await page.mouse.up();
  await page.fill('[data-f="title"]', "Testtermin");
  await page.fill('[data-f="location"]', "Büro");
  await page.locator("[data-save]").click();
  await page.locator('[data-event-inspector] h2', { hasText: "Testtermin" }).waitFor();
  const post = writes(calls).filter((c) => c.m === "POST");
  assert.equal(post.length, 1);
  assert.deepEqual(Object.keys((post[0] as any).b.input).sort(), ["allDay", "description", "end", "location", "start", "title"], "no guests, no Meet");
  assert.equal((post[0] as any).b.input.start, at(3, 11));
  // edit the title in the inspector
  await page.locator("[data-cal-edit]").click();
  await page.fill('[data-f="title"]', "Testtermin neu");
  await page.locator("[data-save]").click();
  await page.locator("[data-item]", { hasText: "Testtermin neu" }).waitFor();
  const patch = writes(calls).filter((c) => c.m === "PATCH");
  assert.deepEqual((patch[0] as any).b.input, { title: "Testtermin neu" });
  // drag it one hour down
  const card = page.locator("[data-item]", { hasText: "Testtermin neu" });
  const cb = (await card.boundingBox())!;
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 20);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 20 + 72, { steps: 8 });
  await page.mouse.up();
  await page.locator(".rd-toast", { hasText: "verschoben" }).waitFor();
  const mv = writes(calls).filter((c) => c.m === "PATCH").at(-1) as any;
  assert.deepEqual(Object.keys(mv.b.input).sort(), ["end", "start"]);
  assert.equal(mv.b.input.start, at(3, 12));
  // delete: undo first (nothing sent), then for real
  await card.click();
  await page.locator("[data-cal-edit]").click();
  await page.locator("[data-delete]").click();
  await page.locator(".rd-toast button", { hasText: "Rückgängig" }).click();
  await page.waitForTimeout(1900);
  assert.equal(writes(calls).filter((c) => c.m === "DELETE").length, 0);
  assert.equal(await page.locator("[data-item]", { hasText: "Testtermin neu" }).count(), 1);
  await card.click();
  await page.locator("[data-cal-edit]").click();
  await page.locator("[data-delete]").click();
  await page.waitForTimeout(1900);
  assert.equal(writes(calls).filter((c) => c.m === "DELETE").length, 1);
  assert.equal(await page.locator("[data-item]", { hasText: "Testtermin neu" }).count(), 0);
  await page.close();
});

test("a drag right after saving counts: the title save is still on its way, both changes arrive, no conflict with oneself", async () => {
  const page = await newPage();
  const { calls, events } = await setup(page, { patchMs: 600 });
  const card = page.locator('[data-item="event:primary/review0001"]');
  await card.click();
  await page.locator("[data-cal-edit]").click();
  await page.fill('[data-f="title"]', "Review neu");
  await page.locator("[data-save]").click();
  await card.filter({ hasText: "Review neu" }).waitFor();
  const pull = async (dy: number) => {
    const b = (await card.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 20 + dy, { steps: 6 });
    await page.mouse.up();
  };
  // twice, one hour each, both before the title's answer
  await pull(72);
  await pull(72);
  const top = (await card.boundingBox())!.y;
  await page.waitForFunction(() => /13:00|12:00/.test(document.querySelector(".rd-toast")?.textContent ?? ""));
  assert.equal((await card.boundingBox())!.y, top, "the card stays where it was dropped while the answers come in");
  await page.waitForTimeout(1500); // both moves answered (600 ms each)
  assert.equal((await card.boundingBox())!.y, top);
  const now = events.find((e) => e.id === "review0001")!;
  assert.deepEqual([now.title, now.start, now.end], ["Review neu", at(1, 12), at(1, 13.5)]);
  assert.deepEqual(writes(calls).map((c: any) => Object.keys(c.b.input).sort().join()), ["title", "end,start", "end,start"], "one after the other, nothing sent twice");
  // someone else's change still stops a drag: Google's version comes back
  Object.assign(events.find((e) => e.id === "review0001")!, { etag: '"fremd"', title: "In Google umbenannt" });
  await pull(72);
  await card.filter({ hasText: "In Google umbenannt" }).waitFor();
  assert.equal(events.find((e) => e.id === "review0001")!.start, at(1, 12));
  await page.close();
});

test("deleting right after saving: the event stays gone, the delete is not refused", async () => {
  const page = await newPage();
  const { calls, events } = await setup(page, { patchMs: 600 });
  const card = page.locator('[data-item="event:primary/review0001"]');
  await card.click();
  await page.locator("[data-cal-edit]").click();
  await page.fill('[data-f="title"]', "Review neu");
  await page.locator("[data-save]").click();
  await card.filter({ hasText: "Review neu" }).waitFor();
  await page.locator("[data-delete]").click();
  await page.waitForTimeout(1000); // the save's answer is in: it must not bring the event back
  assert.equal(await card.count(), 0);
  for (let i = 0; i < 30 && events.some((e) => e.id === "review0001"); i++) await page.waitForTimeout(100);
  assert.equal(writes(calls).filter((c) => c.m === "DELETE").length, 1);
  assert.equal(events.some((e) => e.id === "review0001"), false);
  assert.equal(await card.count(), 0);
  await page.close();
});

test("guests: asked first, nothing sent on Abbrechen; invited events stay read-only; a 409 shows Google's version", async () => {
  const page = await newPage();
  const { calls, events } = await setup(page);
  const drag = async (title: string) => {
    const b = (await page.locator("[data-item]", { hasText: title }).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 15);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 15 + 72, { steps: 8 });
    await page.mouse.up();
  };
  await drag("Weekly Meeting");
  await page.locator(".cal-ask").waitFor();
  await shot(page, "kal-guests");
  await page.locator(".cal-ask button", { hasText: "Abbrechen" }).click();
  assert.equal(writes(calls).length, 0);
  await drag("Weekly Meeting");
  await page.locator(".cal-ask button", { hasText: "Ändern" }).click();
  await page.locator(".rd-toast", { hasText: "verschoben" }).waitFor();
  assert.equal((writes(calls)[0] as any).b.confirmGuests, true);
  // invited: no edit button, no move
  await page.locator("[data-item]", { hasText: "Erdmann" }).click();
  assert.equal(await page.locator("[data-cal-edit]").count(), 0);
  // Google changed the Workshop meanwhile: a move gets 409 and the current version stays
  const ws = events.find((e) => e.title === "Workshop")!;
  ws.etag = '"changed-in-google"';
  await drag("Workshop");
  await page.locator(".rd-toast", { hasText: "In Google geändert" }).waitFor();
  await page.close();
});

test("routine switch, suggestion accepted, month, day, list, ⌘N, Planen", async () => {
  const page = await newPage();
  const { calls } = await setup(page);
  await page.locator('[data-cal-routine="immo/leads"]').first().click();
  await page.locator("[data-routine-inspector]").waitFor();
  await shot(page, "kal-routine");
  await page.locator("[data-cal-routine-switch]").click();
  await page.waitForFunction(() => document.querySelector("[data-cal-routine-switch]")?.getAttribute("aria-checked") === "true");
  assert.deepEqual((calls.find((c) => c.p === "/api/calendar/routine") as any).b, { key: "immo/leads", enabled: true });
  await page.locator("[data-proposal] button", { hasText: "Annehmen" }).click();
  await page.locator("[data-item]", { hasText: "Steuer vorbereiten" }).waitFor();
  assert.equal(await page.locator("[data-proposal]").count(), 0);
  await page.keyboard.press("m");
  await page.locator("[data-cal-grid=month]").waitFor();
  assert.equal(await page.locator("[data-cal-grid=month] [data-cal-day]").count(), 42);
  await shot(page, "kal-month");
  await page.keyboard.press("l");
  await page.locator("[data-cal-list]").waitFor();
  await shot(page, "kal-list");
  await page.keyboard.press("l");
  await page.keyboard.press("d");
  await page.locator("[data-cal-grid=day]").waitFor();
  await shot(page, "kal-day");
  await page.keyboard.press("Meta+n");
  await page.locator('[data-event-inspector="new"]').waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("w");
  await page.keyboard.press("p");
  await page.locator(".kal.plan").waitFor();
  await page.close();
});

// The hour lines and the events use one ruler (DESIGN.md "Kalender"): a card starts on its hour's line plus the 2px that
// keep neighbours apart, and ends 2px before its end; the label stands level with its line. Planen: plan.browser.test.ts.
test("the grid: events, labels and the now line sit on the hour lines, in week and day", async () => {
  const page = await newPage();
  await setup(page, { at: at(1, 9.4) });
  const grid = () =>
    page.evaluate(() => {
      const mid = (r: DOMRect) => r.top + r.height / 2;
      const out: string[] = [];
      let n = 0;
      const off = (what: string, is: number, want: number, max: number) => (n++, Math.abs(is - want) > max && out.push(`${what}: ${(is - want).toFixed(2)}px`));
      for (const col of document.querySelectorAll<HTMLElement>("[data-cal-grid] [data-cal-day]")) {
        const lines = [...col.querySelectorAll(".cal-line")].map((l) => l.getBoundingClientRect().top);
        if (lines.length !== 24) continue;
        const hour = lines[1] - lines[0];
        const y = (h: number) => lines[0] + h * hour;
        for (const c of col.querySelectorAll<HTMLElement>("[data-item]")) {
          const m = / · (\d+):(\d+)–(\d+):(\d+)/.exec(c.title)!;
          const [a, b] = [+m[1] + +m[2] / 60, +m[3] + +m[4] / 60];
          const r = c.getBoundingClientRect();
          off(`${c.title} top`, r.top - 2, y(a), 0.5);
          off(`${c.title} end`, r.bottom + 2, Math.max(y(b), r.top + 26), 0.5);
        }
        const now = col.querySelector("[data-now-line]");
        if (now) off("now", mid(now.getBoundingClientRect()), y(9.4), 1);
        for (const l of document.querySelectorAll<HTMLElement>(".cal-gut .cal-hl:not(.now)")) {
          const h = parseInt(l.textContent!);
          if (l.textContent && h > 0) off(`label ${h}`, mid(l.getBoundingClientRect()), y(h), 1);
        }
      }
      return { n, out };
    });
  for (const [key, view] of [["w", "week"], ["d", "day"]]) {
    await page.keyboard.press(key);
    await page.locator(`[data-cal-grid=${view}]`).waitFor();
    await settled(page, "[data-cal-grid]");
    const r = await grid();
    assert.ok(r.n > 20, `${view}: ${r.n} measured`);
    assert.deepEqual(r.out, [], view);
  }
  await page.close();
});

test("dark mode renders", async () => {
  const page = await newPage();
  await setup(page, { dark: true });
  await page.locator("[data-item]", { hasText: "Weekly Meeting" }).click();
  await shot(page, "kal-week-dark");
  await page.close();
});
