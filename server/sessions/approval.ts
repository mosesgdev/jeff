// The full text of an open approval (Freigabe), next to the one-line preview. The preview is cut at 200
// characters for lists; a device that offers "Freigeben" (the Apple Watch, ios/JeffWatch) must show Alex the
// whole text first, so it gets it here, line breaks kept. Only while the session waits for that approval.
import type { SessionRecord } from "./types.ts";

/** Longest text kept (a whole message to approve fits; a runaway command does not fill the registry). */
export const APPROVAL_MAX = 8000;

/** The approval's full text from Hermes' approval.request payload; null when there is none or it is too long to
 *  be shown in full (then nothing offers "Freigeben" without opening the session). */
export function approvalText(p: { description?: unknown; command?: unknown }): string | null {
  const raw = typeof p.description === "string" && p.description.trim() ? p.description : typeof p.command === "string" ? p.command : "";
  const t = raw.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  return t && t.length <= APPROVAL_MAX ? t : null;
}

/** The approval text lives only as long as the waiting state that carries it: any other state, or a new wait
 *  without one (a question), drops it. Changes `patch` in place. */
export function scopeApproval(patch: Partial<SessionRecord>) {
  if (patch.state && (patch.state !== "waiting" || !("approval" in patch))) patch.approval = undefined;
}
