// The phone's session list (`?lite=1` on GET /api/sessions and /api/live): a finished session comes without its
// answer. The phone shows an answer only while it waits for Alex (ios/Jeff/Core/EingangModel.swift, WatchBridge.swift),
// and a session that changes comes whole as session.changed. Half the list's bytes (docs/ios-tempo.md). Every other
// client (web, Mac launcher, older app builds) asks without it and keeps the full list.
export function liteSessions<T extends { state: string; answer?: unknown }>(list: T[]): T[] {
  return list.map((s) => (s.state === "done" && s.answer != null ? { ...s, answer: undefined } : s));
}

export const wantsLite = (q: URLSearchParams | undefined) => q?.get("lite") === "1";
