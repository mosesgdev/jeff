// The rules of the usage display, without I/O: which windows each account shows, and when a number still counts.
// `used` is always percent used (0 to 100), never what is left and never a share.
import { merge, type UsageReading, type UsageWindow } from "../../agent/usage.ts";

export { merge };
export type { UsageReading, UsageWindow };
export type UsageKind = "session" | "week";
export type UsageAccount = {
  id: string;
  label: string;
  provider: "claude" | "openai";
  windows: {
    kind: UsageKind;
    /** null = not available (missing, too old, or its reset has passed). Never an old number, never 0 instead. */
    used: number | null;
    resetsAt: number | null;
    /** When the source said it. */
    fetchedAt: number | null;
    /** The number counts until then; the launcher drops it by itself when it was not refreshed. */
    validUntil: number | null;
  }[];
};

/** The accounts of the launcher's strip, in its order. */
export const ACCOUNTS: { id: string; label: string; provider: UsageAccount["provider"]; kinds: UsageKind[] }[] = [
  { id: "team-immo", label: "team-immo", provider: "claude", kinds: ["session", "week"] },
  { id: "team-make", label: "team-make", provider: "claude", kinds: ["session", "week"] },
  { id: "codex", label: "Codex", provider: "openai", kinds: ["week"] },
];

/** A number older than this is no longer shown as the current one. With the launcher open (it asks every 5 minutes) an
 *  account without a session is asked again after 10 to 15 minutes; 30 also bridges one question that failed, so the strip
 *  does not jump between a number and "nicht verfügbar". */
export const STALE_MS = 30 * 60_000;

export function view(readings: Record<string, UsageReading | undefined>, now = Date.now()): UsageAccount[] {
  return ACCOUNTS.map(({ id, label, provider, kinds }) => ({
    id,
    label,
    provider,
    windows: kinds.map((kind) => {
      const r = readings[id];
      const w = r?.[kind];
      const at = w?.at ?? r?.at ?? null;
      const until = w && at != null ? Math.min(at + STALE_MS, w.resetsAt ?? Infinity) : 0;
      if (!w || until <= now) return { kind, used: null, resetsAt: null, fetchedAt: at, validUntil: null };
      return { kind, used: w.used, resetsAt: w.resetsAt, fetchedAt: at, validUntil: until };
    }),
  }));
}

/** Whether a reset has passed since the reading: then the source is asked again at once. */
export const resetPassed = (r: UsageReading | undefined, now = Date.now()) => [r?.session, r?.week].some((w) => w?.resetsAt != null && w.resetsAt <= now);

/** `hermes usage --provider openai-codex --json` → Codex' weekly window (used_percent is percent used, 0 to 100). */
export function parseCodex(d: any): UsageReading | null {
  const at = Date.parse(d?.fetched_at ?? "");
  const w = Array.isArray(d?.windows) ? d.windows.find((x: any) => /week/i.test(String(x?.label ?? ""))) : null;
  const used = w?.used_percent;
  if (d?.unavailable_reason || !Number.isFinite(at) || typeof used !== "number" || !Number.isFinite(used) || used < 0) return null;
  const reset = Date.parse(w.resets_at ?? "");
  return { at, session: null, week: { used: Math.min(100, used), resetsAt: Number.isFinite(reset) ? reset : null } };
}

/** A reading as the T3 agent sends it (agent/usage.ts), checked. */
export function parseReading(d: any): UsageReading | null {
  const w = (x: any): UsageWindow | null =>
    typeof x?.used === "number" && x.used >= 0 && x.used <= 100 ? { used: x.used, resetsAt: typeof x.resetsAt === "number" ? x.resetsAt : null, ...(typeof x.at === "number" && { at: x.at }) } : null;
  if (typeof d?.at !== "number") return null;
  const r = { at: d.at, session: w(d.session), week: w(d.week) };
  return r.session || r.week ? r : null;
}
