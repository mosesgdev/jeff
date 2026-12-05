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
import { allCommunities } from "../buzz/index.ts";
import { HermesHarness } from "./hermes.ts";
import { T3Harness } from "./t3.ts";
import { sessionKey, type Harness, type SessionRecord, type StartRequest } from "./types.ts";

const file = new JsonFile<{ sessions: Record<string, SessionRecord> }>("sessions.json", { sessions: {} });
const harnesses = new Map<string, Harness>();

function update(harness: string, native: string, patch: Partial<SessionRecord> & { lastAnswer?: string }) {
  const id = sessionKey(harness, native);
  const s = file.value.sessions[id];
  if (!s) return;
  const { lastAnswer, ...rest } = patch;
  const before = s.state;
  file.update((v) => Object.assign(v.sessions[id], rest, { updatedAt: Date.now() }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  // A finished turn goes into the session's Buzz thread, as Jeff.
  if (lastAnswer && s.buzz && before !== "done") void postToThread(s, lastAnswer);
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
  return { community: a.buzz.community, channel: a.buzz.channel, root: root.id };
}

export function startSessions() {
  const hermes = new HermesHarness();
  hermes.bind((n, p) => update("hermes", n, p));
  harnesses.set("hermes", hermes);
  for (const host of config().sessions?.t3 ?? []) {
    const t3 = new T3Harness(host);
    const mine = Object.values(file.value.sessions).filter((s) => s.harness === t3.id).map((s) => s.native);
    t3.bind((n, p) => update(t3.id, n, p), mine);
    harnesses.set(t3.id, t3);
  }
}

export const sessionList = () => Object.values(file.value.sessions).sort((a, b) => b.updatedAt - a.updatedAt);

export async function startSession(req: StartRequest & { harness?: string }) {
  const harness = harnesses.get(req.harness ?? "hermes");
  if (!harness) throw new HttpError(400, `unknown harness ${req.harness}`);
  if (req.area && !config().areas.some((a) => a.id === req.area)) throw new HttpError(400, `unknown Bereich ${req.area}`);
  const { native, profile } = await harness.start(req, (n, p) => update(harness.id, n, p));
  const id = sessionKey(harness.id, native);
  const now = Date.now();
  file.update((v) => (v.sessions[id] = { id, harness: harness.id, native, area: req.area, title: req.title, state: "running", item: req.item ?? null, buzz: null, profile, createdAt: now, updatedAt: now }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  // The thread is opened after the start, so a Buzz hiccup never blocks the session itself.
  openThread(req.area, req.title, req.prompt)
    .then((buzz) => buzz && file.update((v) => (v.sessions[id].buzz = buzz)))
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
    return startSession({ area: b.area ?? null, title: need(b.title, "title"), prompt: need(b.prompt, "prompt"), item: b.item ?? null, harness: b.harness, folder: b.folder });
  });

  route("POST", "/api/sessions/:id/send", async (req) => {
    const { s, h } = byId(req.params.id);
    const b = await req.body();
    await h.send(s.native, need(b.text, "text"), s.area);
    update(s.harness, s.native, { state: "running" });
    return { ok: true };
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
