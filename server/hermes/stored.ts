// Hermes' own rows of a session from its state.db, read-only and without its gateway (asking it would resume the
// session, and it gives only what the model still sees). When Hermes compacts a long conversation, the older messages
// stay as rows with active = 0, compacted = 1: they were said and count here. Rows that are neither were taken back.
// Tool output is never read. The summary Hermes writes for the model is cut by ownRows (web/src/lib/compaction.ts).
import { stateDb } from "../context/index.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { stripNote } from "./note.ts";
import { DEFAULT_PROFILE } from "./runtime.ts";

/** The session's messages of both, oldest first; null only when there is no state.db. */
export function storedRows(native: string, profile?: string): any[] | null {
  const db = stateDb(profile || DEFAULT_PROFILE);
  if (!db) return null;
  return db.prepare("SELECT role, content, timestamp, display_kind, _compressed_summary, message_uid FROM messages WHERE session_id = ? AND role IN ('user','assistant') AND (active = 1 OR compacted = 1) ORDER BY id").all(native) as any[];
}

/** Every answer of Jeff in the session, also from before a compaction; null when state.db has nothing of it. */
export function storedAnswers(native: string, profile?: string): string[] | null {
  const rows = storedRows(native, profile);
  if (!rows?.length) return null;
  return ownRows(rows)
    .filter((m) => m.role === "assistant" && !m.display_kind && typeof m.content === "string")
    .map((m) => stripNote(m.content).trim())
    .filter(Boolean);
}
