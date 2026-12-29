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
import { propose as proposeEvent } from "../calendar/index.ts";
import { calendarRange } from "../context/index.ts";
import { allProjects, createProject, projectsOf, setClosed, type Project } from "../projects/index.ts";
import { reminderList, setReminder } from "../reminders/index.ts";
import { agentChats, agentMessages, waChatsNow } from "../whatsapp/index.ts";
import { ackWord, kb, onOutboxReport, outboxItem, outboxView, proposeSend, sendApproved } from "../whatsapp/outbox.ts";
import { adoptHermes, archiveSession, byId, closeSession, deliver, markRunning, markSeen, moveSession, renameSession, reopenSession, sessionList, setSessionProject, startSession, stopSession } from "./index.ts";
import { sessionKey, type SessionRecord } from "./types.ts";
import { askOf, findAsks, type AskChat } from "../asks/store.ts";
import { lastWord } from "../asks/index.ts";
import { askProject } from "../projects/ask.ts";
import { coordinatedStart } from "../projects/coordinator.ts";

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

const findArea = (id: string) => {
  if (!config().areas.some((a) => a.id === id)) throw new HttpError(400, `Den Bereich ${id} gibt es nicht. Bereiche: ${config().areas.map((a) => a.id).join(", ")}.`);
  return id;
};

const callerOf = (v: unknown) => {
  const c = need(v, "caller");
  if (!/^[\w.:-]{1,200}$/.test(c)) throw new HttpError(400, "caller: bad session id");
  return sessionKey("hermes", c);
};

const projectName = (s: SessionRecord) => (s.area && s.project ? (projectsOf(s.area).find((p) => p.id === s.project)?.name ?? s.project) : null);
const brief = (s: SessionRecord) => ({ id: s.id, title: s.title, runner: s.harness.startsWith("t3") ? "t3" : "hermes", area: s.area, project: s.project ?? null, projectName: projectName(s), state: s.state, archived: !!s.archived, parent: s.parent ?? null, note: s.note ?? null, question: s.state === "waiting" ? s.ask ?? null : null, answer: s.answer ?? s.preview ?? null, updatedAt: new Date(s.updatedAt).toISOString() });

/** A "Jeff fragen" chat (server/asks) as an agent finds it: Alex has not opened it as a session, so it is in no list. */
const askBrief = (c: AskChat) => ({ id: sessionKey("hermes", c.chat), title: c.title, runner: "hermes", kind: "jeff-fragen", area: c.area, state: "replied", archived: false, parent: null, question: null, answer: null, updatedAt: new Date(c.updatedAt).toISOString(), own: false });
/** That chat by id, while it is no session. */
const askBy = (id: string) => (id.startsWith("hermes~") && !sessionList().some((s) => s.id === id) ? askOf(id.slice(7)) : undefined);

// ---- Steering the whole Jeff app (Alex, 20 Dec): what Alex can do in the app, an agent (chat or GPT Live, both
// through the Hermes plugin) can do too, through the same functions the app's routes call. Never delete a
// session. Every answer carries `say`: one short German sentence a voice can speak as it is.

const STATE_DE: Record<string, string> = { running: "arbeitet", waiting: "wartet auf dich", replied: "hat geantwortet", failed: "ist fehlgeschlagen", done: "ist erledigt" };
const norm = (x: string) => x.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** A project of a Bereich by folder id or name (as spoken): exact id, exact name, then a unique partial match.
 *  Closed projects only when nothing open matches. */
