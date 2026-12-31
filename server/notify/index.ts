// Notifications: the server decides what is worth telling Alex (rules.ts), once (engine.ts), and hands it to
// the Mac app (live event `notify`, the page shows a native notification) and the iPhone (APNs, apns.ts).
//
// Inputs:
// - sessions: every session.changed on the live stream (the server owns session state).
// - Eingang items that are not sessions (mail, Buzz, WhatsApp, reminders ...): the page builds the Eingang, so
//   it reports the open ones (POST /api/notify/items); new ids become events.
// - presence: each device says whether it is in front, which session it has open and its "Braucht dich" count
//   (POST /api/notify/presence). A session open in front on any device is not notified; the count is the badge.
//
// Config (config/jeff.json): push.apns { keyId, teamId, topic, keyEnv, enabled }. The key itself only through
// `secrets` (1Password). Without it push is off; GET /api/notify/status says so.
import { createHash } from "node:crypto";
import { config } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { onPublish, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { areasForApp } from "../areas/index.ts";
import { sessionList } from "../sessions/index.ts";
import type { SessionRecord } from "../sessions/types.ts";
import { ownKind } from "../../web/src/lib/homeStatus.ts";
import type { Session } from "../../web/src/lib/sessions.ts";
import { Apns, clearPayload, deadToken, payload, type ApnsConfig, type ApnsEnv, type Attempt } from "./apns.ts";
import { Notifier } from "./engine.ts";
import { itemEvent, loudAtNight, sessionEvent, type Notice, type NotifyEvent, type ReportedItem } from "./rules.ts";
import { inQuiet, QUIET_DEFAULT, quietPatch, type Quiet } from "./quiet.ts";

type Token = { token: string; env: ApnsEnv; name: string; at: number };
/** A notice that went out, with the events it told: it stays "open" while one of them still holds. */
type Shown = { events: string[]; at: number };
type Presence = { fg: boolean; session: string | null; need: number | null; at: number };

/** An Eingang item older than this when first reported is not news (a source that was down, a fresh page). */
const ITEM_FRESH_MS = 30 * 60_000;
/** A device that has not said anything for this long no longer counts as "in front". */
const PRESENCE_MS = 3 * 60_000;

const store = new JsonFile<{ sent: Record<string, number>; tokens: Token[]; itemsSeen: boolean; quiet: Quiet; shown?: Record<string, Shown> }>("notify.json", { sent: {}, tokens: [], itemsSeen: false, quiet: QUIET_DEFAULT, shown: {} });
export const quietNow = (now = Date.now()) => inQuiet(store.value.quiet ?? QUIET_DEFAULT, now);
const presence = new Map<string, Presence>();
const apnsConfig = (): ApnsConfig | undefined => config().push?.apns;
let apns: Apns | null = null;
const push = () => {
  const c = apnsConfig();
  if (!c) return null;
  return (apns ??= new Apns(c));
};

const areaName = (id: string) => areasForApp().find((a) => a.id === id)?.label;

/** Alex has this session open in front on some device. */
export function openInFront(session: string | undefined, now = Date.now()): boolean {
  if (!session) return false;
  for (const p of presence.values()) if (p.fg && p.session === session && now - p.at < PRESENCE_MS) return true;
  return false;
}

/** The badge: the newest "Braucht dich" count a device reported (the same count as the rail badge and the
 *  iPhone's Eingang), else the sessions that need Alex. */
export function badgeCount(now = Date.now()): number {
  const fresh = [...presence.values()].filter((p) => p.need != null && now - p.at < 86_400_000).sort((a, b) => b.at - a.at)[0];
  if (fresh) return fresh.need!;
  return sessionList().filter((s) => ownKind(s as unknown as Session, now).k === "need" && !(s.parent && !s.branch && s.state !== "waiting")).length;
}

/** One line per attempt that failed, and per notice Apple took: time, device name, attempt, reason. Never the token
 *  or the text. */
const logPush = (what: "notice" | "badge" | "clear", device: string) => (a: Attempt) => {
  if (a.status === 200 && a.attempt === 1 && what !== "notice") return;
  const line = `[notify] ${new Date().toISOString()} apns ${what} ${device} ${a.status} Versuch ${a.attempt}/${a.of}${a.reason ? ` ${a.reason}` : ""} id ${a.id}${a.status !== 200 && a.last ? " (aufgegeben)" : ""}`;
  if (a.status === 200) console.log(line);
  else console.warn(line);
};
/** One per session (a newer notice replaces the older); without a session one per notice, so a repeat replaces it. */
const collapseId = (n: Notice) => n.target.session ?? createHash("sha256").update(n.id).digest("hex");

let lastBadge = -1;
async function pushAll(n: Notice | null, badge: number) {
  const p = push();
  if (!p?.ready() || !store.value.tokens.length) return;
  lastBadge = badge;
  const res = await Promise.all(
    store.value.tokens.map((t) => p.send(t.token, t.env, { body: () => payload(n, lastBadge), collapse: n ? collapseId(n) : undefined, onAttempt: logPush(n ? "notice" : "badge", t.name) })),
  );
  const dead = new Set(res.filter(deadToken).map((r) => r.token));
  if (dead.size) store.update((v) => (v.tokens = v.tokens.filter((t) => !dead.has(t.token))));
}

// ------------------------------------------------------------------ notices that are done go away (Alex, 19 Dec)
// Every delivered notice is kept with its events. When none of them holds any more (answered here or on the other
// device, seen, closed, the Eingang item done), the notice is over: the Mac closes it (live `notify.open`, the
// list of notices still open) and the iPhone removes it (a background push with the same list, and the list again
// when the app comes to the front, GET /api/notify/open).
const SHOWN_KEEP_MS = 7 * 86_400_000;
/** The Eingang items the page reported open last (`item:<id>`); null until the first report after a start. */
let openItems: Set<string> | null = null;

/** Other modules' events (`plan:` from server/plan): whether one still holds. */
const holds = new Map<string, (id: string) => boolean>();
export const registerHolds = (prefix: string, fn: (id: string) => boolean) => void holds.set(prefix, fn);

/** Whether this event still describes the current state. */
export function eventHolds(id: string, sessions: SessionRecord[] = sessionList()): boolean {
  if (id.startsWith("item:")) return !openItems || openItems.has(id);
  for (const [p, fn] of holds) if (id.startsWith(p)) return fn(id);
  const m = /^(?:need|done|failed):(.+):\d+$/.exec(id);
  if (!m) return false;
  const s = sessions.find((x) => x.id === m[1]);
  return !!s && sessionEvent(s, areaName)?.id === id;
}

/** The notices still open (newest first, at most 60). */
export function openNotices(now = Date.now()): string[] {
  const shown = store.value.shown ?? {};
  const sessions = sessionList();
  return Object.entries(shown)
    .filter(([, s]) => now - s.at < SHOWN_KEEP_MS && s.events.some((e) => eventHolds(e, sessions)))
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 60)
    .map(([id]) => id);
}

