// WhatsApp sends from agents (Hermes plugin tool jeff_whatsapp_send). The release is Alex' own word in the session
// (Alex, 21 Dec: he often answers by voice in the car, hands on the wheel): the agent first tells him recipient, text
// and file name, he says yes ("ja, schick"), and only then the agent calls the tool with `approval_quote`, his words
// verbatim. The send goes out at once; quote, caller, chat, file and the message id read back from the service go
// into an append-only audit log (data/wa-send-audit.jsonl). Works the same from text and voice sessions.
// A Freigabe card in the Eingang (Senden/Verwerfen) is an optional extra for when Alex wants to look first
// (`card: true`), never a precondition.
//
//   GET  /api/wa/outbox                    the cards that wait (also live: wa.outbox)
//   POST /api/wa/outbox/decide {id, send}  Alex' tap on a card (app routes only; the agent token cannot reach these)
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { dataPath } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { onHello, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { checkFile, deliver, onWaAck, waChatName, type WaSent } from "./index.ts";

export type WaOutFile = { path: string; name: string; size: number; mimetype: string; kind: "image" | "video" | "document" };
export type WaOut = {
  id: string;
  chat: string;
  chatName: string;
  text: string;
  quoted?: string | null;
  file?: WaOutFile | null;
  /** The Hermes session that asked (Jeff session key), where the result goes back. */
  caller?: string | null;
  agent: string;
  /** Why, in the agent's words (shown on the card). */
  reason?: string;
  at: number;
  status: "pending" | "sending" | "sent" | "discarded" | "failed";
  decidedAt?: number;
  /** The release: Alex' words in the session (`quote`, via: "session") or his tap on the card (via: "card"). */
  approval?: { via: "session" | "card"; quote: string; at: number };
  sent?: WaSent;
  error?: string;
};

const MAX_PENDING = 30;
const ACK_WAIT = 20_000;

const store = new JsonFile<{ items: WaOut[] }>("wa-outbox.json", { items: [] });
export const _testResetOutbox = () => void (store.value = { items: [] });

/** What the app shows: cards that wait or are on their way. */
export const outboxPending = () => store.value.items.filter((x) => x.status === "pending" || x.status === "sending");
const changed = () => publish({ t: "wa.outbox", items: outboxPending() });
const save = (it: WaOut, patch: Partial<WaOut>) => {
  store.update((v) => (v.items = v.items.map((x) => (x.id === it.id ? Object.assign(it, patch) : x))));
  changed();
};

/** The result goes back to the asking session (set by server/sessions/agent.ts: no import cycle). */
let report: (caller: string, text: string) => Promise<void> = async () => {};
export const onOutboxReport = (fn: typeof report) => void (report = fn);

const ACK_DE = ["ausstehend", "gesendet", "zugestellt", "gelesen", "abgespielt"];
export const ackWord = (n: number) => ACK_DE[n] ?? `Status ${n}`;
const what = (it: WaOut) => (it.file ? `${it.file.kind === "image" ? "Bild" : it.file.kind === "video" ? "Video" : "Dokument"} „${it.file.name}“` : "Nachricht");
export const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB`);

/** A send for Alex to release: the chat must be a WhatsApp jid, a file must be one the server may send. */
export async function proposeSend(p: { chat: string; text: string; file?: string | null; quoted?: string | null; caller?: string | null; agent: string; reason?: string }): Promise<WaOut> {
  if (!/^[0-9A-Za-z.:_-]{3,80}@(s\.whatsapp\.net|g\.us|lid)$/.test(p.chat)) throw new HttpError(400, "chat: eine WhatsApp-Chat-Id (…@s.whatsapp.net oder …@g.us), siehe jeff_whatsapp_chats.");
  const text = p.text.slice(0, 4000);
  const file = p.file ? await checkFile(p.file) : null;
  if (!file && !text.trim()) throw new HttpError(400, "Nichts zu senden: text oder file_path fehlt.");
  if (outboxPending().length >= MAX_PENDING) throw new HttpError(429, `Es warten schon ${MAX_PENDING} Freigaben in Jeff. Erst die abarbeiten lassen.`);
  const it: WaOut = {
    id: randomBytes(6).toString("hex"),
    chat: p.chat,
    chatName: waChatName(p.chat),
    text,
    quoted: p.quoted || null,
    file: file ? { path: file.path, name: file.name, size: file.size, mimetype: file.mimetype, kind: file.kind } : null,
    caller: p.caller ?? null,
    agent: p.agent.slice(0, 64),
    reason: p.reason?.slice(0, 500) || undefined,
    at: Date.now(),
    status: "pending",
  };
  store.update((v) => (v.items = [...v.items, it].slice(-300)));
  changed();
  return it;
}

export const outboxItem = (id: string) => store.value.items.find((x) => x.id === id);

/** Delivery receipts of messages sent from here; the first "delivered" (or the wait) sends the report. */
const waiting = new Map<string, () => void>();
onWaAck((msg, ack) => {
  const it = store.value.items.find((x) => x.sent?.id === msg);
  if (!it?.sent || ack <= it.sent.ack) return;
  save(it, { sent: { ...it.sent, ack } });
  if (ack >= 2) waiting.get(msg)?.();
});
const delivered = (msg: string, ms: number) =>
  new Promise<void>((ok) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      waiting.delete(msg);
      ok();
    }
    waiting.set(msg, done);
  });

/** One line per send attempt: who released it with which words, what went where, the message id (or the error). */
function audit(it: WaOut) {
  const line = { at: new Date().toISOString(), id: it.id, status: it.status, chat: it.chat, chatName: it.chatName, text: it.text, file: it.file ? { path: it.file.path, name: it.file.name, size: it.file.size, mimetype: it.file.mimetype } : null, caller: it.caller ?? null, agent: it.agent, approval: it.approval ?? null, message: it.sent ? { id: it.sent.id, type: it.sent.type, filename: it.sent.filename, ack: it.sent.ack } : null, error: it.error ?? null };
  try {
    appendFileSync(dataPath("wa-send-audit.jsonl"), JSON.stringify(line) + "\n", { mode: 0o600 });
  } catch (e) {
    console.error("[wa] audit log:", (e as Error).message);
  }
}

/** A message Alex released in the session: `quote` is his answer, verbatim. Sent now, read back, logged; waits a
 *  few seconds for the delivery ack so the agent can say "zugestellt". */
export async function sendApproved(p: { chat: string; text: string; file?: string | null; quoted?: string | null; caller?: string | null; agent: string; quote: string; reason?: string }, ackWait = 8_000): Promise<WaOut> {
  const quote = p.quote.trim().slice(0, 500);
  if (quote.length < 2) throw new HttpError(400, "approval_quote: Alex' Freigabe wörtlich aus der Session (z. B. „ja, schick“).");
  if (!/^[0-9A-Za-z.:_-]{3,80}@(s\.whatsapp\.net|g\.us|lid)$/.test(p.chat)) throw new HttpError(400, "chat: eine WhatsApp-Chat-Id (…@s.whatsapp.net oder …@g.us), siehe jeff_whatsapp_chats.");
  const text = p.text.slice(0, 4000);
  const file = p.file ? await checkFile(p.file) : null;
  if (!file && !text.trim()) throw new HttpError(400, "Nichts zu senden: text oder file_path fehlt.");
  const it: WaOut = {
    id: randomBytes(6).toString("hex"),
    chat: p.chat,
    chatName: waChatName(p.chat),
    text,
    quoted: p.quoted || null,
    file: file ? { path: file.path, name: file.name, size: file.size, mimetype: file.mimetype, kind: file.kind } : null,
    caller: p.caller ?? null,
    agent: p.agent.slice(0, 64),
    reason: p.reason?.slice(0, 500) || undefined,
    at: Date.now(),
    status: "sending",
    decidedAt: Date.now(),
    approval: { via: "session", quote, at: Date.now() },
  };
  store.update((v) => (v.items = [...v.items, it].slice(-300)));
  try {
    const sent = await deliver({ chat: it.chat, text: it.text, quoted: it.quoted ?? undefined, file: it.file ? { path: it.file.path, name: it.file.name, mimetype: it.file.mimetype } : undefined });
    save(it, { status: "sent", sent });
    audit(it);
    if (sent.ack < 2) await delivered(sent.id, ackWait);
    return outboxItem(it.id) ?? it;
  } catch (e: any) {
    const error = String(e?.message ?? e).slice(0, 300);
    save(it, { status: "failed", error });
    audit(it);
    throw new HttpError(e instanceof HttpError ? e.status : 502, error);
  }
}

/** Alex' tap on an optional card: send (then read back and report) or drop. Resolves once sent or dropped. */
export async function decideSend(id: string, send: boolean, ackWait = ACK_WAIT): Promise<WaOut> {
  const it = outboxItem(id);
  if (!it || it.status !== "pending") throw new HttpError(404, it ? "Diese Freigabe ist schon entschieden." : "Diese Freigabe gibt es nicht mehr.");
  if (!send) {
    save(it, { status: "discarded", decidedAt: Date.now() });
    audit(it);
    if (it.caller) void report(it.caller, `[WhatsApp-Freigabe] Alex hat verworfen: ${what(it)} an ${it.chatName}. Nichts gesendet.`).catch(() => {});
    return it;
  }
  save(it, { status: "sending", decidedAt: Date.now(), approval: { via: "card", quote: "Senden auf der Freigabe-Karte getippt", at: Date.now() } });
  try {
    const sent = await deliver({ chat: it.chat, text: it.text, quoted: it.quoted ?? undefined, file: it.file ? { path: it.file.path, name: it.file.name, mimetype: it.file.mimetype } : undefined });
    save(it, { status: "sent", sent });
    audit(it);
    if (it.caller) {
      const caller = it.caller;
      void (async () => {
        if (sent.ack < 2) await delivered(sent.id, ackWait);
        const s = outboxItem(id)?.sent ?? sent;
        await report(caller, `[WhatsApp-Freigabe] Alex hat freigegeben, gesendet an ${it.chatName}: ${what(it)}${it.text ? ` mit Text „${it.text.slice(0, 120)}${it.text.length > 120 ? "…" : ""}“` : ""}. Nachricht-ID ${s.id}, Typ ${s.type}${s.filename ? `, Datei ${s.filename}` : ""}, Status ${ackWord(s.ack)}.`);
      })().catch(() => {});
    }
  } catch (e: any) {
    const error = String(e?.message ?? e).slice(0, 300);
    save(it, { status: "failed", error });
    audit(it);
    if (it.caller) void report(it.caller, `[WhatsApp-Freigabe] Senden an ${it.chatName} ging nicht: ${error}`).catch(() => {});
    throw new HttpError(e instanceof HttpError ? e.status : 502, error);
  }
  return it;
}

/** What the agent sees of one of its sends. */
export const outboxView = (it: WaOut) => ({
  id: it.id,
  status: it.status,
  chat: it.chat,
  chatName: it.chatName,
  text: it.text,
  file: it.file ? { name: it.file.name, size: it.file.size, mimetype: it.file.mimetype, kind: it.file.kind } : null,
  ...(it.sent ? { message: { id: it.sent.id, type: it.sent.type, filename: it.sent.filename, ack: it.sent.ack, ackText: ackWord(it.sent.ack), at: new Date(it.sent.at).toISOString() } } : {}),
  ...(it.approval ? { approval: { via: it.approval.via, quote: it.approval.quote, at: new Date(it.approval.at).toISOString() } } : {}),
  ...(it.error ? { error: it.error } : {}),
});

export function outboxRoutes() {
  onHello(() => ({ t: "wa.outbox", items: outboxPending() }));
  route("GET", "/api/wa/outbox", () => ({ items: outboxPending() }));
  route("POST", "/api/wa/outbox/decide", async (req) => {
    const b = await req.body();
    const it = await decideSend(need(b.id, "id"), b.send === true);
    return outboxView(it);
  });
}
