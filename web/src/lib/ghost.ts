// The Wegwerf-Chat (Alex, 29 Dec; server/sessions/index.ts endGhost, PRODUCT.md "Wegwerf-Chat"): whether the empty new
// chat starts as one, and the one that is open. The ghost button and the start composer share it, so they can stand
// anywhere on a page (ui/views/Ghost.tsx).
import { useSyncExternalStore } from "react";
import { keptFiles, MAX_FILES } from "./attach.ts";
import type { Attachment } from "./hermes.ts";
import type { Session } from "./sessions.ts";

let on = false;
const fns = new Set<() => void>();
export const ghostMode = () => on;
export function setGhostMode(v: boolean) {
  if (v === on) return;
  on = v;
  fns.forEach((f) => f());
}
export const useGhostMode = () => useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), ghostMode, () => false);

/** The open one, or undefined (the server keeps at most one; the newest wins while a list is on its way). */
export const openGhost = (all: Session[]) => all.filter((s) => s.ghost && !s.ghostEnded && !s.side).sort((a, b) => b.createdAt - a.createdAt)[0];

/** What stands in the start composer (null: nothing there). It goes along into the open chat: the words into its draft
 *  (Session.tsx draftKey), the files into what is kept for its composer (attach.ts keptFiles). */
export const ghostField = { get: (): { text: string; files: Attachment[]; loading: boolean } | null => null };

/** Takes everything along, or nothing and says why: then it stays in the start composer. */
export function carryDraft(id: string): string | null {
  const x = ghostField.get();
  if (!x) return null;
  const had = keptFiles.get(id) ?? [];
  if (x.loading) return "Der Anhang lädt noch. Danach kommt er mit in den Wegwerf-Chat.";
  if (x.files.length && had.length + x.files.length > MAX_FILES) return `In den offenen Wegwerf-Chat passen höchstens ${MAX_FILES} Anhänge.`;
  if (x.text.trim()) {
    try {
      const key = `jeff-draft:${id}`;
      const old = localStorage.getItem(key);
      localStorage.setItem(key, old?.trim() ? `${old}\n\n${x.text}` : x.text);
    } catch {
      return "Der Text ließ sich nicht mitnehmen. Er steht noch im Feld.";
    }
  }
  if (x.files.length) keptFiles.set(id, [...had, ...x.files]);
  return null;
}
