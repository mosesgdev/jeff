// The session registry: every session Jeff started, its Bereich, its Eingang item and the Buzz thread
// that carries it, kept on the server (data/sessions.json) so every device sees the same links.
//
// Buzz as the backbone: when a session starts in a Bereich whose channel is configured, Jeff opens a
// thread there (root = the session), and posts the answer into that thread when a turn ends. The team
// and other agents see the work where they already are; Jeff's pages show the same thread.
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { onHello, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { allCommunities, onBuzzLoaded, onBuzzMessage, type BuzzCommunity } from "../buzz/index.ts";
import type { Msg } from "../buzz/store.ts";
import { HermesHarness } from "./hermes.ts";
import { T3Harness } from "./t3.ts";
import { cleanLine } from "./preview.ts";
import { sessionKey, type Harness, type SessionRecord, type StartRequest } from "./types.ts";

const file = new JsonFile<{ sessions: Record<string, SessionRecord> }>("sessions.json", { sessions: {} });
const harnesses = new Map<string, Harness>();

function update(harness: string, native: string, patch: Partial<SessionRecord> & { lastAnswer?: string }) {
  const id = sessionKey(harness, native);
  const s = file.value.sessions[id];
  if (!s) return;
  const { lastAnswer, ...rest } = patch;
  const before = s.state;
  const now = Date.now();
  // Alex opens a closed session again by writing to it or with "Wieder öffnen" (both clear closedAt).
  if (rest.state && rest.state !== "done" && s.closedAt && !("closedAt" in rest)) rest.closedAt = undefined;
  if (rest.state && rest.state !== before) rest.stateAt = now;
  if (typeof rest.preview === "string") rest.preview = cleanLine(rest.preview);
  file.update((v) => Object.assign(v.sessions[id], rest, { updatedAt: now }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  // A finished turn goes into the session's Buzz thread, as Jeff.
  if (lastAnswer && s.buzz && before !== "replied" && before !== "done") void postToThread(s, lastAnswer);
}

/** What a harness reports (a turn ended, a question, an error). A session Alex closed stays closed: a late
 *  "turn ended" after the stop, or T3 re-reporting its list, must not bring it back into the Eingang. */
function fromHarness(harness: string, native: string, patch: Partial<SessionRecord> & { lastAnswer?: string }) {
  const s = file.value.sessions[sessionKey(harness, native)];
  if (s?.state === "done" && s.closedAt) {
    const { state, lastAnswer, ...rest } = patch;
    if (Object.keys(rest).length) update(harness, native, rest);
    return;
  }
  update(harness, native, patch);
}

async function postToThread(s: SessionRecord, text: string) {
  const c = allCommunities().find((x) => x.info.id === s.buzz!.community);
  if (!c?.relay.online) return;
  const body = text.length > 3500 ? text.slice(0, 3500) + "\n…" : text;
  await c.send(s.buzz!.channel, body, s.buzz!.root).catch((e) => console.warn(`[sessions] Buzz reply failed: ${e.message}`));
}

/** Opens the session's thread in its Bereich's Buzz channel, if that Bereich has one. */
async function openThread(area: string | null, title: string, prompt: string) {
  const a = config().areas.find((x) => x.id === area);
  if (!a?.buzz) return null;
  const c = allCommunities().find((x) => x.info.id === a.buzz!.community);
  if (!c?.relay.online) return null;
  const root = await c.send(a.buzz.channel, `🧵 ${title}\n\n${prompt.length > 1500 ? prompt.slice(0, 1500) + "…" : prompt}`);
  return { buzz: { community: a.buzz.community, channel: a.buzz.channel, root: root.id }, at: root.at };
}

/* ---------- Buzz thread → session ----------
 * A reply in the session's thread from anyone but Jeff (Alex in Buzz, a teammate, another agent) goes to
 * the session as its next message, with the author's name. Jeff's own posts are never forwarded back. */
const sessionOfThread = (community: string, root: string | null) =>
  root ? Object.values(file.value.sessions).find((s) => s.buzz?.community === community && s.buzz.root === root) : undefined;

function nameOf(c: BuzzCommunity, pubkey: string) {
  return c.store.people.get(pubkey)?.name ?? pubkey.slice(0, 8);
}

async function forward(s: SessionRecord, c: BuzzCommunity, msgs: Msg[]) {
  const h = harnesses.get(s.harness);
  if (!h || !msgs.length) return;
  const text = msgs.map((m) => `${nameOf(c, m.pubkey)} (in Buzz): ${m.text}`).join("\n\n");
  const seen = Math.max(...msgs.map((m) => m.at));
  file.update((v) => (v.sessions[s.id].buzzSeen = Math.max(v.sessions[s.id].buzzSeen ?? 0, seen)));
  try {
    // An open question is answered with the reply; an approval is never decided from a Buzz message.
    const waits = h.waitingFor?.(s.native) ?? null;
    if (h.answer && waits === "question") await h.answer(s.native, { text });
    else await h.send(s.native, text, s.area);
    if (waits !== "approval") update(s.harness, s.native, { state: "running" });
  } catch (e) {
    console.warn(`[sessions] Buzz reply not delivered to ${s.id}: ${(e as Error).message}`);
    update(s.harness, s.native, { preview: `Antwort aus Buzz kam nicht an: ${(e as Error).message}`.slice(0, 200) });
  }
}

// Other bots only count when they address Jeff, so two agents can't answer each other forever.
const fromSomeone = (c: BuzzCommunity, m: Msg) => m.pubkey !== c.me && (!c.store.people.get(m.pubkey)?.bot || m.mentions.includes(c.me));

/** A new Buzz message: if it is a reply in a session's thread, the session gets it. Exported for tests. */
export async function onThreadMessage(c: BuzzCommunity, m: Msg) {
  if (!fromSomeone(c, m)) return;
  const s = sessionOfThread(c.info.id, m.root);
  if (s && m.at > (s.buzzSeen ?? 0)) await forward(s, c, [m]);
}
onBuzzMessage((c, m) => void onThreadMessage(c, m));

/** Tests only: a harness report, as the harness would send it. */
export const _testReport = fromHarness;

/** Tests only: put a session and its harness in place without starting anything. */
export function _testSeed(h: Harness, s: SessionRecord) {
  harnesses.set(h.id, h);
  file.update((v) => (v.sessions[s.id] = s));
}

// After a (re)load: replies that came in while Jeff was offline.
onBuzzLoaded((c) => {
  for (const s of Object.values(file.value.sessions)) {
    if (s.buzz?.community !== c.info.id) continue;
    const missed = c.store.thread(s.buzz.root).filter((m) => m.id !== s.buzz!.root && fromSomeone(c, m) && m.at > (s.buzzSeen ?? s.createdAt / 1000));
    if (missed.length) void forward(s, c, missed);
  }
});

/** Alex's message from Jeff's own page also lands in the thread, so Buzz shows the whole conversation. */
function mirror(s: SessionRecord, text: string) {
  if (!s.buzz) return;
  const c = allCommunities().find((x) => x.info.id === s.buzz!.community);
  if (!c?.relay.online) return;
  void c.send(s.buzz.channel, `${config().user.name}: ${text.length > 3500 ? text.slice(0, 3500) + "…" : text}`, s.buzz.root).catch((e) => console.warn(`[sessions] mirror to Buzz failed: ${e.message}`));
}

/** A Buzz thread named by the page: it must be a known root message in a known channel, and not already
 *  carry another session. */
function threadOf(t: any): StartRequest["thread"] {
  if (!t) return null;
  const c = allCommunities().find((x) => x.info.id === t.community);
  const root = c?.store.get(String(t.root));
  if (!c || !root || root.ch !== t.channel || root.root) throw new HttpError(400, "Diesen Buzz-Thread kennt Jeff nicht.");
  const taken = sessionOfThread(c.info.id, root.id);
  if (taken) throw new HttpError(409, `In diesem Thread läuft schon die Session „${taken.title}“.`);
  return { community: c.info.id, channel: root.ch, root: root.id };
}

/** Which harness and folder a new session uses. Hermes unless T3 is asked for; for T3 the Bereich's own
 *  config says the host and folder (the browser never names a folder). */
function placeOf(req: StartRequest & { harness?: string }): { harness: Harness; folder?: string; worktree?: string } {
  if (!req.harness || req.harness === "hermes") return { harness: harnesses.get("hermes")! };
  if (req.harness !== "t3") throw new HttpError(400, `unbekannte Art von Session: ${req.harness}`);
  const a = config().areas.find((x) => x.id === req.area);
  if (!a?.t3) throw new HttpError(400, `Für ${a?.label ?? "diesen Bereich"} ist kein Ordner für T3-Sessions eingetragen.`);
  const h = harnesses.get(`t3-${a.t3.host}`);
  if (!h) throw new HttpError(400, `Der Rechner ${a.t3.host} ist für T3 nicht eingerichtet.`);
  if (!h.online()) throw new HttpError(503, `T3 auf ${a.t3.host} ist gerade nicht erreichbar.`);
  return { harness: h, folder: a.t3.folder, worktree: a.t3.worktree };
}

export function startSessions() {
  // Before "replied" existed, a finished turn was stored as "done". Recent ones are open conversations.
  const recent = Date.now() - 3 * 86_400_000;
  file.update((v) => {
    for (const s of Object.values(v.sessions)) {
      if (s.state === "done" && !s.closedAt && s.updatedAt > recent) s.state = "replied";
      s.stateAt ??= s.updatedAt;
      if (s.preview) s.preview = cleanLine(s.preview);
    }
  });
  const hermes = new HermesHarness();
  const active = () => Object.values(file.value.sessions).filter((s) => s.harness === "hermes" && (s.state === "running" || s.state === "waiting")).map((s) => s.native);
  hermes.bind((n, p) => fromHarness("hermes", n, p), active);
  harnesses.set("hermes", hermes);
  for (const host of config().sessions?.t3 ?? []) {
    const t3 = new T3Harness(host);
    const mine = Object.values(file.value.sessions).filter((s) => s.harness === t3.id).map((s) => s.native);
    t3.bind((n, p) => fromHarness(t3.id, n, p), mine, (native, x) => {
      // Only threads in a Bereich's repository (config areas[].t3.folder on this host) come into Jeff.
      const a = config().areas.find((y) => y.t3?.host === host.id && y.t3.folder.replace(/\/$/, "") === x.folder.replace(/\/$/, ""));
      if (!a) return false;
      const id = sessionKey(t3.id, native);
      if (file.value.sessions[id]) return true;
      file.update((v) => (v.sessions[id] = { id, harness: t3.id, native, area: a.id, title: x.title, state: x.state, stateAt: x.updatedAt, preview: x.preview ? cleanLine(x.preview) : undefined, item: null, buzz: null, createdAt: x.updatedAt, updatedAt: x.updatedAt }));
      publish({ t: "session.changed", session: file.value.sessions[id] });
      return true;
    });
    harnesses.set(t3.id, t3);
  }
}

export const sessionList = () => Object.values(file.value.sessions).sort((a, b) => b.updatedAt - a.updatedAt);

export async function startSession(req: StartRequest & { harness?: string }) {
  if (req.area && !config().areas.some((a) => a.id === req.area)) throw new HttpError(400, `unknown Bereich ${req.area}`);
  const { harness, folder, worktree } = placeOf(req);
  const { native, profile } = await harness.start({ ...req, folder, worktree }, (n, p) => fromHarness(harness.id, n, p));
  const id = sessionKey(harness.id, native);
  const now = Date.now();
  file.update((v) => (v.sessions[id] = { id, harness: harness.id, native, area: req.area, title: req.title, state: "running", stateAt: now, item: req.item ?? null, buzz: null, profile, createdAt: now, updatedAt: now }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  // Started from a Buzz thread: the session lives in that thread. Its replies so far are in the prompt, so
  // only what comes after the start is forwarded.
  if (req.thread) {
    const t = req.thread;
    file.update((v) => Object.assign(v.sessions[id], { buzz: t, buzzSeen: Math.floor(now / 1000) }));
    publish({ t: "session.changed", session: file.value.sessions[id] });
    return file.value.sessions[id];
  }
  // The thread is opened after the start, so a Buzz hiccup never blocks the session itself.
  openThread(req.area, req.title, req.prompt)
    .then((t) => {
      if (!t) return;
      file.update((v) => Object.assign(v.sessions[id], { buzz: t.buzz, buzzSeen: t.at }));
      publish({ t: "session.changed", session: file.value.sessions[id] });
    })
    .catch((e) => console.warn(`[sessions] no Buzz thread: ${e.message}`));
  return file.value.sessions[id];
}

function byId(id: string) {
  const s = file.value.sessions[id];
  if (!s) throw new HttpError(404, "unknown session");
  const h = harnesses.get(s.harness);
  if (!h) throw new HttpError(503, `${s.harness} is not configured`);
  return { s, h };
}

export function sessionRoutes() {
  route("GET", "/api/sessions", () => ({ sessions: sessionList(), harnesses: [...harnesses.values()].map((h) => ({ id: h.id, online: h.online() })) }));

  route("POST", "/api/sessions/start", async (req) => {
    const b = await req.body();
    return startSession({ area: b.area ?? null, title: need(b.title, "title"), prompt: need(b.prompt, "prompt"), item: b.item ?? null, harness: b.harness, thread: threadOf(b.thread) });
  });

  route("POST", "/api/sessions/:id/send", async (req) => {
    const { s, h } = byId(req.params.id);
    const b = await req.body();
    const text = need(b.text, "text");
    await h.send(s.native, text, s.area);
    update(s.harness, s.native, { state: "running" });
    mirror(s, text);
    return { ok: true };
  });

  /** "Wieder öffnen": a closed session goes back to waiting for Alex. */
  route("POST", "/api/sessions/:id/reopen", async (req) => {
    const { s } = byId(req.params.id);
    update(s.harness, s.native, { state: "replied", closedAt: undefined });
    return file.value.sessions[s.id];
  });

  /** Move to another Bereich (null = no Bereich, Jeff's own list). The Buzz thread stays where it is. */
  route("POST", "/api/sessions/:id/move", async (req) => {
    const { s } = byId(req.params.id);
    const b = await req.body();
    const area = typeof b.area === "string" && b.area ? b.area : null;
    if (area && !config().areas.some((a) => a.id === area)) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
    update(s.harness, s.native, { area });
    return file.value.sessions[s.id];
  });

  route("POST", "/api/sessions/:id/archive", async (req) => {
    const { s } = byId(req.params.id);
    const b = await req.body();
    update(s.harness, s.native, { archived: b.archived !== false });
    return file.value.sessions[s.id];
  });

  /** Removes the session from Jeff (a running turn is stopped first). Hermes keeps its own history and the
   *  Buzz thread stays in Buzz; Jeff only forgets the session. */
  route("POST", "/api/sessions/:id/delete", async (req) => {
    const s = file.value.sessions[req.params.id];
    if (!s) throw new HttpError(404, "unknown session");
    const h = harnesses.get(s.harness);
    if (s.state === "running" && h) await h.stop(s.native).catch(() => {});
    file.update((v) => delete v.sessions[s.id]);
    publish({ t: "session.removed", id: s.id });
    return { ok: true };
  });

  /** Alex closes a session ("Erledigt"): only now is it done. A new message opens it again. */
  route("POST", "/api/sessions/:id/close", async (req) => {
    const { s, h } = byId(req.params.id);
    if (s.state === "running") await h.stop(s.native).catch(() => {});
    update(s.harness, s.native, { state: "done", closedAt: Date.now() });
    return file.value.sessions[s.id];
  });

  route("POST", "/api/sessions/:id/stop", async (req) => {
    const { s, h } = byId(req.params.id);
    await h.stop(s.native);
    return { ok: true };
  });

  route("POST", "/api/sessions/:id/answer", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!h.answer) throw new HttpError(400, `${s.harness} cannot be answered from Jeff yet`);
    const b = await req.body();
    const choice = typeof b.choice === "string" && ["once", "session", "always", "deny"].includes(b.choice) ? b.choice : undefined;
    await h.answer(s.native, { choice, text: typeof b.text === "string" ? b.text : undefined });
    update(s.harness, s.native, { state: "running" });
    return { ok: true };
  });

  /** A T3 session's transcript, live (snapshot, then items), streamed from the machine it runs on. */
  route("GET", "/api/sessions/:id/t3/events", async (req, res) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    await h.pipeEvents(s.native, req, res);
  });

  /** A T3 session's work: the worktree's branch and changed files, its PR and checks. */
  route("GET", "/api/sessions/:id/work", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) return { work: null };
    return { host: h.label, work: await h.work(s.native) };
  });

  /** A T3 approval answered from Jeff. */
  route("POST", "/api/sessions/:id/approve", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    const b = await req.body();
    if (b.decision !== "allow" && b.decision !== "deny") throw new HttpError(400, "decision: allow | deny");
    await h.approve(s.native, need(b.request, "request"), b.decision);
    update(s.harness, s.native, { state: "running" });
    return { ok: true };
  });

  /** Link a session to an Eingang item (or unlink with item: null). */
  route("POST", "/api/sessions/:id/link", async (req) => {
    const { s } = byId(req.params.id);
    const b = await req.body();
    file.update((v) => (v.sessions[s.id].item = typeof b.item === "string" ? b.item : null));
    publish({ t: "session.changed", session: file.value.sessions[s.id] });
    return file.value.sessions[s.id];
  });
}

onHello(() => ({ t: "session.list", sessions: sessionList() }));
