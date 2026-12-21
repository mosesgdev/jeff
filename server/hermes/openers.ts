// A new Hermes session's first message, as it went to the gateway, until Hermes has it stored.
// Right after /api/sessions/start the gateway's history can still be empty for a few seconds (Alex, 21 Dec: the
// session opened with an empty transcript and only "arbeitet" in the head). The transcript routes
// (/api/sessions/:id/messages for the phone, /api/hermes/notes for the page) hand this text out as the first
// user turn while the stored history has none; once Hermes has stored a user turn it is dropped, so it never
// shows twice. In memory only: after a restart the stored history has it long since.

const TTL = 15 * 60_000;
const openers = new Map<string, { text: string; at: number }>();

/** native session id → the exact text submitted as its first message (pictures and files staged as refs). */
export function setOpener(native: string, text: string) {
  openers.set(native, { text, at: Date.now() });
  for (const [k, v] of openers) if (Date.now() - v.at > TTL) openers.delete(k);
}

/** The first message to show while the stored history has no user turn yet; null once it has one. */
export function openerFor(native: string, storedHasUser: boolean): string | null {
  const o = openers.get(native);
  if (!o) return null;
  if (storedHasUser || Date.now() - o.at > TTL) {
    openers.delete(native);
    return null;
  }
  return o.text;
}

/** Peek without settling (the page settles it itself against its own copy of the history). */
export const openerText = (native: string) => {
  const o = openers.get(native);
  return o && Date.now() - o.at <= TTL ? o.text : null;
};