export function findProject(area: string, ref: string): Project {
  if (!config().areas.some((a) => a.id === area)) throw new HttpError(400, `Den Bereich ${area} gibt es nicht.`);
  const all = projectsOf(area);
  const want = norm(ref);
  for (const pool of [all.filter((p) => !p.closed), all.filter((p) => p.closed)]) {
    const exact = pool.find((p) => p.id === ref) ?? pool.find((p) => norm(p.name) === want || norm(p.id) === want || p.aliases.some((a) => norm(a) === want));
    if (exact) return exact;
    const part = pool.filter((p) => norm(p.name).includes(want) || norm(p.id).includes(want));
    if (part.length === 1) return part[0];
    if (part.length > 1) throw new HttpError(409, `Mehrere Projekte passen zu „${ref}“: ${part.map((p) => p.name).join(", ")}.`);
  }
  throw new HttpError(404, `Ein Projekt „${ref}“ gibt es in ${area} nicht. Offene Projekte: ${all.filter((p) => !p.closed).map((p) => p.name).join(", ") || "keine"}.`);
}

/** A session by id, else by title (as spoken): exact title, then a unique partial match among the not archived. */
export function findSession(ref: string): SessionRecord {
  if (askBy(ref)) throw new HttpError(409, `„${askBy(ref)!.title}“ ist ein „Jeff fragen“-Chat und noch keine Session. Alex öffnet ihn zuerst (Suche in Jeff, oder im Buzz-Panel „Als Session öffnen“).`);
  const list = sessionList();
  const byKey = list.find((s) => s.id === ref);
  if (byKey) return byKey;
  const want = norm(ref);
  if (!want) throw new HttpError(400, "session: leer");
  const live = list.filter((s) => !s.archived && !s.side);
  const exact = live.filter((s) => norm(s.title) === want);
  if (exact.length === 1) return exact[0];
  const part = (exact.length ? exact : live).filter((s) => norm(s.title).includes(want));
  if (part.length === 1) return part[0];
  if (part.length > 1) throw new HttpError(409, `Mehrere Sessions passen zu „${ref}“: ${part.slice(0, 6).map((s) => `„${s.title}“ (${s.id})`).join(", ")}. Bitte die Id nehmen.`);
  throw new HttpError(404, `Eine Session „${ref}“ gibt es in Jeff nicht (jeff_sessions mit query hilft beim Suchen).`);
}

const areaLabel = (id: string | null) => (id ? (config().areas.find((a) => a.id === id)?.label ?? id) : "Jeffs eigene Liste");
const projectBrief = (p: Project) => ({ id: p.id, name: p.name, area: p.area, closed: p.closed ? new Date(p.closed).toISOString().slice(0, 10) : null, sessions: sessionList().filter((s) => s.area === p.area && s.project === p.id && !s.archived).length });

/** The changes Alex makes from a session's menu, in this order: Bereich (resets the project), project, title,
 *  archive. Each through the same function as the app's route. */
async function updateSession(ref: string, b: Record<string, unknown>) {
  let s = findSession(ref);
  const said: string[] = [];
  if (b.area !== undefined) {
    const area = typeof b.area === "string" && b.area ? b.area : null;
    if (area !== s.area) (s = moveSession(s.id, area)), said.push(`liegt jetzt in ${areaLabel(area)}`);
  }
  if (b.project !== undefined) {
    const ref = typeof b.project === "string" ? b.project.trim() : "";
    if (!ref || /^(ohne|kein|none|null)( projekt)?$/i.test(ref)) (s = setSessionProject(s.id, null)), said.push("hat kein Projekt mehr");
    else {
      if (!s.area) throw new HttpError(400, `Session „${s.title}“ liegt in keinem Bereich; erst einen Bereich setzen (area), dann das Projekt.`);
      const p = findProject(s.area, ref);
      if (p.closed) throw new HttpError(409, `Projekt „${p.name}“ ist abgeschlossen. Erst wieder öffnen (jeff_project_reopen).`);
      s = setSessionProject(s.id, p.id);
      said.push(`ist jetzt im Projekt „${p.name}“`);
    }
  }
  if (typeof b.title === "string" && b.title.trim()) {
    const old = s.title;
    s = await renameSession(s.id, b.title);
    said.push(`heißt jetzt „${s.title}“ (vorher „${old}“)`);
  }
  if (typeof b.archived === "boolean" && b.archived !== !!s.archived) (s = archiveSession(s.id, b.archived)), said.push(b.archived ? "ist archiviert" : "ist nicht mehr archiviert");
  return { ...brief(s), say: said.length ? `Session „${s.title}“ ${said.join(", ")}.` : `An Session „${s.title}“ war nichts zu ändern.` };
}

