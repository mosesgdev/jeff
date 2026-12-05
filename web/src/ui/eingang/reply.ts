// Answering an Eingang item right where it came from: a Buzz DM or thread (posted with Alex's own key,
// never as Jeff) or a mail thread (sent from his mailbox). Only on his explicit send, after the 8 s hold.
import { buzzSend, buzzStatus } from "../../lib/buzz.ts";
import { mailSend } from "../../lib/mail.ts";
import type { Item } from "./model.ts";

let buzzName: string | null = null;
void buzzStatus()
  .then((s) => (buzzName = s.communities.find((c) => c.userName)?.userName ?? null))
  .catch(() => {});

export interface ReplyTarget {
  /** Who the reply goes to, for the composer and the toggle. */
  who: string;
  network: string;
  placeholder: string;
  /** The held toast's text. */
  label: string;
  send: (text: string) => Promise<unknown>;
}

export function replyTarget(it: Item): ReplyTarget | null {
  const o = it.open;
  const b = it.body;
  if (o?.to === "buzz" && b.k === "chat" && o.c && o.ch) {
    // A DM is answered in the DM; a channel message in its thread.
    const root = b.dm ? undefined : (o.root ?? o.id);
    const as = buzzName ? `, als ${buzzName}` : "";
    const where = b.dm ? b.channel : `Thread in ${b.channel}`;
    return { who: b.channel, network: "Buzz", placeholder: `Antwort ${b.dm ? "an " + b.channel : "im " + where}${as}`, label: `Antwort ${b.dm ? "an " + b.channel : "im " + where} wird gesendet`, send: (t) => buzzSend(o.c, o.ch, t, root) };
  }
  if (o?.to === "mail" && b.k === "mail" && o.thread && b.addr) {
    return { who: b.to, network: "Mail", placeholder: `Antwort an ${b.to}`, label: `Antwort an ${b.to} wird gesendet`, send: (t) => mailSend(o.box, { to: b.addr!, body: t, reply: { thread: o.thread! } }) };
  }
  return null;
}
