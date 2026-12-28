// Test page for Jeff's Buzz view (web/test/buzz.browser.test.ts drives it headless, never a window on screen):
// the real collapsed rail and the real BuzzPage on the real stylesheets, with INVENTED data only (no real
// people, channels or messages: the repo is public). The server is played by a fetch stub; sidebar writes are
// applied by a small stand-in here and recorded in window.__posts, so a test can check exactly what Jeff
// would send to Buzz. Nothing leaves the page. Query: ?dark=1, ?state=offline|error|empty|pending|nokey.
import { useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/composer.css";
import "../../src/ui/views/views.css";
import "../../src/ui/comms/comms.css";
import "../../src/ui/comms/buzz.css";
import "../../src/ui/scroll.css";
import { Rail } from "../../src/ui/Rail.tsx";
import { BuzzPage } from "../../src/ui/comms/Buzz.tsx";
import { Tooltips } from "../../src/ui/ui.tsx";

const Q = new URLSearchParams(location.search);
const STATE = Q.get("state") ?? "";
const W = window as unknown as Record<string, any>;
const NOW = Math.floor(Date.now() / 1000);
const H = 3600;
const ME = "a".repeat(64);
const hex = (n: number) => n.toString(16).padStart(64, "0");

// ---------------------------------------------------------------- invented community
// Invented faces: a coloured disc with a simple figure, drawn here (no photos of anyone).
const PIC = (bg: string, fg: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/><circle cx="32" cy="25" r="11" fill="${fg}"/><path d="M12 60c2-13 10-20 20-20s18 7 20 20z" fill="${fg}"/></svg>`);
const people: Record<string, { name: string; bot: boolean; picture?: string; status?: { emoji: string; text: string }; tz?: string; about?: string; presence?: "online" | "away" }> = {
  [ME]: { name: "Alex", bot: false, picture: PIC("#c7d2fe", "#4338ca") },
  [hex(1)]: { name: "Mara", bot: false, picture: PIC("#fde68a", "#b45309"), presence: "online", tz: "America/New_York", about: "Vertrieb Nord, meist unterwegs. Termine bitte über den Kalender." },
  [hex(2)]: { name: "Tomás", bot: false, picture: PIC("#bbf7d0", "#15803d"), status: { emoji: "☕", text: "Kurz Pause" }, presence: "away" },
  [hex(3)]: { name: "Kira", bot: true, picture: PIC("#e9d5ff", "#7e22ce") },
  [hex(4)]: { name: "Jonas", bot: false, picture: PIC("#fecaca", "#b91c1c") },
  [hex(5)]: { name: "Rhea", bot: false, picture: PIC("#bae6fd", "#0369a1") },
  // in the community, not in #allgemein (the composer's "not in this channel")
  [hex(6)]: { name: "Lena", bot: false, picture: PIC("#fbcfe8", "#be185d") },
};
const NAMES = ["allgemein", "ankündigungen", "agenten", "agent-meldungen", "design", "entwicklung", "fehler", "feedback", "kunden-nord", "kunden-süd", "marketing", "planung", "produkt", "projekt-falke", "recht", "support", "team-intern", "termine", "vertrieb", "wissen", "zahlen", "release-notes"];
const unread: Record<string, number> = { "agent-meldungen": 5, agenten: 9, "kunden-nord": 3, design: 1, marketing: 38 };
// ?waits=1: more unread than a card shows, some of it waiting on Alex (mentions), for "N weitere ungelesen"
const WAITS = new URLSearchParams(location.search).has("waits") ? ["entwicklung", "fehler", "feedback", "planung", "produkt", "recht", "support", "vertrieb", "wissen"] : [];
for (const n of WAITS) unread[n] = 1;
const chans = [
  ...NAMES.map((n, i) => ({ id: `ch-${n}`, name: n, dm: false, priv: false, member: true, lastAt: NOW - i * 5000, area: null, unread: unread[n] ?? 0, needs: ["recht", "support", "wissen"].includes(n) && WAITS.includes(n), ...(n === "allgemein" ? { about: "Alles, was alle angeht: Termine, Stände, Fragen in die Runde.", members: [ME, ...Object.keys(people).filter((k) => k !== ME && k !== hex(6))] } : {}) })),
  { id: hex(101), name: "Mara", dm: true, priv: true, member: true, members: [ME, hex(1)], lastAt: NOW - 600, area: null, unread: 2 },
  { id: hex(102), name: "Tomás", dm: true, priv: true, member: true, lastAt: NOW - 90000, area: null, unread: 0 },
  { id: hex(103), name: "Kira", dm: true, priv: true, member: true, lastAt: NOW - 400000, area: null, unread: 0 },
  { id: hex(104), name: "Jonas, Mara", dm: true, priv: true, member: true, lastAt: NOW - 30000, area: null, unread: 0 },
  // Open channels Alex is not in (Kanäle durchsuchen, Beitreten).
  { id: "ch-einkauf", name: "einkauf", dm: false, priv: false, member: false, about: "Bestellungen und Lieferanten", members: [hex(1), hex(4)], lastAt: NOW - 800000, area: null, unread: 0 },
  { id: "ch-veranstaltungen", name: "veranstaltungen", dm: false, priv: false, member: false, members: [hex(2)], lastAt: NOW - 900000, area: null, unread: 0 },
] as any[];
let mid = 0;
const msg = (pk: string, ch: string, at: number, text: string, o: Partial<{ replies: number; reactions: Record<string, string[]>; root: string; mentions: string[]; repliers: string[]; replierCount: number; threadUnread: boolean }> = {}) => ({
  id: hex(1000 + ++mid),
  ch,
  pubkey: pk,
  at,
  text,
  root: o.root ?? null,
  mentions: o.mentions ?? [],
  repliers: o.repliers,
  replierCount: o.replierCount ?? o.repliers?.length,
  threadUnread: o.threadUnread,
  picture: people[pk].picture,
  from: people[pk].name,
  bot: people[pk].bot,
  mine: pk === ME,
  jeff: false,
  reactions: o.reactions ?? {},
  replies: o.replies ?? 0,
});
const LONG = `**Wochenstand**\n\n- **Formulare – live:** Neue Felder für Rückfragen sind freigeschaltet, die Hilfe-Texte folgen.\n- **Export – in Arbeit:** Der CSV-Export kann jetzt Filter mitnehmen. Noch offen: große Listen.\n- **Kalender – geplant:** Termine sollen sich direkt aus einer Nachricht anlegen lassen.\n\n— Kira (Agentin)`;
const CH = "ch-allgemein";
const SEL = Q.get("ch") ? `ch-${Q.get("ch")}` : CH;
const MEDIA = (n: number, ext: string) => `https://relay.example.test/media/${n.toString(16).padStart(64, "0")}.${ext}`;
// The three messages of Buzz's reference shot (nachrichten-buzz-original.png), with invented people and links.
const TERMINE = "ch-termine";
const termine = [
  msg(hex(1), TERMINE, NOW - 3 * H, "@Rhea bitte https://teams.microsoft.com/l/meetup-join/19%3Ameeting_Zk3NjQ0ZTEtYmI4Ny00%40thread.v2/0?context=7a3f beitreten", { mentions: [hex(5)], reactions: { "👀": [hex(2)] }, replies: 4, repliers: [hex(5), hex(1)] }),
  msg(hex(2), TERMINE, NOW - 3 * H + 540, "https://us02web.zoom.us/j/81234567890?pwd=aBcDeFgHiJkLmNoPqRsTuVwXyZ01.1 @Rhea komm rein da", { mentions: [hex(5)], reactions: { "👀": [hex(1)] }, replies: 1, repliers: [hex(5)] }),
  msg(hex(4), TERMINE, NOW - 2 * H, "https://meet.google.com/abc-defg-hij?authuser=0 @Rhea komm rein", { mentions: [hex(5)], reactions: { "👀": [hex(1)] }, replies: 1, repliers: [hex(5)], threadUnread: true }),
];
const history = [
  msg(hex(1), CH, NOW - 2 * 86400 - 5 * H, "Hallo zusammen, ein kurzer Stand zur Woche wäre gut, mit Ausblick auf die nächste.", { replies: 2, reactions: { "👀": [hex(2)] } }),
  msg(hex(2), CH, NOW - 2 * 86400 - 5 * H + 40, "Ich schreibe heute Abend etwas zusammen."),
  msg(hex(2), CH, NOW - 2 * 86400 - 5 * H + 100, "Mit Zahlen aus dem Export."),
  msg(ME, CH, NOW - 86400 - 3 * H, "Danke, passt. Bitte auch die offenen Punkte vom Kalender."),
  msg(hex(1), CH, NOW - 86400 - 2 * H, "Kann man das alte Formular abschalten? Ja, oder?", { replies: 1 }),
  msg(hex(3), CH, NOW - 3 * H, LONG, { reactions: { "👍": [ME, hex(1)], "✅": [hex(2)] } }),
  msg(ME, CH, NOW - 2 * H, "Sieht gut aus."),
  msg(ME, CH, NOW - 2 * H + 30, "Den Export schaue ich mir morgen an."),
  msg(hex(1), CH, NOW - H, "@Alex kannst du kurz auf den Entwurf schauen? @Jonas hat ihn gebaut.", { mentions: [ME, hex(4)], reactions: { "👍": [ME, hex(2)], "🎉": [hex(2), hex(3), hex(4)], "👀": [hex(4)] }, replies: 6, repliers: [hex(4), ME, hex(2), hex(3)], replierCount: 5 }),
  msg(hex(4), CH, NOW - H + 120, `Hier der Entwurf:\n\n![entwurf.png](${MEDIA(7001, "png")})`),
  msg(hex(4), CH, NOW - H + 150, `Und das Angebot dazu: [angebot-nordstern.pdf](${MEDIA(7002, "pdf")})`),
  msg(ME, CH, NOW - H + 600, "Passt, danke! Mehr dazu unter https://www.example-handbuch.de/kapitel/export-und-filter-in-der-praxis#abschnitt-3", { reactions: { "🙏": [hex(4)] } }),
];
// ?state=acts: one pinned message and one forwarded copy (Buzz "buzz:forward"), for the pin and forward views.
const pinned = new Set<string>();
// Saved in Buzz ("Merken"): one plainly, one with a due time.
const saved = new Map<string, "saved" | "dated">();
if (STATE === "acts") {
  pinned.add(history[5].id);
  saved.set(history[3].id, "saved");
  saved.set(history[6].id, "dated");
  history.push(msg(hex(3), CH, NOW - 30 * 60, "Mehr dazu in [\\#kunden-nord](buzz://channel/ch-kunden-nord) und [\\#geheim](buzz://channel/ch-unbekannt)."));
  history.push(
    Object.assign(msg(hex(2), CH, NOW - 20 * 60, "Das solltet ihr sehen, betrifft den Export."), {
      forward: { id: hex(4242), ch: "ch-kunden-nord", author: hex(1), name: "Mara", at: NOW - 5 * H, text: "Der Kunde fragt, ob der **Export** auch die Filter mitnimmt.\nBis Freitag wäre gut.", picture: people[hex(1)].picture, chName: "kunden-nord", chDm: false },
    }),
  );
}
// ?state=kinds: an agent's long details message, a diff, a reply also sent to the channel, a message link and a
// community emoji (in text and as a reaction).
const EMO = MEDIA(7300, "png");
if (STATE === "kinds") {
  history.push(
    Object.assign(msg(hex(3), CH, NOW - 50 * 60, "**Export-Lauf: Bericht**\n\nAlle 1.204 Zeilen sind durch, keine Fehler. Die Filter aus der Liste wurden übernommen.\n\n- Dauer: 42 Sekunden\n- Größte Datei: 3,4 MB\n- Zeilen pro Sekunde: 28\n\nAuffällig war nur, dass zwei Kunden doppelt angelegt sind. Ich habe sie markiert, aber nichts gelöscht.\n\nNächster Lauf: morgen 6:00."), { audience: "details", kind: 40002 }),
    Object.assign(msg(hex(3), CH, NOW - 45 * 60, "@@ -1,4 +1,4 @@\n export const LIMIT = 200;\n-export const PAGE = 40;\n+export const PAGE = 80;\n export const WAIT = 5;"), { kind: 40008, diff: { file: "web/src/lib/export.ts", commit: "4f2a9c1e", description: "Seiten im Export verdoppeln" } }),
    Object.assign(msg(hex(2), CH, NOW - 40 * 60, "Gute Idee, machen wir so :party_bee:"), { root: history[0].id, broadcast: true, emoji: { party_bee: EMO } }),
    msg(hex(1), CH, NOW - 35 * 60, `Siehe [die Nachricht von Mara](https://relay.example.test/open/message?channel=ch-allgemein&id=${history[8].id})`, { reactions: { ":party_bee:": [hex(2), hex(4)] } }),
  );
}
// Composer block: a message that names someone without notifying them (Buzz "@.", ["mention", pk]).
if (STATE === "kinds") history.push(Object.assign(msg(hex(2), CH, NOW - 30 * 60, "Danke! @Rhea zur Info."), { refs: [hex(5)] }));
// Thread titles (Buzz ["thread-title", "1"]): one line each in the channel, the work in the thread.
if (STATE === "kinds" || STATE === "titles")
  history.push(
    Object.assign(msg(hex(3), CH, NOW - 20 * 60, "Release 2.4 vorbereiten", { replies: 3, repliers: [hex(3), hex(1)], threadUnread: true }), { title: "original" }),
    Object.assign(msg(hex(3), CH, NOW - 19 * 60, "**Export:** große Listen prüfen", { replies: 1, repliers: [hex(3)] }), { title: "original" }),
  );
// ?state=media: five pictures in one message (masonry, "+N"), a voice note and an archive (file cards).
if (STATE === "media") {
  const dims = ["1600x1200", "1200x1600", "1920x1080", "1200x1200", "1600x900"];
  const pics = dims.map((_, i) => MEDIA(7100 + i, "jpg"));
  history.push(
    Object.assign(msg(hex(5), CH, NOW - 30 * 60, `Fotos vom Termin:\n\n${pics.map((u, i) => `![foto-${i + 1}.jpg](<${u}>)`).join("\n")}`), {
      files: pics.map((url, i) => ({ url, dim: dims[i], m: "image/jpeg", size: 240_000 + i * 1000, name: `foto-${i + 1}.jpg` })),
    }),
    Object.assign(msg(hex(2), CH, NOW - 20 * 60, `Kurz gesprochen: [notiz.m4a](<${MEDIA(7200, "m4a")}>) und das Archiv [unterlagen.zip](<${MEDIA(7201, "zip")}>)`), {
      files: [{ url: MEDIA(7201, "zip"), m: "application/zip", size: 3_400_000, name: "unterlagen.zip" }],
    }),
  );
}
// ?state=long: a long channel (1500 invented messages) for the typing and scrolling measure.
if (STATE === "long") {
  const who = [hex(1), hex(2), hex(3), ME];
  const lines = ["Kurzer Stand von mir.", "Passt, danke.", LONG, "Kann jemand drüberschauen? Es geht um den Export und die Filter, die dort noch fehlen.", "👍"];
  history.unshift(...Array.from({ length: 1500 }, (_, i) => msg(who[i % 4], CH, NOW - 30 * 86400 + i * 1500, lines[(i * 7) % 5], i % 11 === 0 ? { reactions: { "👍": [hex(2)] } } : {})));
}
let held = 300;
const replies: Record<string, ReturnType<typeof msg>[]> = {
  [history[4].id]: [msg(ME, CH, NOW - 86400 - 2 * H + 300, "Ja bitte", { root: history[4].id })],
  [history[0].id]: [msg(hex(2), CH, NOW - 2 * 86400, "Kommt heute Abend.", { root: history[0].id }), msg(ME, CH, NOW - 2 * 86400 + 60, "👍", { root: history[0].id })],
};

// Activity (server/buzz/activity.ts): a DM, mentions (one from an agent), a followed thread, reactions to Alex.
const who = (k: string) => ({ pubkey: k, name: people[k].name, picture: people[k].picture, bot: people[k].bot });
const kiraMention = msg(hex(3), "ch-agenten", NOW - 40 * 60, "@Alex der Export-Lauf ist durch: 1.204 Zeilen, keine Fehler.", { mentions: [ME] });
const maraDm = [msg(hex(1), hex(101), NOW - 700, "Hast du kurz Zeit?"), msg(hex(1), hex(101), NOW - 600, "Es geht um den Export.")];
const activity: any[] = STATE === "noact" ? [] : [
  { key: "dm:" + hex(101), kind: "dm", community: "demo", ch: hex(101), channel: "Mara", dm: true, at: NOW - 600, root: null, unread: true, more: 1, others: [], msg: maraDm[1] },
  { key: "mention:" + kiraMention.id, kind: "mention", community: "demo", ch: "ch-agenten", channel: "agenten", dm: false, at: kiraMention.at, root: null, unread: true, more: 0, others: [], msg: kiraMention, following: false },
  { key: "reaction:" + history[11].id + ":person:" + hex(4), kind: "reaction", community: "demo", ch: CH, channel: "allgemein", dm: false, at: NOW - H + 900, root: null, unread: false, more: 0, others: [], msg: history[11], emoji: ["🙏"], by: [who(hex(4))] },
  { key: "mention:" + history[8].id, kind: "mention", community: "demo", ch: CH, channel: "allgemein", dm: false, at: history[8].at, root: null, unread: true, more: 0, others: [], msg: history[8], following: true },
  { key: "reaction:" + history[6].id + ":emoji:👍", kind: "reaction", community: "demo", ch: CH, channel: "allgemein", dm: false, at: NOW - 2 * H + 400, root: null, unread: false, more: 0, others: [], msg: history[6], emoji: ["👍"], by: [who(hex(1)), who(hex(2))] },
  { key: "thread:" + history[0].id, kind: "thread", community: "demo", ch: CH, channel: "allgemein", dm: false, at: NOW - 2 * 86400, root: history[0].id, unread: false, more: 0, others: [], msg: replies[history[0].id][0], following: true },
];
W.__activity = activity;

// Saved (server/buzz saved items, Buzz's Saved page): due now, later with a note, a DM, undated, done, dismissed.
const sv = (id: number, m: ReturnType<typeof msg>, o: Record<string, unknown>, ch: { id: string; name: string; dm?: boolean }) => ({
  id: id.toString(16).padStart(32, "0"), community: "demo", status: "pending", createdAt: NOW - 3 * H, target: { eventId: m.id, channelId: m.ch, preview: m.text.slice(0, 320), authorPubkey: m.pubkey }, msg: m, ch, author: who(m.pubkey), ...o,
});
const savedItems: any[] = STATE === "nosaved" ? [] : [
  sv(1, history[8], { label: "to-do", notBefore: NOW - 20 * 60 }, { id: CH, name: "allgemein" }),
  sv(2, kiraMention, { label: "follow-up", notBefore: NOW + 3 * H, note: "Zahlen mit Mara abgleichen, bevor der Bericht rausgeht." }, { id: "ch-agenten", name: "agenten" }),
  sv(3, maraDm[0], { createdAt: NOW - 600 }, { id: hex(101), name: "Mara", dm: true }),
  sv(4, history[11], { label: "keep", createdAt: NOW - 86400 }, { id: CH, name: "allgemein" }),
  sv(5, history[4], { status: "done", label: "to-do", createdAt: NOW - 2 * H }, { id: CH, name: "allgemein" }),
  sv(6, history[0], { status: "cancelled", createdAt: NOW - 86400 - 3 * H }, { id: CH, name: "allgemein" }),
];
W.__saved = savedItems;

// ---------------------------------------------------------------- sidebar records (stand-in for the server)
let sidebar: any = {
  prefs: {
    sections: [
      { id: "w-kunden", name: "Kunden", icon: "🏠", order: 0 },
      { id: "w-intern", name: "Intern", order: 1 },
    ],
    assignments: { "ch-kunden-nord": "w-kunden", "ch-kunden-süd": "w-kunden", "ch-team-intern": "w-intern", "ch-zahlen": "w-intern" },
    sectionOrder: ["pages", "solo", "starred", "group:w-kunden", "group:w-intern", "channels", "dms"],
    starred: ["ch-allgemein", hex(101)],
    muted: ["ch-release-notes"],
    sort: { dms: "recent" },
    filters: {},
    activeWindowSeconds: {},
  },
  error: null,
  writable: true,
  pending: false,
  loaded: true,
  cardOrder: ["pages", "solo", "starred", "group:w-kunden", "group:w-intern", "channels", "dms"],
};
if (STATE === "error") sidebar = { ...sidebar, prefs: null, writable: false, error: "Die Ordnung aus Buzz ist nicht lesbar. Jeff zeigt die Kanäle ohne Gruppen und ändert an der Ordnung nichts.", cardOrder: [] };
if (STATE === "pending") sidebar = { ...sidebar, writable: false, pending: true };
const posts: any[] = (W.__posts = []);
function apply(op: any) {
  const p = structuredClone(sidebar.prefs);
  const order = () => (p.sectionOrder = sidebar.cardOrder);
  switch (op.op) {
    case "move":
      if (op.createSection) p.sections.push({ ...op.createSection, order: p.sections.length }), (sidebar.cardOrder = [...sidebar.cardOrder.slice(0, -2), `group:${op.createSection.id}`, ...sidebar.cardOrder.slice(-2)]);
      if (op.starred) p.starred = [...new Set([...p.starred, op.channelId])];
      else {
        p.starred = p.starred.filter((x: string) => x !== op.channelId);
        const s = op.createSection?.id ?? op.sectionId;
        if (s) p.assignments[op.channelId] = s;
        else delete p.assignments[op.channelId];
      }
      break;
    case "create":
      p.sections.push({ id: op.id, name: op.name, order: p.sections.length });
      sidebar.cardOrder = [...sidebar.cardOrder.slice(0, -2), `group:${op.id}`, ...sidebar.cardOrder.slice(-2)];
      break;
    case "remove":
      p.sections = p.sections.filter((s: any) => s.id !== op.sectionId);
      for (const [k, v] of Object.entries(p.assignments)) if (v === op.sectionId) delete p.assignments[k];
      sidebar.cardOrder = sidebar.cardOrder.filter((k: string) => k !== `group:${op.sectionId}`);
      break;
    case "rename":
      p.sections = p.sections.map((s: any) => (s.id === op.sectionId ? { ...s, ...(op.name ? { name: op.name } : {}), ...(op.icon !== undefined ? { icon: op.icon ?? undefined } : {}) } : s));
      break;
    case "order":
      sidebar.cardOrder = op.keys;
      break;
    case "mute":
      p.muted = op.muted ? [...p.muted, op.channelId] : p.muted.filter((x: string) => x !== op.channelId);
      break;
    case "sort":
      p.sort = { ...p.sort, [op.group]: op.mode };
      break;
    case "filter":
      p.filters = { ...p.filters, [op.group]: op.mode };
      if (op.activeWindowSeconds) p.activeWindowSeconds = { ...p.activeWindowSeconds, [op.group]: op.activeWindowSeconds };
      break;
    case "adoptStars":
      p.starred = [...new Set([...p.starred, ...op.channelIds])];
  }
  order();
  sidebar = { ...sidebar, prefs: p };
  return sidebar;
}

// ---------------------------------------------------------------- the server stub
const status = {
  keyMissing: STATE === "nokey",
  communities: STATE === "nokey" ? [] : [{ id: "demo", label: "Demo", online: STATE !== "offline", loaded: true, pins: STATE !== "nopins", groups: true, error: null, me: hex(9), user: ME, userName: "Alex" }],
};
const canvases: Record<string, { id: string; content: string; at: number; by: string; unapproved?: boolean }[]> = {
  "ch-allgemein": [
    { id: hex(801), content: "# Jahresplan\n\nWas wir dieses Jahr vorhaben.\n\n## Termine\n\n- **Klausur** im Jänner\n- Messe im März\n\n## Zuständig\n\n| Thema | Wer |\n| --- | --- |\n| Kunden Nord | Jonas |", at: Math.floor(Date.now() / 1000) - 86400 * 9, by: "Jonas" },
    { id: hex(802), content: "# Jahresplan\n\nWas wir dieses Jahr vorhaben, in einer Zeile pro Thema.\n\n## Termine\n\n- **Klausur** am 14. Jänner\n- Messe im März, Stand 12\n\n## Zuständig\n\n| Thema | Wer |\n| --- | --- |\n| Kunden Nord | Jonas |\n| Zahlen | Mara |\n\n> Änderungen bitte direkt im Canvas.", at: Math.floor(Date.now() / 1000) - 86400 * 3, by: "Mara" },
  ],
};
const answer = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
W.fetch = async (input: RequestInfo, init?: RequestInit) => {
  const u = new URL(String(input), location.href);
  const p = decodeURIComponent(u.pathname);
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  if (method !== "GET") posts.push({ path: p, body });
  if (p === "/api/buzz/status") return answer(status);
  if (p === "/api/buzz/channels") return answer(STATE === "empty" ? [] : [{ community: "demo", label: "Demo", channels: chans }]);
  if (p === "/api/buzz/demo/people") return answer(people);
  // Alex's status: the stand-in keeps it and says "buzz.people", as the server does.
  if (p === "/api/buzz/demo/status") {
    const { status: _, ...rest } = people[ME];
    people[ME] = body.text || body.emoji ? { ...rest, status: { emoji: body.emoji, text: body.text } } : rest;
    setTimeout(() => W.__live?.({ t: "buzz.people", community: "demo" }), 10);
    return answer({ ok: true });
  }
  // A status changed on another device: the server says "buzz.people" and the views read the people again.
  if (p === "/api/buzz/demo/__status") {
    people[hex(2)] = { ...people[hex(2)], status: { emoji: "🏖️", text: "Urlaub bis Montag" } };
    setTimeout(() => W.__live?.({ t: "buzz.people", community: "demo" }), 10);
    return answer({ ok: true });
  }
  if (p === "/api/buzz/demo/emoji") return answer({ emoji: [{ code: "party_bee", url: EMO }, { code: "jeff_ok", url: MEDIA(7301, "png") }] });
  if (p === "/api/buzz/activity") return answer({ items: activity });
  if (p === "/api/buzz/saved") return answer({ items: savedItems });
  if (p === "/api/buzz/demo/saved/change") {
    const it = savedItems.find((x) => x.id === body.id);
    if (!it) return answer({ error: "Gespeichert: diesen Eintrag gibt es nicht mehr." }, 404);
    if (body.status) (it.status = body.status), (it.createdAt = Math.floor(Date.now() / 1000));
    if (body.notBefore === null || it.status !== "pending") delete it.notBefore;
    else if (body.notBefore) (it.notBefore = body.notBefore), (it.status = "pending");
    if (body.label === null) delete it.label;
    else if (body.label) it.label = body.label;
    if (typeof body.note === "string") body.note.trim() ? (it.note = body.note.trim()) : delete it.note;
    setTimeout(() => W.__live?.({ t: "buzz.saved", community: "demo" }), 10);
    return answer({ ok: true });
  }
  if (p === "/api/buzz/demo/saved/delete") {
    for (const id of body.ids) savedItems.splice(savedItems.findIndex((x) => x.id === id), 1);
    setTimeout(() => W.__live?.({ t: "buzz.saved", community: "demo" }), 10);
    return answer({ deleted: body.ids, kept: [] });
  }
  if (p === "/api/buzz/demo/follow") {
    for (const it of activity) if ((it.root ?? it.msg.id) === body.id) it.following = body.on;
    return answer({ root: body.id, followed: body.on, synced: true });
  }
  // Channels and DMs (server/buzz/channels.ts) as the relay would leave them.
  const live = () => W.__live?.({ t: "buzz.channels", community: "demo" });
  if (p === "/api/buzz/demo/channels" && method === "POST") {
    const id = "ch-" + body.name;
    chans.push({ id, name: body.name, dm: false, priv: body.priv, member: true, members: [ME], about: body.about || undefined, role: "owner", lastAt: NOW, area: null, unread: 0 });
    return answer({ id });
  }
  let cm = p.match(/^\/api\/buzz\/demo\/channel\/([^/]+)\/(join|leave|archive|unarchive)$/);
  if (cm && method === "POST") {
    const x = chans.find((c) => c.id === cm![1])!;
    if (cm[2] === "join") (x.member = true), (x.members = [...(x.members ?? []), ME]);
    if (cm[2] === "leave") (x.member = false), (x.members = (x.members ?? []).filter((k: string) => k !== ME));
    if (cm[2] === "archive") x.archived = true;
    if (cm[2] === "unarchive") delete x.archived;
    setTimeout(live, 10);
    return answer({ ok: true });
  }
  cm = p.match(/^\/api\/buzz\/demo\/details\/(.+)$/);
  if (cm) {
    const x = chans.find((c) => c.id === cm![1])!;
    if (method === "POST") return (Object.assign(x, { name: body.name, about: body.about }), setTimeout(live, 10), answer({ ok: true }));
    const role = x.id === CH || x.role === "owner" ? "owner" : x.member ? "member" : null;
    return answer({ id: x.id, name: x.name, about: x.about ?? "", dm: x.dm, priv: x.priv, archived: !!x.archived, created: Math.floor(Date.now() / 1000) - 86400 * 200, members: x.members ?? [ME], role, canEdit: role === "owner" && !x.archived, canArchive: role === "owner", canLeave: !!x.member && role !== "owner" });
  }
  if (p === "/api/buzz/demo/dm" && method === "POST") {
    const ids: string[] = body.people;
    const id = "dm-" + ids.join("-").slice(0, 12);
    if (!chans.some((c) => c.id === id)) chans.push({ id, name: ids.map((k) => people[k]?.name).join(", "), dm: true, priv: true, member: true, members: [ME, ...ids], lastAt: NOW, area: null, unread: 0 });
    return answer({ id });
  }
  if (p === "/api/buzz/demo/open-channels") return answer({ channels: chans.filter((c) => !c.dm && !c.priv && !c.member && !c.archived).map((c) => ({ id: c.id, name: c.name, about: c.about, members: c.members?.length ?? 0 })) });
  if (p === "/api/buzz/demo/directory") {
    const q = (u.searchParams.get("q") ?? "").toLowerCase();
    return answer({ people: Object.entries(people).filter(([k, x]) => k !== ME && (!q || x.name.toLowerCase().startsWith(q))).map(([pubkey, x]) => ({ pubkey, name: x.name, picture: x.picture, bot: x.bot })) });
  }
  if (p === "/api/buzz/preview") {
    const link = u.searchParams.get("u") ?? "";
    const tile = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="8" fill="#fef3c7"/><rect x="8" y="12" width="17" height="16" rx="3" fill="#f59e0b"/><path d="M25 17l8-5v16l-8-5z" fill="#10b981"/></svg>`);
    return answer({ preview: link.startsWith("https://meet.google.com/") ? { url: link, domain: "meet.google.com", title: "Meet", image: tile } : link.includes("example-handbuch") ? { url: link, domain: "example-handbuch.de", title: "Export und Filter in der Praxis", siteName: "Handbuch" } : null });
  }
  if (p === "/api/buzz/demo/sidebar") return method === "GET" ? answer(sidebar) : answer(apply(body));
  let m = p.match(/^\/api\/buzz\/demo\/channel\/(.+)$/);
  if (m) {
    const channel = chans.find((c) => c.id === m![1]);
    const all = m[1] === "ch-allgemein" ? (STATE === "long" ? history.slice(-held) : history) : m[1] === TERMINE ? termine : m[1] === hex(101) ? maraDm : m[1] === "ch-agenten" ? [msg(hex(4), m[1], NOW - 5000, "Neu in #agenten: ein Beispiel."), kiraMention] : [msg(hex(4), m[1], NOW - 5000, `Neu in #${channel?.name}: ein Beispiel.`)];
    const limit = Number(u.searchParams.get("limit") ?? 80);
    const messages = all.slice(-limit);
    // ?state=long: "Neu" begins three messages before the end
    const newFrom = STATE === "long" && m[1] === "ch-allgemein" ? history.at(-3)!.id : null;
    return answer({ channel, messages: messages.map((x: any) => ({ ...x, ...(pinned.has(x.id) ? { pinned: true } : {}), ...(saved.has(x.id) ? { saved: saved.get(x.id) } : {}) })), newFrom, total: all.length, pins: STATE === "nopins" ? null : [...pinned].filter((id) => all.some((x: any) => x.id === id)).length, threads: [] });
  }
  // Message actions: recorded in __posts like every write; pins change the stand-in list at once.
  if (p === "/api/buzz/demo/pin") {
    if (body.on) pinned.add(body.id);
    else pinned.delete(body.id);
    return answer({ ok: true });
  }
  // Merken: the stand-in list changes and the message comes back live, as the server pushes it.
  // Search: the words in the stand-in history (from:Name by name); each query is kept in window.__searches.
  if (p === "/api/buzz/demo/search") {
    const q = u.searchParams.get("q") ?? "";
    (W.__searches ??= []).push(q);
    const from = /(?:^|\s)from:(\S+)/i.exec(q)?.[1]?.replace(/^@/, "").toLowerCase();
    const words = q.replace(/(?:^|\s)\w+:\S+/g, " ").toLowerCase().split(/\s+/).filter(Boolean);
    const hits = history.filter((x) => (!from || (people[x.pubkey]?.name ?? "").toLowerCase().startsWith(from)) && words.every((w) => x.text.toLowerCase().includes(w)) && (words.length || from));
    return answer({ ambiguous: null, messages: hits.slice().reverse().map((x) => ({ ...x, chName: "allgemein", chDm: false })) });
  }
  // Canvas: "allgemein" has two saved versions (Jonas's older one, Mara's current), every other channel none.
  // Saving checks the version the draft began from like the server; ?state=canvasconflict: someone saved meanwhile.
  m = p.match(/^\/api\/buzz\/demo\/canvas(-history)?\/(.+)$/);
  if (m) {
    const vs = (canvases[m[2]] ??= []);
    if (m[1]) return answer({ versions: vs.slice().reverse() });
    const head = vs.at(-1);
    if (method === "POST") {
      if (STATE === "canvasconflict" || (head?.id ?? null) !== body.expected) return answer({ error: "Der Canvas wurde inzwischen geändert. Dein Entwurf bleibt; übernimm, was du behalten willst, und lade dann neu." }, 409);
      const v = { id: hex(900 + vs.length), content: body.content, at: Math.floor(Date.now() / 1000), by: "Du", ...(body.restoreFrom && vs.find((x) => x.id === body.restoreFrom)?.by !== "Du" ? { unapproved: true } : {}) };
      vs.push(v);
      return answer({ id: v.id, at: v.at });
    }
    return answer({ canvas: head ? { id: head.id, content: head.content, at: head.at, by: head.by, canWrite: STATE !== "canvasro" } : { id: null, content: "", at: 0, by: "", canWrite: STATE !== "canvasro" } });
  }
  if (p === "/api/buzz/demo/save") {
    if (body.on) saved.set(body.id, "saved");
    else saved.delete(body.id);
    const x = history.find((h) => h.id === body.id);
    if (x) setTimeout(() => W.__live?.({ t: "buzz.msg", community: "demo", msg: { ...x, saved: saved.get(body.id) } }), 30);
    return answer({ ok: true });
  }
  m = p.match(/^\/api\/buzz\/demo\/pins\/(.+)$/);
  if (m) return answer({ messages: history.filter((x) => pinned.has(x.id)) });
  if (p === "/api/buzz/demo/unread" || p === "/api/buzz/demo/forward" || p === "/api/buzz/demo/typing") return answer({ ok: true });
  // Buzz's relay holds older history than Jeff's server: in ?state=long the server starts with the newest 300, each
  // /more brings 300 older ones (window.__more counts the calls).
  if (p === "/api/buzz/demo/more") {
    const before = held;
    held = Math.min(history.length, held + 300);
    W.__more = (W.__more ?? 0) + 1;
    return answer({ added: held - before });
  }
  m = p.match(/^\/api\/buzz\/demo\/thread\/(.+)$/);
  if (m) {
    const root = history.find((x) => x.id === m![1]);
    return answer({ channel: chans[0], messages: root ? [root, ...(replies[root.id] ?? [])] : [] });
  }
  // Sends that hang (window.__hold = true) until the test lets them all fail with window.__fail().
  if (p === "/api/buzz/demo/send" && W.__hold) return new Promise<Response>((done) => {
    const before = W.__fail;
    W.__fail = () => (before?.(), done(answer({ error: "Relay nicht erreichbar" }, 502)));
  });
  // "Jeff fragen": played by the test page, window.__answer is what Jeff says next (never a real question).
  // The chats live beside the page, as the server's and Hermes' do (?keep=1 is a reload).
  if (p.startsWith("/api/ask")) {
    const A = JSON.parse(localStorage.getItem("test.asks") ?? "[]") as any[];
    const put = () => localStorage.setItem("test.asks", JSON.stringify(A));
    if (p === "/api/ask") {
      let c = A.find((x) => x.chat === body.chat);
      if (c?.gone) return answer({ error: "Hermes hat diesen Chat nicht mehr. Mit „Neu“ fängst du einen neuen an." }, 410);
      if (!c) A.push((c = { chat: `ask-${A.length + 1}`, place: body.place, focus: body.focus ?? null, title: `${body.where}: ${body.label || body.text}`, turns: [] }));
      const t: any = { q: body.text };
      c.turns.push(t);
      c.updatedAt = Date.now() + A.length;
      if (W.__askHang) return (put(), new Promise<Response>(() => {}));
      t.a = W.__answer ?? "Kurz: nichts zu tun.";
      put();
      return answer({ chat: c.chat, text: t.a });
    }
    if (p === "/api/ask/chats") return W.__askDown ? answer({ error: "weg" }, 502) : answer({ chats: A.filter((x) => x.place === u.searchParams.get("place")).sort((a, b) => b.updatedAt - a.updatedAt).map(({ turns: _, ...x }) => x) });
    const c = A.find((x) => x.chat === decodeURIComponent(p.split("/")[4]));
    if (p.endsWith("/open")) return answer({ id: "hermes~" + c.chat, harness: "hermes", native: c.chat, area: null, title: c.title, state: "replied", createdAt: 1, updatedAt: 2 });
    return answer(c.gone ? { turns: [], busy: false, gone: "Hermes hat diesen Chat nicht mehr. Mit „Neu“ fängst du einen neuen an." } : { turns: c.turns, busy: c.turns.at(-1)?.a === undefined });
  }
  if (p === "/api/reminders") return answer([]);
  if (p === "/api/sessions") return answer({ sessions: [] });
  if (p.startsWith("/api/buzz/demo/read")) return answer({ ok: true });
  return answer({});
};
// The live stream: silent, but present (lib/live.ts); window.__live(e) plays an event.
class FakeES {
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    W.__live = (e: unknown) => this.onmessage?.({ data: JSON.stringify(e) });
    queueMicrotask(() => this.onopen?.());
  }
  close() {}
}
W.EventSource = FakeES;
if (!Q.has("keep")) (localStorage.clear(), localStorage.setItem("jeff.buzz.sel", JSON.stringify({ c: "demo", ch: SEL })));

function Page() {
  const dark = Q.get("dark") === "1";
  const [view, setView] = useState<any>("buzz");
  return (
    <div className={"rd rd-root" + (dark ? " dark" : "")} style={{ "--ground": dark ? "#141414" : "#f1f2f4" } as CSSProperties}>
      <Rail
        ws={{ user: { name: "Alex" }, agent: { name: "Jeff" }, areas: [] }}
        view={view}
        go={setView}
        areas={[
          { id: "a", name: "Nordstern", color: "#3b82f6" },
          { id: "b", name: "Werkstatt", color: "#16a34a" },
          { id: "c", name: "Privat", color: "#8b5cf6" },
        ] as any}
        curArea={null}
        running={new Set()}
        waiting={new Set()}
        need={3}
        jeffMode={"idle" as any}
        online
        onLooks={() => {}}
        onSettings={() => {}}
        mailCount={2}
        waCount={4}
        collapsed
      />
      <main className="rd-stage">
        <BuzzPage focus={null} agent="Jeff" session={(id) => <div style={{ padding: 24 }}>Session {id}</div>} />
      </main>
      <Tooltips />
    </div>
  );
}
// As the app does it (ui/index.tsx): dark is a class and a ground colour on the body, popovers read it.
if (Q.get("dark") === "1") (document.documentElement.style.colorScheme = "dark", document.body.classList.add("rd-dark"), (document.body.style.background = "#141414"));
document.body.classList.add("rd-on");
createRoot(document.getElementById("root")!).render(<Page />);
