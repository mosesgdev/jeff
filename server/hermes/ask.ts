// POST /api/ask: one turn with Jeff about an Eingang item (the Fokus margin). The server runs it on
// its own gateway client and answers with the whole reply, so the page needs no streaming for it.
// Each item keeps its own small Hermes session (`chat`), so follow-ups have the context.
import { HttpError, need, route } from "../core/http.ts";
import { gatewayClient } from "./client.ts";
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
    const text = need(b.text, "text");
    const gw = gatewayClient();
    let chat: string = typeof b.chat === "string" && b.chat ? b.chat : "";
    if (!chat) {
      const r = await gw.rpc<any>("session.create", { source: "gui", title: `Jeff · ${String(b.title ?? "Eingang").slice(0, 60)} · ${new Date().toISOString().slice(0, 16)}`, request_id: crypto.randomUUID() });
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
        else if (e.type === "message.complete") (clearTimeout(timer), off(), resolve(stripNote(textOf(p.text ?? p.content)) || out));
        else if (e.type === "turn.error" || e.type === "error") (clearTimeout(timer), off(), reject(new Error(String(p.message ?? p.error ?? "Fehler"))));
      });
    });
    const context = typeof b.context === "string" && b.context.trim() ? CONTEXT_MARKER + b.context.trim() : "";
    await gw.submit(rt, text + context);
    return { chat, text: (await reply).trim() };
  });
}
