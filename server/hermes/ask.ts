// One turn with Jeff in a small Hermes session of its own, on the server's gateway client; the whole reply comes back
// at once, so nobody needs streaming for it. Used by "Jeff fragen" (server/asks, chats Alex leads) and by the automatic
// drafts and summaries (server/eingang/replies.ts, server/mail/jeff.ts), which nobody continues.
import { HttpError } from "../core/http.ts";
import { gatewayClient } from "./client.ts";
import { ownText } from "../../web/src/lib/compaction.ts";
import { ASK_NOTE } from "../../web/src/lib/appNote.ts";
import { stripNote } from "./note.ts";

const runtimes = new Map<string, string>(); // stored → runtime
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");

async function runtimeFor(chat: string) {
  const known = runtimes.get(chat);
  if (known) return known;
  const r = await gateway().rpc<any>("session.resume", { session_id: chat });
  const rt = String(r.session_id ?? chat);
  runtimes.set(chat, rt);
  return rt;
}

let hooked = false;
/** A reconnect forgets runtime ids. */
function gateway() {
  const gw = gatewayClient();
  if (!hooked) (hooked = true), gw.onReconnect(() => runtimes.clear());
  return gw;
}

/** A chat as Hermes has it now: its stored messages and whether a turn runs. */
export async function hermesChat(chat: string): Promise<{ messages: any[]; running: boolean }> {
  const r = await gateway().rpc<any>("session.resume", { session_id: chat }, 30_000);
  runtimes.set(chat, String(r.session_id ?? chat));
  return { messages: r.messages ?? [], running: !!r.running };
}

/** One turn with Jeff on the server's own gateway client; the whole reply comes back at once. */
/** `model` (and `effort`) pin a cheaper model for this one chat (Hermes' per-session override, never a config
 *  write); without them the chat runs on Jeff's own model. */
export async function askJeff(o: { text: string; chat?: string; title: string; context?: string; marker?: string; model?: string; effort?: string; /** Hermes took the question (a new chat has its id by now) */ onSent?: (chat: string) => void }): Promise<{ chat: string; text: string }> {
  const gw = gateway();
  let chat = o.chat ?? "";
  if (!chat) {
    // Hermes treats a title as the chat's identity: two asks with the same title in the same minute landed in one
    // chat (and on its model). The short random tail keeps every new chat its own.
    const r = await gw.rpc<any>("session.create", { source: "gui", title: `Jeff · ${o.title.slice(0, 60)} · ${new Date().toISOString().slice(0, 16)} · ${crypto.randomUUID().slice(0, 4)}`, request_id: crypto.randomUUID(), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { reasoning_effort: o.effort } : {}) });
    chat = String(r.stored_session_id ?? r.session_id);
    runtimes.set(chat, String(r.session_id ?? chat));
  }
  const rt = await runtimeFor(chat);
  let drop = () => {};
  const reply = new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => (off(), reject(new HttpError(504, "Jeff hat nicht rechtzeitig geantwortet"))), 180_000);
    drop = () => (clearTimeout(timer), off());
    const off = gw.onEvent((e) => {
      if (e.session_id !== rt) return;
      const p = e.payload ?? {};
      if (e.type === "message.delta" && typeof p.text === "string") out += p.text;
      else if (e.type === "message.complete") (clearTimeout(timer), off(), resolve(stripNote(ownText(textOf(p.text ?? p.content))) || ownText(out)));
      else if (e.type === "turn.error" || e.type === "error") (clearTimeout(timer), off(), reject(new Error(String(p.message ?? p.error ?? "Fehler"))));
    });
  });
  const context = o.context?.trim() ? (o.marker ?? ASK_NOTE) + o.context.trim() : "";
  try {
    await gw.submit(rt, o.text + context);
  } catch (e) {
    drop();
    runtimes.delete(chat); // the runtime id may be stale: the next try resumes the chat
    throw e;
  }
  o.onSent?.(chat);
  return { chat, text: (await reply).trim() };
}
