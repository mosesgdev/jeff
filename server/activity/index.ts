// What the agents did, on every Mac. Each Mac indexes its own session logs (Claude Code, Codex, Hermes) with
// scripts/ops-activity of the ops repo and ships the index here: ~/agent-logs/<machine>.db, message text
// only, secrets blanked. The raw logs stay on their Mac. Read-only:
//   GET /api/activity?area=&days=&limit=   sessions, newest first (no subagents, crons or other automatic runs)
//   GET /api/activity/session?key=         one session's messages
//   GET /api/search?q=&area=&days=&limit=  full-text search over all of them, one hit per session (crons and
//                                          other automatic runs only with all=1)
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HttpError, need, route } from "../core/http.ts";
import { vaultOf } from "../context/index.ts";
import { ownWords } from "../../web/src/lib/compaction.ts";
import { stripAppNote } from "../../web/src/lib/appNote.ts";
import { askOf, findAsks, type AskChat } from "../asks/store.ts";

const LOGS = () => process.env.JEFF_AGENT_LOGS ?? join(homedir(), "agent-logs");

export type ActSession = { key: string; machine: string; harness: string; source: string; bereich: string; title: string; first: string; started: number; ended: number; msgs: number; tools: number };
export type Hit = ActSession & { role: string; at: number; snippet: string; hits: number; /** a "Jeff fragen" chat Alex led: opens as a session */ ask?: string };

/** Runs `fn` on every machine's index; an index that is missing or mid-replace is skipped. */
function each<T>(fn: (db: DatabaseSync) => T[]): T[] {
  const dir = LOGS();
  if (!existsSync(dir)) return [];
  const out: T[] = [];
  for (const n of readdirSync(dir).filter((n) => /^[a-z0-9-]+\.db$/.test(n))) {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(join(dir, n), { readOnly: true });
      out.push(...fn(db));
    } catch (e: any) {
      console.error(`[activity] ${n}:`, e?.message ?? e);
    } finally {
      db?.close();
    }
  }
  return out;
}

/** The vault folder a Bereich's sessions are filed under ("" = every Bereich). */
const folderOf = (area: string) => (area ? (vaultOf(area).dir?.split("/").pop() ?? area) : "");
const COLS = "s.key, s.machine, s.harness, s.source, s.bereich, s.title, s.first, s.started, s.ended, s.msgs, s.tools";
/** What server/hermes/ask.ts names its small sessions in Hermes. The automatic ones (drafts, mail summaries) are in no
 *  list and no search; the ones Alex led (server/asks) only where he searches. */
const AUTO = "(s.harness = 'hermes' AND (s.title GLOB 'Jeff · Entwurf · *' OR s.title GLOB 'Jeff · Mail · *'))";
const SMALL = "(s.harness = 'hermes' AND s.title GLOB 'Jeff · * · ????-??-??T??:??*')";
const askBy = (key: string) => askOf(key.split("/").pop() ?? "");
/** An ask whose title or question matches, also before the index has it. */
const askHit = (c: AskChat, q: string): Hit => {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean);
  const said = c.asked.find((x) => w.some((y) => x.toLowerCase().includes(y))) ?? c.asked.at(-1) ?? "";
  return { key: `ask/${c.chat}`, machine: "mini1", harness: "hermes", source: "ask", bereich: "", title: c.title, first: c.asked[0] ?? "", started: c.at, ended: c.updatedAt, msgs: c.asked.length * 2, tools: 0, role: "user", at: c.updatedAt, snippet: said, hits: 1, ask: c.chat };
};
const num = (v: string | null, d: number, max: number) => Math.min(max, Math.max(1, Number(v) || d));