let lastOpen = "";
let clearTimer: ReturnType<typeof setTimeout> | null = null;
/** Something changed: a moment later, the notices that are over are dropped and every device hears the open list. */
export function checkOpen(delay = 2_000) {
  if (clearTimer) return;
  clearTimer = setTimeout(() => {
    clearTimer = null;
    const open = openNotices();
    const keep = new Set(open);
    const before = Object.keys(store.value.shown ?? {});
    if (before.some((id) => !keep.has(id))) store.update((v) => (v.shown = Object.fromEntries(Object.entries(v.shown ?? {}).filter(([id]) => keep.has(id)))));
    const key = open.join("|");
    if (key === lastOpen) return;
    const shrank = before.some((id) => !keep.has(id));
    lastOpen = key;
    if (!shrank) return;
    publish({ t: "notify.open", ids: open });
    void pushClear();
  }, delay);
  clearTimer.unref?.();
}

async function pushClear() {
  const p = push();
  if (!p?.ready() || !store.value.tokens.length) return;
  // The list as it is when it goes out: an old one, sent late, would remove notices that came since.
  await Promise.all(store.value.tokens.map((t) => p.send(t.token, t.env, { body: () => clearPayload(openNotices()), type: "background", onAttempt: logPush("clear", t.name) })));
}

const stillValid = (ev: NotifyEvent) => {
  if (!ev.target.session || ev.kind === "item") return true;
  if (ev.kind === "plan") return eventHolds(ev.id);
  const s = sessionList().find((x) => x.id === ev.target.session);
  return !!s && sessionEvent(s, areaName)?.id === ev.id;
};

export const notifier = new Notifier({
  sent: store.value.sent,
  onSent: () => store.update(() => {}),
  isOpen: (ev) => openInFront(ev.target.session),
  stillValid,
  // Ruhezeiten: at night only Freigaben and failures (the rest waits in the Eingang and the badge).
  allow: (ev) => !quietNow() || loudAtNight(ev),
  agent: config().agent?.name ?? "Jeff",
  deliver: (n, evs) => {
    store.update((v) => ((v.shown ??= {})[n.id] = { events: evs.map((e) => e.id), at: Date.now() }));
    const need = badgeCount();
    publish({ t: "notify", notice: n, need });
    void pushAll(n, need);
  },
});

let badgeTimer: ReturnType<typeof setTimeout> | null = null;
/** The count changed (Alex did something on one device): the iPhone's badge follows, quietly. */
function badgeChanged() {
  if (badgeTimer) clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    const n = badgeCount();
    if (n !== lastBadge) void pushAll(null, n);
  }, 5_000);
  badgeTimer.unref?.();
}

/** A state older than this when Jeff first hears of it is not news (a T3 thread adopted late, a reconcile). */
const SESSION_FRESH_MS = 10 * 60_000;

export function onSession(s: SessionRecord, now = Date.now()) {
  const ev = sessionEvent(s, areaName, now);
  if (!ev) return;
  if (now - ev.at > SESSION_FRESH_MS) notifier.remember([ev.id]);
  else notifier.offer(ev);
}

