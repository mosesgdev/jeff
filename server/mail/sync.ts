// Keeps the local copy in step with Gmail, in four steps per mailbox:
//  1. remember the box's historyId first (nothing arriving during the first pass is lost),
//  2. recent pass: every thread of the last 14 days (the Eingang works within minutes),
//  3. full backfill, newest first, page token saved after every page (a restart continues),
//  4. every tick: users/me/history since the stored id, re-fetch only the touched threads.
//     An expired id (404) starts a fresh pass; unchanged threads are skipped by their historyId.
// Changes go out on the live stream as mail.changed. JEFF_NO_MAIL_SYNC=1 turns it off.
import { config } from "../core/config.ts";
import { onHello, publish } from "../core/live.ts";
import { mailDb } from "./db.ts";
import { boxCheck, gmail, GmailError, mailboxes, verifyBox } from "./transport.ts";
import { counts, deleteThread, saveThread, threadHist } from "./store.ts";

type BoxRow = { id: string; email: string; history_id: string | null; backfill_token: string | null; backfill_done: number; recent_done: number; threads_seen: number; synced_at: string | null };
type Phase = { phase: string; error: string | null; lastTick: string | null };
const phases = new Map<string, Phase>();
const ph = (id: string) => phases.get(id) ?? (phases.set(id, { phase: "idle", error: null, lastTick: null }), phases.get(id)!);

const row = (id: string) => mailDb().prepare("select * from box where id=?").get(id) as unknown as BoxRow | undefined;
function setRow(id: string, p: Partial<BoxRow>) {
  const keys = Object.keys(p);
  mailDb().prepare(`update box set ${keys.map((k) => `${k}=?`).join(",")} where id=?`).run(...keys.map((k) => (p as any)[k]), id);
}

async function fetchThread(box: string, id: string, bg: boolean, knownHist?: string) {
  if (knownHist && threadHist(box, id) === knownHist) return false;
  try {
    saveThread(box, await gmail(box, `threads/${id}`, { query: { format: "full" }, bg }));
  } catch (e) {
    if (e instanceof GmailError && e.code === 404) deleteThread(box, id);
    else throw e;
  }
  return true;
}

/** A list pass: q = "newer_than:14d" for the recent pass, null for the resumable full backfill. */
async function pass(box: string, q: string | null) {
  let token = q ? null : (row(box)?.backfill_token ?? null);
  for (;;) {
    const l = await gmail(box, "threads", { query: { maxResults: 100, pageToken: token ?? undefined, q: q ?? undefined }, bg: true });
    const ts: { id: string; historyId: string }[] = l.threads ?? [];
    await Promise.all(ts.map((t) => fetchThread(box, t.id, true, String(t.historyId))));
    token = l.nextPageToken ?? null;
    if (!q) setRow(box, { backfill_token: token, threads_seen: (row(box)?.threads_seen ?? 0) + ts.length });
    ph(box).phase = q ? "recent" : `backfill ${row(box)?.threads_seen ?? 0}`;
    if (!token) return;
  }
}

async function history(box: string) {
  const r = row(box)!;
  let token: string | undefined;
  let newest = r.history_id!;
  const touched = new Set<string>();
  try {
    do {
      const h = await gmail(box, "history", { query: { startHistoryId: r.history_id!, historyTypes: ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"], maxResults: 500, pageToken: token } });
      for (const x of h.history ?? [])
        for (const k of ["messages", "messagesAdded", "messagesDeleted", "labelsAdded", "labelsRemoved"])
          for (const y of x[k] ?? []) {
            const tid = y.threadId ?? y.message?.threadId;
            if (tid) touched.add(String(tid));
          }
      if (h.historyId) newest = String(h.historyId);
      token = h.nextPageToken;
    } while (token);
  } catch (e) {
    if (e instanceof GmailError && e.code === 404) {
      const c = await verifyBox(box);
      setRow(box, { history_id: c.historyId, backfill_done: 0, backfill_token: null, threads_seen: 0 });
      ph(box).phase = "re-sync";
      void backfill();
      return;
    }
    throw e;
  }
  for (const t of touched) await fetchThread(box, t, false);
  setRow(box, { history_id: newest, synced_at: new Date().toISOString() });
  if (touched.size) publish({ t: "mail.changed", box, threads: [...touched], counts: counts(box) });
}

const busy = new Set<string>();
async function tick(box: string) {
  if (busy.has(box)) return;
  busy.add(box);
  const s = ph(box);
  try {
    if (!row(box)) mailDb().prepare("insert into box(id,email) values(?,?)").run(box, mailboxes().find((m) => m.id === box)!.email);
    const c = boxCheck(box)?.ok ? boxCheck(box)! : await verifyBox(box);
    if (!c.ok) throw new Error(c.error ?? "mailbox not verified");
    if (!row(box)!.history_id) setRow(box, { history_id: c.historyId });
    await history(box);
    s.error = null;
    s.lastTick = new Date().toISOString();
  } catch (e: any) {
    s.error = String(e.message ?? e).slice(0, 300);
  } finally {
    busy.delete(box);
  }
}

let filling = false;
/** Recent pass for every box first, then the full backfill box by box. */
async function backfill() {
  if (filling) return;
  filling = true;
  try {
    for (const b of mailboxes()) {
      await tick(b.id);
      if (!row(b.id)?.history_id || row(b.id)!.recent_done) continue;
      try {
        await pass(b.id, "newer_than:14d");
        setRow(b.id, { recent_done: 1 });
        publish({ t: "mail.changed", box: b.id, threads: [], counts: counts(b.id) });
      } catch (e: any) {
        ph(b.id).error = String(e.message ?? e).slice(0, 300);
      }
    }
    for (const b of mailboxes()) {
      if (!row(b.id)?.recent_done || row(b.id)!.backfill_done) continue;
      try {
        await pass(b.id, null);
        setRow(b.id, { backfill_done: 1 });
        ph(b.id).phase = "live";
      } catch (e: any) {
        ph(b.id).error = String(e.message ?? e).slice(0, 300);
      }
    }
  } finally {
    filling = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startMailSync() {
  if (process.env.JEFF_NO_MAIL_SYNC === "1" || !mailboxes().length || timer) return;
  void backfill();
  timer = setInterval(() => mailboxes().forEach((b) => void tick(b.id)), config().mail.syncMs ?? 30_000);
  timer.unref?.();
}

export const syncNow = (box?: string) => Promise.all(mailboxes().filter((b) => !box || b.id === box).map((b) => tick(b.id)));

export function mailStatus() {
  return mailboxes().map((b) => {
    const r = row(b.id);
    return { id: b.id, label: b.label, email: b.email, area: b.area, mode: b.mode, ready: !!r?.recent_done, backfilled: !!r?.backfill_done, syncedAt: r?.synced_at ?? null, check: boxCheck(b.id), ...ph(b.id), counts: r ? counts(b.id) : null };
  });
}

onHello(() => (mailboxes().length ? { t: "mail.status", status: mailStatus() } : null));
