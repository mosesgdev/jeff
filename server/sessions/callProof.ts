// Whether an old session is provably a call (scripts/backfill-calls.ts): never by its title or by how much was spoken.
import type { SessionRecord } from "./types.ts";

/** Why it is one, or null. `first`: its stored first message, whole. */
export function callProof(s: Pick<SessionRecord, "harness" | "parent" | "voiceFrom">, first: string): string | null {
  if (s.harness !== "hermes" || s.parent) return null;
  if (s.voiceFrom) return "aus einer Session heraus angerufen";
  // Only behind the hidden context mark: the same words typed or quoted by Alex are no proof.
  const hidden = first.split(/\n+--- Attached Context ---\n/).slice(1).join("\n");
  return /^\[Ansicht in der Jeff-App\]\nDas hat Alex gerade offen, während er mit dir telefoniert\./m.test(hidden) ? "Hinweis des Telefons in der ersten Nachricht" : null;
}
