// Routes for Jeff's own agents: the Hermes plugin `jeff` (hermes-plugin/jeff) calls these from mini1. They
// replace older MCP servers (T3, WhatsApp). Bearer token in data/agent-token (0600, made on
// first start). The caller is the Hermes session the plugin runs in, as Hermes names it to the tool, never a
// value the model chose. Every session started here becomes that caller's child: its answers, questions
// and failures go back to the caller (reportToParent), never to Buzz.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { config, dataPath } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { agentChats, agentMessages } from "../whatsapp/index.ts";
import { adoptHermes, byId, closeSession, markRunning, sessionList, startSession } from "./index.ts";
import { sessionKey, type SessionRecord } from "./types.ts";

const TOKEN = dataPath("agent-token");
function token(): string {
  if (!existsSync(TOKEN)) writeFileSync(TOKEN, randomBytes(32).toString("hex") + "\n", { mode: 0o600 });
  return readFileSync(TOKEN, "utf8").trim();
}

function authorize(req: IncomingMessage) {
  const got = Buffer.from(String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(token());
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "agent token missing or wrong");
}

const callerOf = (v: unknown) => {
  const c = need(v, "caller");
  if (!/^[\w.:-]{1,200}$/.test(c)) throw new HttpError(400, "caller: bad session id");
  return sessionKey("hermes", c);
};

const brief = (s: SessionRecord) => ({ id: s.id, title: s.title, runner: s.harness.startsWith("t3") ? "t3" : "hermes", area: s.area, state: s.state, note: s.note ?? null, question: s.state === "waiting" ? s.ask ?? null : null, answer: s.answer ?? s.preview ?? null, updatedAt: new Date(s.updatedAt).toISOString() });

/** Only the caller's own children: an agent steers what it started, nothing else. */
function childOf(caller: string, id: string) {
  const { s, h } = byId(id);
  if (s.parent !== caller) throw new HttpError(403, "Diese Session hat nicht diese Session gestartet.");
  return { s, h };
}

/** What a message from another session looks like in the target: a header naming the sender, then the text. */
export function relayText(callerTitle: string | undefined, text: string): string {
  const from = callerTitle?.trim() ? `von Session „${callerTitle.trim()}“` : "von einer anderen Session";
  return `[${from}]\n\n${text}`;
}

/** A message into a session the caller did not start (Alex, 19 Dec: any session an agent can find). It arrives
 *  with the header, the target runs; no parent change and no report back (its answers never come to the caller).
 *  Unknown 404, archived 409, the caller itself 400. */
async function relay(caller: string, id: string, raw: unknown) {
  const text = need(raw, "text").trim();
  if (!text) throw new HttpError(400, "text: empty");
  const target = sessionList().find((x) => x.id === id);
  if (!target) throw new HttpError(404, `Session ${id} gibt es in Jeff nicht. Die Session-Id prüfen (jeff_sessions mit query).`);
  if (target.archived) throw new HttpError(409, `Session „${target.title}“ ist archiviert; keine Nachricht möglich.`);
  if (target.id === caller) throw new HttpError(400, "Das ist diese Session selbst.");
  const { s, h } = byId(id);
  await h.send(s.native, relayText(sessionList().find((x) => x.id === caller)?.title, text), s.area);
  markRunning(s.id);
  return { ok: true, relayed: true, id: s.id, title: s.title, note: "Nachricht mit Kopf zugestellt; die Antwort kommt nicht hierher." };
}

export function agentRoutes() {
  token();
  const r = (method: string, path: string, fn: Parameters<typeof route>[2]) => route(method, path, async (req, res) => (authorize(req), fn(req, res)));

  r("GET", "/api/agent/areas", () => ({ areas: config().areas.map((a) => ({ id: a.id, label: a.label, t3: a.t3 ? { repo: a.t3.folder.split("/").pop(), base: a.t3.worktree ?? null } : null })) }));

  r("POST", "/api/agent/sessions/start", async (req) => {
    const b = await req.body();
    const runner = b.runner === "hermes" ? "hermes" : "t3";
    const area = typeof b.area === "string" && b.area ? b.area : null;
    const caller = need(b.caller, "caller");
    callerOf(caller);
    const parent = adoptHermes(caller, { area, profile: typeof b.profile === "string" && b.profile !== "default" ? b.profile : undefined, title: typeof b.callerTitle === "string" ? b.callerTitle : undefined });
    const s = await startSession({ area, title: need(b.title, "title").slice(0, 120), prompt: need(b.prompt, "prompt"), harness: runner, parent: parent.id });
    return brief(s);
  });

  /** The caller's own children; with `q` (or all=1) every session it can write to (not archived, no side
   *  question), newest first, at most 40, each with `own`. */
  r("GET", "/api/agent/sessions", (req) => {
    const caller = callerOf(req.query.get("caller"));
    const q = (req.query.get("q") ?? "").trim().toLowerCase();
    if (!q && req.query.get("all") !== "1") return { sessions: sessionList().filter((s) => s.parent === caller && !s.archived).map(brief) };
    const hit = (s: SessionRecord) => !q || s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q) || (s.area ?? "").toLowerCase() === q;
    const list = sessionList()
      .filter((s) => !s.archived && !s.side && s.id !== caller && hit(s))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 40);
    return { sessions: list.map((s) => ({ ...brief(s), own: s.parent === caller })) };
  });

  r("GET", "/api/agent/sessions/:id", (req) => brief(childOf(callerOf(req.query.get("caller")), req.params.id).s));

  /** Its own child: the child's next turn, the answer comes back (reportToParent). Any other session: a message
   *  with the header "von Session <Titel>", no answer back (relay). */
  r("POST", "/api/agent/sessions/:id/send", async (req) => {
    const b = await req.body();
    const caller = callerOf(b.caller);
    const own = sessionList().find((x) => x.id === req.params.id)?.parent === caller;
    if (!own) return relay(caller, req.params.id, b.text);
    const { s, h } = childOf(caller, req.params.id);
    await h.send(s.native, need(b.text, "text"), s.area);
    markRunning(s.id);
    return { ok: true, id: s.id };
  });

  /** The orchestrator closes its own child after checking the result against its task (T3: settled in T3 too).
   *  A child still working (running) or waiting for a decision is not closed unless force: true (then the
   *  turn is stopped first). */
  r("POST", "/api/agent/sessions/:id/close", async (req) => {
    const b = await req.body();
    const { s } = childOf(callerOf(b.caller), req.params.id);
    if ((s.state === "running" || s.state === "waiting") && b.force !== true)
      throw new HttpError(409, s.state === "running" ? "Die Unter-Session arbeitet noch. Erst das Ergebnis abwarten (oder force: true, dann wird sie gestoppt)." : "Die Unter-Session wartet auf eine Frage oder Freigabe. Erst beantworten (oder force: true).");
    return brief(await closeSession(s.id, { note: typeof b.note === "string" ? b.note : undefined }));
  });

  /** The same message to a session the caller did not start, explicitly (older plugins call this after a 403).
   *  Status and close stay with the parent. */
  r("POST", "/api/agent/sessions/:id/relay", async (req) => {
    const b = await req.body();
    return relay(callerOf(b.caller), req.params.id, b.text);
  });

  r("GET", "/api/agent/wa/chats", (req) => agentChats(req.query.get("q") ?? "", Number(req.query.get("limit") ?? 20) || 20));
  r("GET", "/api/agent/wa/messages", (req) => agentMessages(need(req.query.get("id"), "id"), Number(req.query.get("limit") ?? 30) || 30));
}
