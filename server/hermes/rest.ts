// The Hermes API server (REST): health, model, stored sessions and their history. Live turns go
// over the gateway (client.ts / bridge.ts); this is for lists and stored truth.
import { config } from "../core/config.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { stripNote } from "./note.ts";

export type StoredSession = { id: string; title: string | null; source: string; lastActive: number; messages: number; parent?: string | null };

function base() {
  return config().hermes.baseUrl.replace(/\/$/, "");
}
function headers(extra: Record<string, string> = {}) {
  const env = config().hermes.apiKeyEnv;
  const key = process.env[env];
  if (!key) throw new Error(`Hermes key missing: set ${env}`);
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
}

export async function hermesJson<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(base() + path, { ...init, headers: headers(init.headers as Record<string, string>), signal: init.signal ?? AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Hermes ${init.method ?? "GET"} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

export async function hermesHealth(): Promise<{ ok: boolean; model?: string; error?: string }> {
  try {
    const h = await fetch(base() + "/health", { signal: AbortSignal.timeout(3000) });
    if (!h.ok) return { ok: false, error: `health ${h.status}` };
    const m = await hermesJson<{ data?: { id: string }[] }>("/v1/models", { signal: AbortSignal.timeout(3000) });
    const id = m.data?.find((x) => x.id !== "hermes-agent")?.id; // "hermes-agent" is the alias, not a model
    return { ok: true, model: id };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

const text = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => (p?.type === "text" ? p.text : "")).join("") : "";

export async function storedSession(id: string): Promise<StoredSession | null> {
  try {
    const s = await hermesJson<any>(`/api/sessions/${encodeURIComponent(id)}`);
    const x = s.session ?? s;
    return { id: x.id, title: x.title ?? null, source: x.source, lastActive: Number(x.last_active ?? x.started_at ?? 0), messages: Number(x.message_count ?? 0), parent: x.parent_session_id };
  } catch {
    return null;
  }
}

/** A stored session's messages as Hermes keeps them (tool calls and results included). */
export async function storedRaw(id: string): Promise<any[]> {
  const r = await hermesJson<any>(`/api/sessions/${encodeURIComponent(id)}/messages?inline_images=false`);
  return (r.data ?? r.messages ?? []) as any[];
}

/** User and assistant turns of a stored session, without Jeff's hidden note. */
export async function storedMessages(id: string): Promise<{ role: "user" | "assistant"; text: string }[]> {
  const r = await hermesJson<any>(`/api/sessions/${encodeURIComponent(id)}/messages?inline_images=false`);
  return ownRows(r.data ?? r.messages)
    .filter((m) => (m.role === "user" || m.role === "assistant") && text(m.content).trim())
    .map((m) => ({ role: m.role, text: stripNote(text(m.content)).trimEnd() }));
}
