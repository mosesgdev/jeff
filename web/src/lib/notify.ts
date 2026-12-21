// Native notifications in the Mac app. The server decides what to tell (server/notify, the same rules for the
// iPhone's push); the page shows it through the shell and routes a click. PRODUCT.md "Benachrichtigungen".

export type NotifyTarget = { session?: string; item?: string; /** A page: `kalender`, `bereich:<id>/<project>` (a focus block, server/plan). */ view?: string };
export type NotifyKind = "need" | "done" | "failed" | "item" | "plan";
/** What the notice offers in place: a text reply (through /answer for an open question, else /send), or
 *  Freigeben / Ablehnen (/answer with a choice). The Mac shell (app/main.cjs) and the iPhone (Core/Push.swift)
 *  follow actionRequest below. */
export type NoticeAct = { session: string; reply?: "answer" | "send"; approve?: boolean };
export type Notice = { id: string; title: string; subtitle?: string; body: string; target: NotifyTarget; kinds: NotifyKind[]; count: number; level?: "time-sensitive" | "active" | "passive"; sound?: boolean; act?: NoticeAct };

/** The server call for an action taken right in the notice (the existing session endpoints). */
export function actionRequest(act: NoticeAct, action: "reply" | "allow" | "deny", text = ""): { path: string; body: Record<string, string> } {
  const base = `/api/sessions/${encodeURIComponent(act.session)}`;
  if (action === "allow" || action === "deny") return { path: `${base}/answer`, body: { choice: action === "allow" ? "once" : "deny" } };
  return { path: `${base}/${act.reply === "answer" ? "answer" : "send"}`, body: { text } };
}

export type Quiet = { on: boolean; from: string; to: string; tz: string };

/** Whether the Mac shows the notice. In front, the session Alex has open is never notified, and Eingang items
 *  are not either (he sees the rail badge). Not in front (another app, hidden, minimized): everything. */
export function shouldShow(n: Notice, at: { focused: boolean; openSession: string | null }): boolean {
  if (!at.focused) return true;
  if (n.target.session && n.target.session === at.openSession) return false;
  if (n.kinds.every((k) => k === "item")) return false;
  return true;
}

/** Where a click on a notice leads: a session (opened beside its Bereich by the page's toSession), an Eingang item
 *  (the Eingang with it in focus), the Eingang for a summary of items, else Jeff's main view. */
export type NotifyRoute = { to: "session"; id: string } | { to: "item"; id: string } | { to: "view"; view: string };

export function routeOf(t: NotifyTarget | null | undefined, kinds: NotifyKind[] = []): NotifyRoute {
  if (t?.session) return { to: "session", id: t.session };
  if (t?.item) return { to: "item", id: t.item };
  if (t?.view) return { to: "view", view: t.view };
  return { to: "view", view: kinds.length && kinds.every((k) => k === "item") ? "eingang" : "jeff" };
}

/** An Eingang item as reported to the server (only items that are not sessions; "ses:" ids are sessions). */
export function reportItem(it: { id: string; title: string; area?: string; action?: string; where?: string; person?: string; self?: boolean; since?: number }) {
  if (it.id.startsWith("ses:")) return null;
  const who = it.person && !it.self ? it.person : it.where;
  return { id: it.id, title: it.title, area: it.area, body: `${it.action || "Ansehen"}${who ? ` · ${who}` : ""}`, since: it.since };
}
