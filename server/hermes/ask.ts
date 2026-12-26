// POST /api/ask: one turn with Jeff about an Eingang item (the Fokus margin). The server runs it on
// its own gateway client and answers with the whole reply, so the page needs no streaming for it.
// Each item keeps its own small Hermes session (`chat`), so follow-ups have the context.
import { HttpError, need, route } from "../core/http.ts";
import { gatewayClient } from "./client.ts";
import { ownText } from "../../web/src/lib/compaction.ts";
import { stripNote } from "./note.ts";

const CONTEXT_MARKER = "\n\n[Jeff · Ding im Eingang]\n";
const runtimes = new Map<string, string>(); // stored → runtime
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");

async function runtimeFor(chat: string) {
  const known = runtimes.get(chat);
  if (known) return known;
  const r = await gatewayClient().rpc<any>("session.resume", { session_id: chat });
  const rt = String(r.session_id ?? chat);
  runtimes.set(chat, rt);
  return rt;
}

export function askRoutes() {
  gatewayClient().onReconnect(() => runtimes.clear());

  route("POST", "/api/ask", async (req) => {
    const b = await req.body();
    return askJeff({ text: need(b.text, "text"), chat: typeof b.chat === "string" ? b.chat : "", title: String(b.title ?? "Eingang"), context: typeof b.context === "string" ? b.context : "" });
  });
}

/** One turn with Jeff on the server's own gateway client; the whole reply comes back at once. */
/** `model` (and `effort`) pin a cheaper model for this one chat (Hermes' per-session override, never a config
 *  write); without them the chat runs on Jeff's own model. */
export async function askJeff(o: { text: string; chat?: string; title: string; context?: string; marker?: string; model?: string; effort?: string }): Promise<{ chat: string; text: string }> {
  const gw = gatewayClient();
  let chat = o.chat ?? "";
  if (!chat) {
    // Hermes treats a title as the chat's identity: two asks with the same title in the same minute landed in one
    // chat (and on its model). The short random tail keeps every new chat its own.
    const r = await gw.rpc<any>("session.create", { source: "gui", title: `Jeff · ${o.title.slice(0, 60)} · ${new Date().toISOString().slice(0, 16)} · ${crypto.randomUUID().slice(0, 4)}`, request_id: crypto.randomUUID(), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { reasoning_effort: o.effort } : {}) });
    chat = String(r.stored_session_id ?? r.session_id);
    runtimes.set(chat, String(r.session_id ?? chat));
  }
  const rt = await runtimeFor(chat);
  const reply = new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => (off(), reject(new HttpError(504, "Jeff hat nicht rechtzeitig geantwortet"))), 180_000);
    const off = gw.onEvent((e) => {
      if (e.session_id !== rt) return;
      const p = e.payload ?? {};
      if (e.type === "message.delta" && typeof p.text === "string") out += p.text;
      else if (e.type === "message.complete") (clearTimeout(timer), off(), resolve(stripNote(ownText(textOf(p.text ?? p.content))) || ownText(out)));
      else if (e.type === "turn.error" || e.type === "error") (clearTimeout(timer), off(), reject(new Error(String(p.message ?? p.error ?? "Fehler"))));
    });
  });
  const context = o.context?.trim() ? (o.marker ?? CONTEXT_MARKER) + o.context.trim() : "";
  await gw.submit(rt, o.text + context);
  return { chat, text: (await reply).trim() };
}
