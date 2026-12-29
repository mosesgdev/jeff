// Test page for the phone with Jeff (web/test/telefon.browser.test.ts, telefon-shots.ts): the whole real app
// (ui/index.tsx) on a stand-in server with made-up data, the call on livecall/fake.ts. `window.posts` = every write,
// `window.rpcs` = every call to Hermes' gateway. What has no answer here is a 404, as for a server without that part.
import { createRoot } from "react-dom/client";
import { fakeLive } from "../livecall/fake.ts";

const W = window as any;
const posts: { path: string; body: any }[] = (W.posts = []);
const rpcs: { method: string; params: any }[] = (W.rpcs = []);
const T = Date.now();
const area = (id: string, label: string, color: string) => ({ id, label, configLabel: label, color, logo: null, customLogo: false, buzz: null, repo: null });
const ses = (id: string, title: string, a: string | null, project: string | null, min: number, more: object = {}) => ({
  id: `hermes~${id}`, harness: "hermes", native: id, area: a, title, titleSource: "user", state: "replied", stateAt: T - min * 60_000, readStateAt: T - min * 60_000, seenAt: T, item: null, buzz: null, parent: null, project, meeting: null,
  createdAt: T - 864e5, updatedAt: T - min * 60_000, ask: null, asks: false, preview: "Der Entwurf steht, drei Punkte sind offen.", answer: "Der Entwurf steht, drei Punkte sind offen.", ...more,
});
let sessions: any[] = [
  ses("angebot", "Angebot für Nord prüfen", "nord", "messe", 12),
  ses("planung", "Planung für die Messe", "nord", "messe", 50),
  ses("ablage", "Ablage aufräumen", "sued", null, 200),
];
// `?wege` (web/test/wege.browser.test.ts): projects with and without a coordinator, in two Bereiche; one Bereich has none.
const wege = new URLSearchParams(location.search).has("wege");
const proj = (id: string, a: string, name: string, more: object = {}) => ({ id, area: a, name, path: `${a}/projekte/${id}`, aliases: [], people: [], updated: T, closed: null, ...more });
const projects: Record<string, any[]> = {
  nord: [proj("messe", "nord", "Messe", { coordinator: true, parallel: 3 }), proj("lager", "nord", "Lager"), proj("altbau", "nord", "Altbau", { coordinator: true, closed: T })],
  sued: [proj("filiale", "sued", "Filiale", { coordinator: true, parallel: 2 })],
};
const art = (id: string, title: string, min: number) => ({ id, url: `https://claude.ai/artifact/${id}`, title, kind: "document", updated: "", session: "", sessionTitle: "", at: T - min * 60_000 });
const artifacts: Record<string, any[]> = { "hermes~angebot": [art("neu1", "Angebot, zweite Fassung", 5), art("alt1", "Angebot, erste Fassung", 90)], "hermes~frei": [art("frei1", "Notiz ohne Projekt", 9)] };
if (wege)
  sessions.push(
    ses("koord", "Koordinator Messe", "nord", "messe", 30, { coordinator: "messe" }),
    ses("kind", "Standplan zeichnen", "nord", "messe", 20, { parent: "hermes~koord" }),
    ses("regale", "Regale zählen", "nord", "lager", 70),
    ses("unter", "Regalplan prüfen", "nord", "lager", 71, { parent: "hermes~regale", state: "running" }),
    ses("lose", "Ohne Projekt gefragt", "nord", null, 75),
    ses("fertig", "Einladung verschickt", "nord", "lager", 300, { closedAt: T - 300 * 60_000 }),
    ses("frei", "Ohne Bereich gefragt", null, null, 80),
  );
const history: Record<string, any[]> = {
  angebot: [
    { role: "user", content: "Schau dir das Angebot an und sag mir, was fehlt.", timestamp: T / 1000 - 900 },
    { role: "assistant", content: "Der Entwurf steht, drei Punkte sind offen:\n\n- Lieferzeit\n- Montage\n- Zahlungsziel", timestamp: T / 1000 - 720 },
  ],
};
const live = (e: object) => W.__live?.(e);
const change = (s: any, p: object) => {
  Object.assign(s, p, { updatedAt: Date.now() });
  sessions = [s, ...sessions.filter((x) => x !== s)];
  live({ t: "session.changed", session: { ...s } });
};
const reply = (s: any) => setTimeout(() => change(s, { state: "replied", stateAt: Date.now(), preview: "Erledigt.", answer: "Erledigt." }), 80);
/** Unter-Sessions of the call's session (the newest one started here), new or changed. */
W.kids = (list: any[]) => {
  const top = sessions.find((s) => /^hermes~neu/.test(s.id))!.id;
  for (const k of list) {
    let s = sessions.find((x) => x.id === k.id);
    if (!s) sessions = [(s = { ...ses(k.native, k.title, null, null, 0), parent: top, answer: undefined, preview: undefined }), ...sessions];
    change(s, { ...k, stateAt: Date.now() });
  }
};
/** Jeff answers in the call's session without a hand-off (an Unter-Session reported back). */
W.jeff = (text: string) => {
  const s = sessions.find((x) => /^hermes~neu/.test(x.id))!;
  change(s, { state: "running", stateAt: Date.now() });
  setTimeout(() => change(s, { state: "replied", stateAt: Date.now(), preview: text, answer: text }), 80);
};
/** Jeff takes his time (`window.slow = true`): a turn runs until `window.finish(answer)`; what comes meanwhile is steered,
 *  or waits behind it (`window.queued`), as at Hermes. */
