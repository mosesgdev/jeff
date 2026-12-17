// What Jeff tells Alex with a system notification (Mac and iPhone): one source on the server, so both say the
// same. The rules follow web/src/lib/homeStatus.ts (the "Braucht dich" rule of the main view, PRODUCT.md
// "Benachrichtigungen"):
//
// - need:   a session turns "Braucht dich": waiting (Freigabe, Frage, a plain wait) or an answer with choices.
//           A worker's decision counts too (it is Alex's, as in the Eingang).
// - done:   a session Alex started answered (replied, no choices). Workers report to their orchestrator, side
//           questions (/btw) are read beside their session: neither notifies.
// - failed: a session Alex started broke (fresh, not closed). A worker's failure goes to its orchestrator.
// - item:   a new Eingang item that is not a session (mail from a person, Buzz, WhatsApp, a reminder ...).
//
// Every event has a stable id (kind, session, the state's time), so the same state never notifies twice.
import { ownKind } from "../../web/src/lib/homeStatus.ts";
import type { Session } from "../../web/src/lib/sessions.ts";
import type { SessionRecord } from "../sessions/types.ts";

export type NotifyKind = "need" | "done" | "failed" | "item";

/** Where a tap or click leads: a session (the shared session view) or an Eingang item. Neither = the overview. */
export type NotifyTarget = { session?: string; item?: string };

export type NotifyEvent = {
  id: string;
  kind: NotifyKind;
  /** The session's or item's title. */
  title: string;
  /** The Bereich's name (the notification's subtitle), if any. */
  area?: string;
  /** One line: what Alex should do. */
  body: string;
  target: NotifyTarget;
  at: number;
};

/** One delivery: a single event, or a summary of several ("3 Sessions brauchen dich"). */
export type Notice = { id: string; title: string; subtitle?: string; body: string; target: NotifyTarget; kinds: NotifyKind[]; count: number };

const cut = (s: string, n = 140) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
};

/** A worker (started by another session): its answers and failures belong to its orchestrator. */
const isChild = (s: SessionRecord) => !!s.parent && !s.branch;

/** The event a session's current state means for Alex, or null. `areaName` turns a Bereich id into its name. */
export function sessionEvent(s: SessionRecord, areaName: (id: string) => string | undefined = () => undefined, now = Date.now()): NotifyEvent | null {
  if (s.archived || s.side) return null;
  // Held by its workers it still counts as running (server/sessions/index.ts): nothing to tell yet.
  if (s.heldByWorkers) return null;
  const at = s.stateAt ?? s.updatedAt;
  const k = ownKind(s as unknown as Session, now);
  const base = { title: s.title || "Session", area: s.area ? areaName(s.area) : undefined, target: { session: s.id }, at };
  if (k.k === "need" && k.need !== "blockiert") {
    const q = s.ask?.question ? cut(s.ask.question) : "";
    const what = s.preview ? cut(s.preview.replace(/^Freigabe:\s*/, "")) : "";
    const body =
      k.need === "freigabe" ? `Freigabe nötig${what ? `: ${what}` : "."}` : k.need === "frage" ? `Beantworte die Frage${q || what ? `: ${q || what}` : "."}` : `Wartet auf dich${what ? `: ${what}` : "."}`;
    return { ...base, id: `need:${s.id}:${at}`, kind: "need", body };
  }
  if (isChild(s)) return null;
  if (k.k === "need" && k.need === "blockiert") return { ...base, id: `failed:${s.id}:${at}`, kind: "failed", body: `Fehlgeschlagen. Sieh nach, was hängt${s.preview ? `: ${cut(s.preview)}` : "."}` };
  if (k.k === "neu") return { ...base, id: `done:${s.id}:${at}`, kind: "done", body: `Fertig. Lies die Antwort${s.preview ? `: ${cut(s.preview)}` : "."}` };
  return null;
}

/** An Eingang item as the page reports it (only items that are not sessions). */
export type ReportedItem = { id: string; title: string; area?: string; body?: string };

export function itemEvent(it: ReportedItem, areaName: (id: string) => string | undefined = () => undefined, now = Date.now()): NotifyEvent {
  return { id: `item:${it.id}`, kind: "item", title: cut(it.title || "Neu im Eingang", 80), area: it.area ? areaName(it.area) : undefined, body: cut(it.body || "Neu im Eingang. Sieh es dir an."), target: { item: it.id }, at: now };
}

/** Several events at once become one notice. One event: itself. All "need": "3 Sessions brauchen dich". */
export function summarize(evs: NotifyEvent[], agent = "Jeff"): Notice | null {
  if (!evs.length) return null;
  const kinds = [...new Set(evs.map((e) => e.kind))];
  if (evs.length === 1) {
    const e = evs[0];
    return { id: e.id, title: e.title, subtitle: e.area, body: e.body, target: e.target, kinds, count: 1 };
  }
  const n = (k: NotifyKind) => evs.filter((e) => e.kind === k).length;
  const sessions = [...new Set(evs.map((e) => e.target.session).filter(Boolean))];
  // All about one session (it asked, then answered): open that one.
  const target: NotifyTarget = sessions.length === 1 && evs.every((e) => e.target.session) ? { session: sessions[0] } : {};
  const areas = [...new Set(evs.map((e) => e.area).filter(Boolean))];
  const parts = [
    n("need") && `${n("need")} ${n("need") === 1 ? "braucht" : "brauchen"} dich`,
    n("failed") && `${n("failed")} fehlgeschlagen`,
    n("done") && `${n("done")} fertig`,
    n("item") && `${n("item")} neu im Eingang`,
  ].filter(Boolean) as string[];
  const title =
    kinds.length === 1 && kinds[0] === "need"
      ? `${evs.length} Sessions brauchen dich`
      : kinds.length === 1 && kinds[0] === "item"
        ? `${evs.length} neue Einträge im Eingang`
        : kinds.length === 1 && kinds[0] === "done"
          ? `${evs.length} Sessions sind fertig`
          : `${agent}: ${parts.join(" · ")}`;
  const body = cut(evs.map((e) => e.title).join(", "), 160);
  return { id: `sum:${evs.map((e) => e.id).join("|")}`, title, subtitle: areas.length === 1 ? areas[0] : undefined, body, target, kinds, count: evs.length };
}
