// The one rule for "this mail needs Alex" (PRODUCT.md principle 2). Every count and list uses it:
// a real person wrote last, it isn't me, it is in the inbox, it isn't a Gmail category, and the last
// message wasn't machine-written. Everything else is "ohne Handlungsbedarf" and only counted.
import { mailDb } from "./db.ts";
import { isNoisy, type ThreadRow } from "./store.ts";

export function needsYou(t: ThreadRow): boolean {
  if (!t.in_inbox || t.last_is_me || isNoisy(t.labels)) return false;
  const last = mailDb().prepare("select auto from message where box=? and thread=? and labels not like '%DRAFT%' order by at desc limit 1").get(t.box, t.id) as { auto: number } | undefined;
  return !last?.auto;
}

/** Inbox threads of the last `days`, split into needs-you and the quiet rest (a count only). */
export function inboxSplit(boxes: string[], days = 14) {
  if (!boxes.length) return { items: [] as ThreadRow[], quiet: 0 };
  const since = Date.now() - days * 86_400_000;
  const rows = mailDb()
    .prepare(`select * from thread where box in (${boxes.map(() => "?").join(",")}) and in_inbox=1 and last_at>=? order by last_at asc`)
    .all(...boxes, since) as unknown as ThreadRow[];
  const items = rows.filter(needsYou);
  return { items, quiet: rows.length - items.length };
}