/** The page's open Eingang items (not sessions). The first report ever only learns what is there. */
export function onItems(items: (ReportedItem & { since?: number })[], now = Date.now()) {
  const ids = items.map((i) => `item:${i.id}`);
  openItems = new Set(ids);
  checkOpen();
  if (!store.value.itemsSeen) {
    notifier.remember(ids);
    store.update((v) => (v.itemsSeen = true));
    return 0;
  }
  let n = 0;
  for (const it of items) {
    const id = `item:${it.id}`;
    // Still open: keep remembering it (an item open for longer than the dedupe week must not come back).
    if (notifier.sent[id]) {
      notifier.sent[id] = now;
      continue;
    }
    if (it.since && now - it.since > ITEM_FRESH_MS) {
      notifier.remember([id]);
      continue;
    }
    if (notifier.offer(itemEvent(it, areaName, now)) === "queued") n++;
  }
  store.update(() => {});
  return n;
}

export function setPresence(device: string, p: Omit<Presence, "at">, now = Date.now()) {
  const before = badgeCount(now);
  presence.set(device, { ...p, at: now });
  if (p.need != null && p.need !== before) badgeChanged();
}

export function startNotify() {
  // What is there at start is not news (states from before a restart were told then, or are old).
  notifier.remember(sessionList().map((s) => sessionEvent(s, areaName)?.id).filter((x): x is string => !!x));
  onPublish((e) => {
    if (e.t === "session.changed" && e.session) (onSession(e.session as SessionRecord), checkOpen());
  });
  // What happened while the server was down: drop what is over (the next notice or report tells the devices).
  checkOpen(30_000);
}

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

export function notifyRoutes() {
  route("POST", "/api/notify/presence", async (req) => {
    const b = await req.body();
    const device = str(b?.device, 80);
    if (!device) throw new HttpError(400, "device fehlt");
    setPresence(device, { fg: !!b.fg, session: str(b.session) || null, need: typeof b.need === "number" && b.need >= 0 ? Math.floor(b.need) : null });
    return { ok: true, badge: badgeCount() };
  });
  route("POST", "/api/notify/items", async (req) => {
    const b = await req.body();
    const list = Array.isArray(b?.items) ? b.items : [];
    const items = list
      .slice(0, 500)
      .filter((x: { id?: unknown }) => typeof x?.id === "string" && !String(x.id).startsWith("ses:"))
      .map((x: Record<string, unknown>) => ({ id: str(x.id, 300), title: str(x.title, 300), area: str(x.area, 80) || undefined, body: str(x.body, 300) || undefined, since: typeof x.since === "number" ? x.since : undefined }));
    return { ok: true, queued: onItems(items) };
  });
  /** The iPhone's APNs device token (hex). env: sandbox (debug builds) or production (TestFlight). */
  route("POST", "/api/push/register", async (req) => {
    const b = await req.body();
    const token = str(b?.token, 200).toLowerCase();
    if (!/^[0-9a-f]{32,200}$/.test(token)) throw new HttpError(400, "Ungültiges Token.");
    const env: ApnsEnv = b.env === "sandbox" ? "sandbox" : "production";
    const name = str(b.name, 80) || "iPhone";
    store.update((v) => (v.tokens = [...v.tokens.filter((t) => t.token !== token), { token, env, name, at: Date.now() }]));
    return { ok: true, push: !!push()?.ready() };
  });
  /** One test notice to the Mac app (the open Jeff windows show it, in front too): macOS asks for permission at an
   *  app's first notification. Nothing goes to the iPhone. Optional `session`: where a click leads. */
  route("POST", "/api/notify/test", async (req) => {
    const b = await req.body();
    const session = str(b?.session, 300) || undefined;
    const notice: Notice = { id: `test:${Date.now()}`, title: "Jeff Test", body: "Test-Mitteilung aus Jeff. So sehen Meldungen auf dem Mac aus.", target: session ? { session } : {}, kinds: ["done"], count: 1, level: "active", sound: true };
    publish({ t: "notify", notice, need: badgeCount(), test: true });
    return { ok: true, sent: notice.id };
  });
  /** Ruhezeiten (web: Aussehen → Mitteilungen, iPhone: Einstellungen). */
  route("GET", "/api/notify/settings", () => ({ quiet: store.value.quiet ?? QUIET_DEFAULT, quietNow: quietNow() }));
  route("POST", "/api/notify/settings", async (req) => {
    const b = await req.body();
    const q = quietPatch(store.value.quiet ?? QUIET_DEFAULT, (b?.quiet ?? {}) as Record<string, unknown>);
    store.update((v) => (v.quiet = q));
    publish({ t: "notify.settings", quiet: q });
    return { quiet: q, quietNow: quietNow() };
  });
  /** The notices still open: a device removes every notice of Jeff's that is not in this list. */
  route("GET", "/api/notify/open", () => ({ ids: openNotices() }));
  route("GET", "/api/notify/status", () => ({
    push: !!push()?.ready(),
    configured: !!apnsConfig(),
    tokens: store.value.tokens.map((t) => ({ name: t.name, env: t.env, at: t.at })),
    badge: badgeCount(),
    presence: Object.fromEntries([...presence].map(([k, p]) => [k, { fg: p.fg, session: p.session, need: p.need, at: p.at }])),
  }));
}
