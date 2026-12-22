// A message this page sent that Hermes may not have stored yet (lib/hermes.ts load). While it is missing from the
// stored history, a read of the chat keeps it at the end and keeps the turn running: without that, a read right after
// sending (back in front, a reload) dropped it from the chat and told the server the turn had ended (Alex, 22 Dec:
// the answer he had read came back into the Eingang).

/** How long a sent message may be missing from the stored history before the page stops waiting for it. */
export const SENT_WAIT = 20_000;

/** `users`: the stored user messages when it was sent (unknown before the chat was read once). */
export type Sent<M> = { msg: M; text: string; at: number; users?: number };

/** Still missing from the stored history: by the number of stored user messages (a message with attachments is
 *  stored with other text than it was sent), and never when its words are already there. */
export function stillSending<M>(sent: Sent<M> | undefined, stored: { users: number; texts: string[] }, now = Date.now()): boolean {
  if (!sent || now - sent.at >= SENT_WAIT) return false;
  const words = sent.text.trim();
  if (words && stored.texts.slice(-3).some((t) => t.includes(words))) return false;
  if (sent.users != null) return stored.users <= sent.users;
  return !!words;
}
