// The Sessions surface over HTTP, shared by the app server (/api/sessions, behind guard.ts) and by a session
// host on another machine (scripts/t3-agent.ts, /sessions, behind its bearer token). remote.ts is its client.
//   GET  <base>            { sessions, hosts }
//   GET  <base>/watch      SSE: "list" whenever the list may have changed
//   GET  <base>/events?id  SSE: one session's SessionEvents (snapshot first)
//   POST <base>/send       { id, text }
//   POST <base>/approve    { id, request, decision: "allow" | "deny" }
//   POST <base>/respond    { id, request, answers: { [question]: answer } }
//   POST <base>/secret     { id, item, answer: { secret } | { values } | { decline: true }, vault?: { title, note?, fields? } }
//                          (never logged; with vault the host also files the value in 1Password, see SessionsApi.vault)
//   POST <base>/act        { id, type: settle | unsettle | archive | unarchive | visit | snooze, until? }
//   POST <base>/stop       { id }
//   POST <base>/fork       { id, side?, title? } -> { id } (a copy of the session; side = a side chat under it)
import type { IncomingMessage, ServerResponse } from "node:http";
import { sessionId, splitId, type SecretAnswer, type SessionAdapter, type SessionSummary } from "./types.ts";

/** A secret card's answer from a request body, or null when it is not one. Errors never echo the value. */
export function secretAnswer(a: unknown): SecretAnswer | null {
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  const o = a as Record<string, unknown>;
  if (o.decline === true) return { decline: true };
  if (typeof o.secret === "string" && o.secret.trim() && o.secret.length <= 64_000) return { secret: o.secret.trim() };
  if (o.values && typeof o.values === "object" && !Array.isArray(o.values)) {
    const e = Object.entries(o.values as Record<string, unknown>);
    if (e.length && e.length <= 8 && e.every(([k, v]) => k.length <= 200 && typeof v === "string" && v.trim() && v.length <= 64_000)) return { values: Object.fromEntries(e.map(([k, v]) => [k, (v as string).trim()])) };
  }
  return null;
}

/** Where a saved secret is also filed: the title of the new entry, a note, and the card's fields (labels and
 *  which ones are secret) so a several-value answer keeps its shape. */
export type VaultCopy = { title: string; note?: string; fields?: { name: string; label: string; secret?: boolean }[] };

export function vaultCopy(v: unknown): VaultCopy | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const title = typeof o.title === "string" ? o.title.trim().slice(0, 200) : "";
  if (!title) return null;
  const fields = Array.isArray(o.fields)
    ? (o.fields as Record<string, unknown>[]).slice(0, 8).filter((f) => f && typeof f.name === "string").map((f) => ({ name: String(f.name).slice(0, 200), label: String(f.label ?? f.name).slice(0, 200), secret: f.secret === false ? false : undefined }))
    : undefined;
  return { title, note: typeof o.note === "string" ? o.note.slice(0, 2000) : undefined, fields };
}

export interface SessionsApi {
  adapters: SessionAdapter[];
  /** Files a saved secret in a password manager as well (the T3 agent: the user's own 1Password account). */
  vault?: (copy: VaultCopy, answer: Exclude<SecretAnswer, { decline: true }>) => Promise<{ id: string }>;
  /** Applied to every summary on its way out (the app server adds the area). */
  decorate?: (s: SessionSummary) => SessionSummary;
}