async function sessionAction(ref: string, b: Record<string, unknown>) {
  const s0 = findSession(ref);
  switch (b.action) {
    case "close":
      if ((s0.state === "running" || s0.state === "waiting") && b.force !== true)
        throw new HttpError(409, s0.state === "running" ? `Session „${s0.title}“ arbeitet noch. Erst abwarten, oder force: true (dann wird sie gestoppt).` : `Session „${s0.title}“ wartet auf eine Antwort oder Freigabe. Erst beantworten, oder force: true.`);
      return { ...brief(await closeSession(s0.id, { note: typeof b.note === "string" ? b.note : undefined, force: b.force === true })), say: `Session „${s0.title}“ ist erledigt.` };
    case "reopen":
      return { ...brief(reopenSession(s0.id)), say: `Session „${s0.title}“ ist wieder offen.` };
    case "stop": {
      // Hermes is asked itself: Jeff's own state may lag behind.
      if (s0.state !== "running" && s0.harness !== "hermes") return { ...brief(s0), say: `Session „${s0.title}“ läuft gerade nicht.` };
      const r = await stopSession(s0.id);
      return { ...brief(r.session), say: r.idle ? `Session „${s0.title}“ läuft gerade nicht, es war nichts zu stoppen.` : `Session „${s0.title}“ ist gestoppt.` };
    }
    case "seen":
      return { ...brief(markSeen(s0.id)), say: `Session „${s0.title}“ ist als gesehen markiert.` };
    default:
      throw new HttpError(400, "action: close, reopen, stop oder seen");
  }
}

/** due as ISO time, ms, or in_minutes from now. */
function dueOf(b: Record<string, unknown>): number | null {
  if (b.due === null || b.clear === true) return null;
  if (typeof b.in_minutes === "number" && b.in_minutes > 0) return Date.now() + b.in_minutes * 60_000;
  const t = typeof b.due === "number" ? b.due : Date.parse(String(b.due ?? ""));
  if (!(t > Date.now() - 60_000)) throw new HttpError(400, "due: eine Zeit in der Zukunft (ISO, z. B. 2026-12-21T09:00:00+01:00) oder in_minutes");
  return t;
}
const when = (ms: number) => new Date(ms).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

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
  if (!target && askBy(id)) findSession(id); // says that it is no session yet
  if (!target) throw new HttpError(404, `Session ${id} gibt es in Jeff nicht. Die Session-Id prüfen (jeff_sessions mit query).`);
  if (target.archived && !target.autoHidden && !target.ghost) throw new HttpError(409, `Session „${target.title}“ ist archiviert; keine Nachricht möglich.`);
  if (target.id === caller) throw new HttpError(400, "Das ist diese Session selbst.");
  const { s } = byId(id);
  const d = await deliver(s.id, relayText(sessionList().find((x) => x.id === caller)?.title, text));
  if (d.delivery === "unclear") return { ok: false, id: s.id, title: s.title, ...d };
  return { ok: true, relayed: true, id: s.id, title: s.title, ...d, note: "Nachricht mit Kopf zugestellt; die Antwort kommt nicht hierher." };
}

/** A chat for a send: a jid as it is, a phone number (digits) as its 1:1 chat, otherwise exactly one chat whose name
 *  contains the words. */