/** Words become quoted terms that must all match; the last one also matches as a prefix. */
export function ftsQuery(q: string): string {
  const words = q.replace(/["*^():]/g, " ").split(/\s+/).filter(Boolean).slice(0, 12);
  return words.map((w, i) => `"${w}"${i === words.length - 1 && w.length > 2 ? "*" : ""}`).join(" ");
}

/** The app's hidden note (display note, project context) and what Hermes adds (compaction.ts) never show: not
 *  in a first line, a message or a hit. */
export const visibleText = (t: string) => stripAppNote(ownWords(t));
const clean = <T extends { first?: string; text?: string }>(r: T): T => ({ ...r, ...(typeof r.first === "string" ? { first: visibleText(r.first) } : {}), ...(typeof r.text === "string" ? { text: visibleText(r.text) } : {}) });
/** A hit only counts where Alex's own text has every word; its snippet is cut from that text then. */
export function visibleHit(text: string, snippet: string, q: string): string | null {
  const seen = visibleText(text);
  if (seen === text) return snippet;
  const low = seen.toLowerCase();
  const words = q.replace(/["*^():]/g, " ").split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  if (!words.length || !words.every((w) => low.includes(w))) return null;
  if (!snippet.includes("[Jeff · App]") && seen.includes(snippet.replace(/ … /g, "").slice(0, 20))) return snippet;
  const at = low.indexOf(words[0]);
  const from = Math.max(0, at - 80);
  return (from ? "… " : "") + seen.slice(from, at + 160).replace(/\s+/g, " ").trim() + (at + 160 < seen.length ? " …" : "");
}

export function activityRoutes() {
  route("GET", "/api/activity", (req) => {
    const folder = folderOf(req.query.get("area") ?? "");
    const since = Date.now() - num(req.query.get("days"), 14, 365) * 864e5;
    const limit = num(req.query.get("limit"), 40, 200);
    const sessions = each<ActSession>((db) => db.prepare(`SELECT ${COLS} FROM sessions s WHERE s.ended >= ? AND s.source NOT IN ('subagent','cron','tool','kanban','oneshot') AND s.msgs >= 2 AND NOT ${AUTO} AND NOT ${SMALL} AND (? = '' OR s.bereich = ?) ORDER BY s.ended DESC LIMIT ?`).all(since, folder, folder, limit) as any[]);
    return { sessions: sessions.sort((a, b) => b.ended - a.ended).slice(0, limit).map(clean) };
  });
  route("GET", "/api/activity/session", (req) => {
    const key = need(req.query.get("key"), "key");
    const found = each((db) => {
      const s = db.prepare(`SELECT ${COLS}, s.cwd FROM sessions s WHERE s.key = ?`).get(key) as any;
      if (!s) return [];
      const n = Number((db.prepare("SELECT COUNT(*) AS n FROM msgs WHERE key = ?").get(key) as any).n);
      // A long session shows its start and its end.
      const rows = n <= 300 ? db.prepare("SELECT role, ts, text FROM msgs WHERE key = ? ORDER BY id").all(key) : [...db.prepare("SELECT role, ts, text FROM msgs WHERE key = ? ORDER BY id LIMIT 60").all(key), ...(db.prepare("SELECT role, ts, text FROM msgs WHERE key = ? ORDER BY id DESC LIMIT 240").all(key) as any[]).reverse()];
      return [{ session: clean(s), messages: (rows as any[]).map(clean).filter((m) => m.text.trim()), skipped: Math.max(0, n - rows.length) }];
    });
    if (!found.length) throw new HttpError(404, "unknown session");
    return found[0];
  });
  route("GET", "/api/search", (req) => {
    const q = ftsQuery(req.query.get("q") ?? "");
    if (!q) return { hits: [] };
    const area = req.query.get("area") ?? "";
    const folder = folderOf(area);
    const since = Date.now() - num(req.query.get("days"), 365, 3650) * 864e5;
    const limit = num(req.query.get("limit"), 20, 100);
    const rows = each<Hit & { r: number }>((db) =>
      db
        .prepare(
          `SELECT ${COLS}, m.role, m.ts AS at, m.text AS text, snippet(msgs_fts, 0, '', '', ' … ', 28) AS snippet, bm25(msgs_fts) AS r
             FROM msgs_fts JOIN msgs m ON m.id = msgs_fts.rowid JOIN sessions s ON s.key = m.key
            WHERE msgs_fts MATCH ? AND m.ts >= ? AND (? = '' OR s.bereich = ?) AND (? OR s.source NOT IN ('cron','tool','kanban')) AND NOT ${AUTO} ORDER BY r LIMIT 300`,
        )
        .all(q, since, folder, folder, req.query.get("all") === "1" ? 1 : 0) as any[],
    );
    // One hit per session: its best message, and how many of its messages match.
    const best = new Map<string, Hit & { r: number }>();
    const words = req.query.get("q") ?? "";
    for (const raw of rows.sort((a, b) => a.r - b.r)) {
      const { text, ...rest } = raw as typeof raw & { text?: string };
      const snippet = visibleHit(String(text ?? ""), String(rest.snippet ?? ""), words);
      if (snippet === null) continue;
      const h = clean({ ...rest, snippet });
      const b = best.get(h.key);
      if (b) b.hits++;
      else best.set(h.key, { ...h, hits: 1 });
    }
    // The "Jeff fragen" chats found by person, channel or question come first, under their readable title.
    const asks = findAsks(words).filter((c) => c.updatedAt >= since && (!area || c.area === area)).map((c) => askHit(c, words));
    const had = new Set(asks.map((h) => h.ask));
    const rest = [...best.values()].map(({ r, ...h }) => { const c = askBy(h.key); return c ? { ...h, title: c.title, ask: c.chat } : h; }).filter((h) => !had.has(h.ask));
    return { hits: [...asks, ...rest].slice(0, limit) };
  });
}