const json = (res: ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

function sse(req: IncomingMessage, res: ServerResponse): (data: unknown) => void {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(": ok\n\n");
  const beat = setInterval(() => res.write(": beat\n\n"), 20_000);
  req.on("close", () => clearInterval(beat));
  return (data) => void res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export async function listSessions(api: SessionsApi): Promise<{ sessions: SessionSummary[]; hosts: { id: string; harness: string; live: boolean; error?: string }[] }> {
  const hosts: { id: string; harness: string; live: boolean; error?: string }[] = [];
  const sessions: SessionSummary[] = [];
  await Promise.all(
    api.adapters.map(async (a) => {
      try {
        const rows = await a.list();
        sessions.push(...rows.map((s) => (api.decorate ? api.decorate(s) : s)));
        hosts.push({ id: a.id, harness: a.harness, live: a.live() });
      } catch (e) {
        hosts.push({ id: a.id, harness: a.harness, live: false, error: (e as Error).message });
      }
    }),
  );
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions, hosts };
}

/** Serves `base` and below. Returns false for any other path. The caller has already checked who is asking. */
export async function serveSessions(api: SessionsApi, base: string, req: IncomingMessage, res: ServerResponse, readBody: (req: IncomingMessage) => Promise<any>): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return false;
  const sub = url.pathname.slice(base.length);
  const find = (id: unknown) => {
    const [aid, native] = splitId(String(id ?? ""));
    const a = api.adapters.find((x) => x.id === aid);
    return a && native ? { a, native } : null;
  };
  try {
    if (req.method === "GET" && sub === "") return json(res, 200, await listSessions(api)), true;
    if (req.method === "GET" && sub === "/watch") {
      const push = sse(req, res);
      const offs = api.adapters.map((a) => a.watch(() => push({ type: "list" })));
      req.on("close", () => offs.forEach((f) => f()));
      return true;
    }
    if (req.method === "GET" && sub === "/events") {
      const t = find(url.searchParams.get("id"));
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      const push = sse(req, res);
      const off = t.a.follow(t.native, (e) => {
        if ((e.type === "snapshot" || e.type === "session") && e.session && api.decorate) push({ ...e, session: api.decorate(e.session) });
        else push(e);
      });
      req.on("close", off);
      return true;
    }
    if (req.method === "POST" && sub === "/unqueue") {
      const body = await readBody(req);
      const t = find(body.id);
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      if (!t.a.unqueue || typeof body.run !== "string" || !body.run) return json(res, 400, { error: "run fehlt" }), true;
      await t.a.unqueue(t.native, body.run);
      return json(res, 200, { ok: true }), true;
    }
    if (req.method === "POST" && sub === "/fork") {
      const body = await readBody(req);
      const t = find(body.id);
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      if (!t.a.fork) return json(res, 400, { error: "Diese Session lässt sich nicht kopieren" }), true;
      const native = await t.a.fork(t.native, { side: body.side === true, title: typeof body.title === "string" ? body.title : undefined });
      return json(res, 200, { id: sessionId(t.a.id, native) }), true;
    }
    if (req.method === "POST" && sub === "/act") {
      const body = await readBody(req);
      const t = find(body.id);
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      if (!t.a.act) return json(res, 400, { error: "Diese Session kennt das nicht" }), true;
      const type = String(body.type ?? "");
      if (type === "snooze") {
        const until = Number(body.until);
        if (!Number.isFinite(until) || until < Date.now()) return json(res, 400, { error: "until: Zeitpunkt in der Zukunft (ms)" }), true;
        await t.a.act(t.native, { type, until });
      } else if (["settle", "unsettle", "archive", "unarchive", "visit"].includes(type)) await t.a.act(t.native, { type: type as "settle" });
      else return json(res, 400, { error: "type: settle | unsettle | archive | unarchive | visit | snooze" }), true;
      return json(res, 200, { ok: true }), true;
    }
    if (req.method === "POST" && sub === "/secret") {
      const body = await readBody(req);
      const t = find(body.id);
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      if (!t.a.secret) return json(res, 400, { error: "Diese Session nimmt keine Secrets an" }), true;
      const answer = secretAnswer(body.answer);
      if (!answer || typeof body.item !== "string" || !body.item) return json(res, 400, { error: "item und answer: { secret } | { values } | { decline: true }" }), true;
      await t.a.secret(t.native, body.item, answer);
      // T3 has it; the 1Password copy comes second, so a refused Touch ID never costs the agent its secret.
      const copy = "decline" in answer ? null : vaultCopy(body.vault);
      if (copy && !api.vault) return json(res, 200, { ok: true, vault: { error: "Dieser Rechner legt nichts in 1Password ab" } }), true;
      if (copy && api.vault) {
        const v = await api.vault(copy, answer as Exclude<SecretAnswer, { decline: true }>).then((r) => ({ id: r.id }), (e: Error) => ({ error: e.message.slice(0, 300) }));
        return json(res, 200, { ok: true, vault: v }), true;
      }
      return json(res, 200, { ok: true }), true;
    }
    if (req.method === "POST" && (sub === "/send" || sub === "/approve" || sub === "/respond" || sub === "/stop")) {
      const body = await readBody(req);
      const t = find(body.id);
      if (!t) return json(res, 404, { error: "Session nicht gefunden" }), true;
      if (sub === "/send") await t.a.send(t.native, String(body.text ?? ""));
      else if (sub === "/approve") {
        if (body.decision !== "allow" && body.decision !== "deny") return json(res, 400, { error: "decision: allow | deny" }), true;
        await t.a.approve(t.native, String(body.request ?? ""), body.decision);
      } else if (sub === "/respond") {
        const answers = body.answers;
        if (!t.a.respond) return json(res, 400, { error: "Diese Session nimmt keine Antworten auf Fragen an" }), true;
        if (!answers || typeof answers !== "object" || Array.isArray(answers)) return json(res, 400, { error: "answers: { Frage: Antwort }" }), true;
        await t.a.respond(t.native, String(body.request ?? ""), Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, String(v)])));
      } else await t.a.stop(t.native);
      return json(res, 200, { ok: true }), true;
    }
    return json(res, 404, { error: "not found" }), true;
  } catch (e) {
    if (!res.headersSent) json(res, 502, { error: (e as Error).message });
    else res.end();
    return true;
  }
}