function resolveChat(v: string): string {
  const x = v.trim();
  if (/@(s\.whatsapp\.net|g\.us|lid)$/.test(x)) return x;
  const digits = x.replace(/[\s+()-]/g, "");
  if (/^\d{7,15}$/.test(digits)) return `${digits}@s.whatsapp.net`;
  const want = norm(x);
  const hits = waChatsNow().filter((c) => !c.archived && norm(c.name).includes(want));
  const exact = hits.filter((c) => norm(c.name) === want);
  const pick = exact.length === 1 ? exact : hits;
  if (pick.length === 1) return pick[0].id;
  throw new HttpError(400, pick.length ? `„${x}“ passt auf mehrere Chats: ${pick.slice(0, 5).map((c) => `${c.name} (${c.id})`).join(", ")}. Die Chat-Id nehmen.` : `Keinen Chat „${x}“ gefunden. jeff_whatsapp_chats nennt die Chat-Id.`);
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
    const project = typeof b.project === "string" && b.project.trim() ? (area ? findProject(area, b.project.trim()).id : (() => { throw new HttpError(400, "project braucht area"); })()) : undefined;
    const title = need(b.title, "title").slice(0, 120);
    const prompt = need(b.prompt, "prompt");
    // A project's coordinator: within its limit it starts now, over it the task waits (server/projects/coordinator.ts).
    const r = await coordinatedStart(parent, { title, prompt, runner, area, ...(project !== undefined ? { project } : {}) }, () => startSession({ area, title, prompt, harness: runner, parent: parent.id, ...(project !== undefined ? { project } : {}) }));
    if ("waiting" in r)
      return { state: "wartet", waiting: true, id: r.waiting.id, title, position: r.position, say: `Wartet: „${title}“ startet von selbst, sobald eine der ${r.running} laufenden Sessions fertig ist (Platz ${r.position}, höchstens ${r.limit} gleichzeitig). Nicht erneut starten.` };
    const s = r.started;
    return { ...brief(s), ...(s.model ? { model: s.model } : {}), say: `Session „${s.title}“ läuft${projectName(s) ? ` im Projekt „${projectName(s)}“` : ""}${s.model ? ` (Modell ${s.model})` : ""}.` };
  });

  /** The caller's own children; with `q` (or all=1) every session it can write to (not archived, no side
   *  question), newest first, at most 40, each with `own`. */
  r("GET", "/api/agent/sessions", (req) => {
    const caller = callerOf(req.query.get("caller"));
    const q = (req.query.get("q") ?? "").trim().toLowerCase();
    const area = req.query.get("area") || null;
    const project = req.query.get("project") || null;
    const state = req.query.get("state") || null;
    const archived = req.query.get("archived") === "1";
    const filtered = !!(area || project || state || archived);
    if (!q && !filtered && req.query.get("all") !== "1") return { sessions: sessionList().filter((s) => s.parent === caller && !s.archived).map(brief) };
    const proj = project && area ? findProject(area, project).id : project;
    const hit = (s: SessionRecord) =>
      (!q || s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q) || (s.area ?? "").toLowerCase() === q) &&
      (!area || s.area === area) &&
      (!proj || s.project === proj || (projectName(s) ?? "").toLowerCase().includes(proj.toLowerCase())) &&
      (!state || s.state === state);
    // "Jeff fragen" chats: only by a search, by person or channel and by what Alex asked. One he opened is a session.
    const asks = q && !project && !state && !archived ? findAsks(q).filter((c) => !area || c.area === area) : [];
    const opened = new Set(asks.map((c) => sessionKey("hermes", c.chat)));
    const list = sessionList()
      // A Wegwerf-Chat stands in no list, only a search finds it. A throwaway question put away by its age is still found by a search (server/sessions/index.ts hideThrowaways).
      .filter((s) => (s.ghost ? !!q : archived ? !!s.archived : !s.archived || (!!q && !!s.autoHidden)) && !s.side && s.id !== caller && (hit(s) || opened.has(s.id)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, Math.min(100, Number(req.query.get("limit") ?? 40) || 40));
    const ids = new Set(sessionList().map((s) => s.id));
    const chats = asks.map(askBrief).filter((c) => !ids.has(c.id)).slice(0, 20);
    const said = [list.length ? `${list.length} Sessions, zuerst „${list[0].title}“ (${STATE_DE[list[0].state] ?? list[0].state}).` : "", chats.length ? `${chats.length} ${chats.length === 1 ? "Chat" : "Chats"} aus „Jeff fragen“, zuerst „${chats[0].title}“.` : ""].filter(Boolean);
    return { sessions: [...list.map((s) => ({ ...brief(s), own: s.parent === caller })), ...chats], say: said.join(" ") || "Keine passende Session." };
  });

  /** Status of any session (read-only): own children and every other one, by id or title. */
  r("GET", "/api/agent/sessions/:id", async (req) => {
    const caller = callerOf(req.query.get("caller"));
    const c = askBy(req.params.id);
    if (c) return { ...askBrief(c), answer: await lastWord(c.chat), say: `„${c.title}“ ist ein „Jeff fragen“-Chat, noch keine Session.` };
    const s = findSession(req.params.id);
    return { ...brief(s), own: s.parent === caller, say: `Session „${s.title}“ ${STATE_DE[s.state] ?? s.state}${s.archived ? " (archiviert)" : ""}${projectName(s) ? `, Projekt „${projectName(s)}“` : ""}.` };
  });

  /** Rename, move to another Bereich, put into a project (by id or name; "" = Ohne Projekt), archive. Any session. */
  r("POST", "/api/agent/sessions/:id/update", async (req) => {
    const b = await req.body();
    callerOf(b.caller);
    return updateSession(req.params.id, b);
  });

  /** close | reopen | stop | seen on any session (close refuses running/waiting without force). Never delete. */
  r("POST", "/api/agent/sessions/:id/action", async (req) => {
    const b = await req.body();
    callerOf(b.caller);
    return sessionAction(req.params.id, b);
  });

  r("GET", "/api/agent/projects", (req) => {
    const area = req.query.get("area") || null;
    const closed = req.query.get("closed") === "1";
    const list = (area ? (findArea(area), projectsOf(area)) : allProjects()).filter((p) => closed || !p.closed);
    return { projects: list.map(projectBrief), say: list.length ? `${list.length} ${closed ? "" : "offene "}Projekte${area ? ` in ${areaLabel(area)}` : ""}: ${list.slice(0, 8).map((p) => p.name).join(", ")}${list.length > 8 ? " …" : ""}.` : `Keine ${closed ? "" : "offenen "}Projekte${area ? ` in ${areaLabel(area)}` : ""}.` };
  });

  /** What another project's page and sessions say to a question (jeff_project_ask): cut-outs with source and time.
   *  Read-only, over all Bereiche (server/projects/ask.ts). */
  r("GET", "/api/agent/projects/ask", (req) => {
    const caller = req.query.get("caller");
    return askProject({ project: need(req.query.get("project"), "project"), question: need(req.query.get("question"), "question"), area: req.query.get("area") || null, caller: caller ? callerOf(caller) : null });
  });

  r("POST", "/api/agent/projects", async (req) => {
    const b = await req.body();
    const p = await createProject(need(b.area, "area"), need(b.name, "name"));
    return { ...projectBrief(p), say: `Projekt „${p.name}“ in ${areaLabel(p.area)} ist angelegt.` };
  });

  for (const [path, closed] of [["close", true], ["reopen", false]] as const)
    r("POST", `/api/agent/projects/${path}`, async (req) => {
      const b = await req.body();
      const area = need(b.area, "area");
      const p = await setClosed(area, findProject(area, need(b.project ?? b.id, "project")).id, closed);
      return { ...projectBrief(p), say: `Projekt „${p.name}“ ist ${closed ? "abgeschlossen" : "wieder offen"}.` };
    });

  /** Events of the next `days` (default 1, at most 31) from `from` (default now). */
  r("GET", "/api/agent/calendar", async (req) => {
    const from = req.query.get("from") ? new Date(req.query.get("from")!) : new Date();
    const days = Math.min(31, Math.max(1, Number(req.query.get("days") ?? 1) || 1));
    const c = await calendarRange(from, new Date(+from + days * 864e5));
    const events = c.events.map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, where: e.where, link: e.link, area: e.area, organizer: e.organizer, attendees: e.attendees.map((a) => a.name || a.email).slice(0, 12) }));
    const first = events.slice(0, 4).map((e) => `${e.allDay ? "ganztägig" : new Date(e.start).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })} ${e.title}`);
    return { events, error: c.error, say: events.length ? `${events.length} Termine: ${first.join("; ")}${events.length > 4 ? " …" : ""}.` : "Keine Termine in dem Zeitraum." };
  });

  /** A suggested event: shown in the Kalender with Annehmen/Ablehnen; only Alex' click writes it to Google. */
  r("POST", "/api/agent/calendar/propose", async (req) => {
    const b = await req.body();
    const start = Date.parse(String(b?.start ?? ""));
    if (!Number.isFinite(start)) throw new HttpError(400, "start fehlt (ISO-Zeit).");
    const allDay = b.all_day === true;
    const end = b.end ? Date.parse(String(b.end)) : start + (allDay ? 864e5 : 3_600_000);
    const input = { title: String(need(b.title, "title")).slice(0, 300), start, end, allDay, ...(b.location ? { location: String(b.location) } : {}), ...(b.description ? { description: String(b.description) } : {}), ...(b.meet === true ? { meet: true } : {}) };
    const p = await proposeEvent({ agent: config().agent.name || "Jeff", input, reason: String(b.reason ?? "") });
    return { id: p.id, say: `Vorschlag „${input.title}“ liegt im Kalender; Alex nimmt ihn dort an oder lehnt ab.` };
  });

  r("GET", "/api/agent/reminders", () => {
    const list = reminderList().slice().sort((a, b) => a.due - b.due);
    return { reminders: list.map((x) => ({ ...x, due: new Date(x.due).toISOString() })), say: list.length ? `${list.length} Erinnerungen, die nächste ${when(list[0].due)}: ${list[0].where}.` : "Keine Erinnerungen." };
  });

  /** "Erinnern" on a WhatsApp or Buzz message, like the app: the message comes back into the Eingang when due. */
  r("POST", "/api/agent/reminders", async (req) => {
    const b = await req.body();
    const due = dueOf(b);
    const r0 = setReminder({ source: b.source, msg: b.msg, ch: b.chat ?? b.ch, c: b.community ?? b.c, root: b.root, due, where: b.where, who: b.who, text: b.text });
    return { ...r0, due: due === null ? null : new Date(due).toISOString(), say: due === null ? "Erinnerung ist gelöscht." : `Ich erinnere dich ${when(due)}.` };
  });

  /** Into the running turn, or as the next message (deliver; `delivery` and `say` tell which).
   *  Its own child: a follow-up, the answer comes back (reportToParent). Any other session: a message
   *  with the header "von Session <Titel>", no answer back (relay). */
  r("POST", "/api/agent/sessions/:id/send", async (req) => {
    const b = await req.body();
    const caller = callerOf(b.caller);
    const own = sessionList().find((x) => x.id === req.params.id)?.parent === caller;
    if (!own) return relay(caller, req.params.id, b.text);
    const { s } = childOf(caller, req.params.id);
    const d = await deliver(s.id, need(b.text, "text"));
    return { ok: d.delivery !== "unclear", id: s.id, ...d };
  });

  /** The orchestrator closes its own child after checking the result against its task (T3: settled in T3 too).
   *  A child still working (running) or waiting for a decision is not closed unless force: true (then the
   *  turn is stopped first). */
  r("POST", "/api/agent/sessions/:id/close", async (req) => {
    const b = await req.body();
    const { s } = childOf(callerOf(b.caller), req.params.id);
    if ((s.state === "running" || s.state === "waiting") && b.force !== true)
      throw new HttpError(409, s.state === "running" ? "Die Unter-Session arbeitet noch. Erst das Ergebnis abwarten (oder force: true, dann wird sie gestoppt)." : "Die Unter-Session wartet auf eine Frage oder Freigabe. Erst beantworten (oder force: true).");
    return brief(await closeSession(s.id, { note: typeof b.note === "string" ? b.note : undefined, force: b.force === true }));
  });

  /** The same message to a session the caller did not start, explicitly (older plugins call this after a 403).
   *  Status and close stay with the parent. */
  r("POST", "/api/agent/sessions/:id/relay", async (req) => {
    const b = await req.body();
    return relay(callerOf(b.caller), req.params.id, b.text);
  });

  r("GET", "/api/agent/wa/chats", (req) => agentChats(req.query.get("q") ?? "", Number(req.query.get("limit") ?? 20) || 20));
  // A send needs Alex' release in the session (his words as approval_quote, logged with the message id); without it
  // the call is refused. `card: true` instead leaves a Freigabe card in the Eingang (optional extra); its result comes
  // back into the calling session as a message.
  onOutboxReport(async (caller, text) => {
    const { s, h } = byId(caller);
    await h.send(s.native, text, s.area);
    markRunning(s.id);
  });
  r("POST", "/api/agent/wa/send", async (req) => {
    const b = await req.body();
    // The asking Hermes session becomes known to Jeff (like a parent), so the result can go back to it.
    let caller: string | null = null;
    if (typeof b.caller === "string" && b.caller) {
      callerOf(b.caller);
      caller = adoptHermes(b.caller, { area: null, profile: typeof b.profile === "string" && b.profile !== "default" ? b.profile : undefined, title: typeof b.callerTitle === "string" ? b.callerTitle : undefined }).id;
    }
    const chat = resolveChat(need(b.chat, "chat"));
    const file = typeof b.file_path === "string" && b.file_path.trim() ? b.file_path.trim() : null;
    const quote = typeof b.approval_quote === "string" ? b.approval_quote.trim() : "";
    const text = typeof b.text === "string" ? b.text : "";
    if (quote) {
      const it = await sendApproved({ chat, text, file, quoted: typeof b.quoted === "string" ? b.quoted : null, caller, agent: config().agent.name || "Jeff", quote, reason: typeof b.reason === "string" ? b.reason : undefined });
      const s = it.sent!;
      return { ...outboxView(it), say: `Gesendet an ${it.chatName}${it.file ? `: „${it.file.name}“` : ""}. Status ${ackWord(s.ack)}.` };
    }
    if (b.card !== true)
      throw new HttpError(428, "Nicht gesendet: Freigabe fehlt. Nenne Alex Empfänger, Text und Dateiname (vorlesbar), warte auf sein Ja in der Session und ruf das Tool dann mit approval_quote (seine Worte wörtlich) auf. Oder card: true für eine Freigabe-Karte in Jeff.");
    const it = await proposeSend({ chat, text: typeof b.text === "string" ? b.text : "", file, quoted: typeof b.quoted === "string" ? b.quoted : null, caller, agent: config().agent.name || "Jeff", reason: typeof b.reason === "string" ? b.reason : undefined });
    const thing = it.file ? `„${it.file.name}“ (${kb(it.file.size)})` : "die Nachricht";
    return { ...outboxView(it), say: `Liegt zur Freigabe in Jeff: ${thing} an ${it.chatName}. Gesendet wird erst, wenn Alex dort auf Senden tippt${caller ? "; das Ergebnis kommt dann hierher" : ""}.` };
  });
  r("GET", "/api/agent/wa/send/:id", (req) => {
    const it = outboxItem(req.params.id);
    if (!it) throw new HttpError(404, "Diese Freigabe gibt es nicht.");
    return outboxView(it);
  });
  r("GET", "/api/agent/wa/messages", (req) => agentMessages(need(req.query.get("id"), "id"), Number(req.query.get("limit") ?? 30) || 30));
}