const working = new Set<string>();
if (new URLSearchParams(location.search).has("laeuft")) working.add("angebot"), Object.assign(sessions[0], { state: "running" });
const queued: string[] = (W.queued = []);
let wsEvent: (sid: string, type: string, payload: object) => void = () => {};
W.finish = (text: string) => {
  for (const id of [...working]) {
    working.delete(id);
    W.answer = text;
    history[id] = [...(history[id] ?? []).filter((m) => m.role === "user"), { role: "assistant", content: text, timestamp: Date.now() / 1000 }];
    wsEvent(id, "message.delta", { text });
    wsEvent(id, "message.complete", { text });
    change(sessions.find((s) => s.native === id), { state: "replied", stateAt: Date.now(), preview: text, answer: text });
  }
};
const people = { a: { name: "Mara", bot: false } };
const chan = { id: "ch-allgemein", name: "allgemein", dm: false, priv: false, member: true, members: ["a"], role: "member", lastAt: T / 1000, area: null, unread: 0 };
const GET: Record<string, () => unknown> = {
  "/api/config": () => ({ user: { name: "Alex", buzz: null }, agent: { name: "Jeff" }, areas: [area("nord", "Kunde Nord", "#2f9e5b"), area("sued", "Kunde Süd", "#56677f"), ...(wege ? [area("west", "Kunde West", "#a0522d")] : [])] }),
  "/api/sessions": () => ({ harnesses: [{ id: "hermes", online: true }], sessions }),
  "/api/projects": () => ({ projects: [{ id: "messe", area: "nord", name: "Messe", aliases: [], people: [], updated: T, closed: null }] }),
  "/api/meetings": () => ({ meetings: [], configured: true }),
  "/api/documents": () => ({ documents: [] }),
  "/api/eingang/state": () => ({ items: {} }),
  "/api/mail/status": () => [],
  "/api/mail/eingang": () => ({ items: [], quiet: 0 }),
  "/api/reminders": () => [],
  "/api/notify/open": () => ({ ids: [] }),
  "/api/voice/status": () => ({ live: true }),
  "/api/buzz/status": () => ({ keyMissing: false, communities: [{ id: "demo", label: "Demo", online: true, loaded: true, pins: true, groups: true, error: null, me: "me", user: "me", userName: "Alex" }] }),
  "/api/buzz/channels": () => [{ community: "demo", label: "Demo", channels: [chan] }],
  "/api/buzz/demo/people": () => people,
  "/api/buzz/demo/emoji": () => ({ emoji: [] }),
  "/api/buzz/activity": () => ({ items: [] }),
  "/api/buzz/saved": () => ({ items: [] }),
  "/api/buzz/demo/channel/ch-allgemein": () => ({ channel: chan, messages: [{ id: "m1", ch: chan.id, pubkey: "a", from: "Mara", bot: false, mine: false, jeff: false, replies: 0, at: Math.floor(T / 1000) - 600, text: "Geheimer Buzz-Inhalt", root: null, mentions: [], reactions: {} }], newFrom: null, total: 1, pins: null, threads: [] }),
};
const answer = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
if (new URLSearchParams(location.search).has("fake")) fakeLive({ answer: "video" }); // app/test/call.e2e.cjs has no init script
const before = window.fetch; // livecall/fake.ts answers /api/voice/live
window.fetch = async (input: any, init?: RequestInit) => {
  const u = new URL(String(input?.url ?? input), location.href);
  const p = decodeURIComponent(u.pathname);
  if (!p.startsWith("/api/")) return before(input, init);
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  if ((init?.method ?? "GET") === "GET") {
    if (wege && p === "/api/projects") return answer({ projects: projects[u.searchParams.get("area") ?? ""] ?? [], vault: "/v", vaultWant: "" });
    if (wege && p === "/api/projects/artifacts/session") return answer({ artifacts: artifacts[u.searchParams.get("id") ?? ""] ?? [] });
    if (wege && p === "/api/projects/artifacts") return answer({ artifacts: u.searchParams.get("project") === "messe" ? artifacts["hermes~angebot"] : [] });
    if (wege && p === "/api/projects/coordinator") return answer({ session: u.searchParams.get("project") === "messe" ? "hermes~koord" : null, on: true, parallel: 3, running: 0, waiting: [] });
    const f = GET[p];
    const m = /^\/api\/sessions\/([^/]+)\/messages$/.exec(p);
    return f ? answer(f()) : m ? answer({ messages: [{ role: "assistant", text: W.answer ?? "Erledigt." }] }) : answer({ error: "gibt es hier nicht" }, 404);
  }
  posts.push({ path: p, body });
  if (p === "/api/voice/live") {
    const r = await before(input, init);
    const from = sessions.find((s) => s.id === body.origin);
    return from && r.ok ? answer({ ...(await r.json()), origin: { id: from.id, title: from.title, context: "Kontext der Session" } }) : r;
  }
  if (p === "/api/uploads") return answer({ path: "/tmp/still.jpg", name: "still.jpg", size: 1000 });
  if (p === "/api/sessions/start") {
    const id = `neu${sessions.length}`;
    const s = ses(id, body.title, body.area ?? null, body.project ?? null, 0, { state: "running", stateAt: Date.now(), voiceFrom: body.voiceFrom ?? null, titleSource: body.titleSource, readStateAt: undefined });
    history[id] = [{ role: "user", content: body.prompt, timestamp: Date.now() / 1000 }, { role: "assistant", content: "Erledigt.", timestamp: Date.now() / 1000 }];
    sessions = [s, ...sessions];
    if (W.slow) history[id].pop(), working.add(id);
    else reply(s);
    return answer({ ...s });
  }
  const one = /^\/api\/sessions\/([^/]+)\/(\w+)$/.exec(p);
  const s = one && sessions.find((x) => x.id === one[1]);
  if (s && one[2] === "read") return Object.assign(s, { readStateAt: body.stateAt }), answer({ ...s });
  if (s && one[2] === "send") return change(s, { state: "running", stateAt: Date.now() }), reply(s), answer({ ok: true });
  return answer(s ? { ...s } : { ok: true });
};
// Hermes' gateway: a session's history, and a turn that answers "Erledigt." at once.
W.WebSocket = class {
  static OPEN = 1;
  readyState = 1;
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  send(raw: string) {
    const f = JSON.parse(raw);
    const say = (o: object) => queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", ...o }) }));
    const event = (type: string, payload: object) => say({ method: "event", params: { type, session_id: f.params.session_id, payload } });
    rpcs.push({ method: f.method, params: f.params });
    if (f.method === "session.resume") return say({ id: f.id, result: { session_id: f.params.session_id, messages: history[f.params.session_id] ?? [], running: working.has(f.params.session_id), execution_generation: 1 } });
    wsEvent = (sid, type, payload) => queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: sid, payload } }) }));
    // As Hermes: only with the running turn's generation.
    if ((f.method === "session.steer" || f.method === "session.interrupt") && f.params.execution_generation !== 1) return say({ id: f.id, error: { message: "stale_generation" } });
    if (f.method === "session.interrupt") return working.delete(f.params.session_id), say({ id: f.id, result: {} }), event("message.complete", { text: "" });
    if (f.method === "session.steer") return say({ id: f.id, result: working.has(f.params.session_id) ? { status: "queued" } : { status: "rejected", delivered: false } });
    if (f.method === "image.attach_bytes") return say({ id: f.id, result: { path: "/tmp/still.jpg" } });
    if (f.method === "prompt.submit") {
      if (working.has(f.params.session_id)) return queued.push(f.params.text), say({ id: f.id, result: { status: "queued" } });
      say({ id: f.id, result: { status: "started" } });
      return void setTimeout(() => (event("message.start", {}), event("message.delta", { text: "Erledigt." }), event("message.complete", { text: "Erledigt." })), 60);
    }
    say({ id: f.id, result: {} });
  }
  close() {}
};
W.__jeffUp = true;
const { default: App } = await import("../../src/ui/index.tsx");
createRoot(document.getElementById("root")!).render(<App />);
setTimeout(() => live({ t: "hello", build: "test", sessions }), 50);
setTimeout(() => live({ t: "session.list", sessions }), 60);
