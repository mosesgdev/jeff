// Spoken messages (Alex, 19 Dec): what dictation wrote down and what GPT Live handed to Jeff is remembered here for
// a few minutes; a message sent to a session that is mostly that text counts as spoken. The server counts them per
// session, and a Hermes session Alex mostly spoke shows up in Meetings as "Gespräch mit Jeff" (server/meetings/talk.ts).
import { post } from "./api.ts";

const KEEP_MS = 15 * 60_000;
let heard: { text: string; at: number }[] = [];

/** Dictation or GPT Live produced this text. */
export function noteSpoken(text: string) {
  const t = text.trim();
  if (!t) return;
  const now = Date.now();
  heard = [...heard.filter((h) => now - h.at < KEEP_MS).slice(-30), { text: t, at: now }];
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Whether most of `text` is spoken text from the last minutes. */
export function spoken(text: string, now = Date.now()): boolean {
  const t = norm(text);
  if (!t) return false;
  let covered = 0;
  for (const h of heard) if (now - h.at < KEEP_MS && t.includes(norm(h.text))) covered += norm(h.text).length;
  return covered * 2 >= t.length;
}

/** The page sent `text` over its own Hermes line: tell the server when it was spoken (a call is sorted by it). */
export function reportSpoken(native: string, text: string) {
  if (spoken(text)) void post("/api/sessions/voice", { native, text }).catch(() => {});
}

export const _resetSpoken = () => void (heard = []);
