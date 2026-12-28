// One-time: the "Jeff fragen" chats Alex led before data/asks.json existed (server/asks) become findable: search in the
// app, jeff_sessions, and where the channel is still known also the panel's "Frühere Chats". Runs on mini1, beside the
// Jeff server.
//
//   node scripts/backfill-asks.ts           dry run: reads only, says how many and which
//   node scripts/backfill-asks.ts --apply   hands them to the running server (known ones stay as they are)
//
// Only chats whose question carries the app's own block "[Jeff · Ding im Eingang]": automatic drafts and mail summaries
// have other blocks and never come in. Run twice, the second run adds nothing.
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { ownRows } from "../web/src/lib/compaction.ts";
import { ASK_NOTE, sentParts } from "../web/src/lib/appNote.ts";
import type { AskChat } from "../server/asks/store.ts";

type Row = { id: string; title: string; started_at: number };
type Msg = { role: string; content: string; timestamp: number; display_kind?: string | null };
type Channel = { community: string; id: string; name: string; dm: boolean; area: string | null };

const line = (t: string, n: number) => ((t = t.replace(/\s+/g, " ").trim()), t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, "") + " …");
/** The panel's quick questions, by how they begin: their short name is the better title. */
const QUICK: [RegExp, string][] = [[/^(Fass das kurz zusammen: worum es geht|Worum geht es in dieser Nachricht und ihrem Zusammenhang)/, "Zusammenfassen"], [/^Was ist hier offen oder unbeantwortet/, "Was ist offen?"], [/^Entwirf Alex' (Antwort auf diese|nächste) Nachricht/, "Antwort entwerfen"]];

/** One stored session as an ask, or null when Alex did not lead it. */
export function askFrom(s: Row, raw: Msg[], channels: Channel[]): AskChat | null {
  const users = ownRows(raw).filter((m: any) => m.role === "user" && !m.display_kind) as Msg[];
  const first = String(users[0]?.content ?? "");
  if (/^Jeff · (Entwurf|Mail) ·/.test(s.title) || !first.includes(ASK_NOTE)) return null;
  const asked = users.flatMap((m) => sentParts(String(m.content))).map((q) => line(q, 300)).filter(Boolean);
  if (!asked.length) return null;
  const about = first.split(ASK_NOTE)[1];
  // "Buzz, Rhea (Community)." or "Buzz, Thread in #dev."; everything else is an Eingang item.
  const buzz = /^Buzz, (.+?)\.\n/.exec(about)?.[1];
  const item = /^Eingang-Ding: (.+)$/m.exec(about)?.[1];
  const bare = s.title.replace(/^Jeff · /, "").replace(/ · \d{4}-\d\d-\d\dT\d\d:\d\d.*$/, "");
  const names = buzz ? [buzz, buzz.replace(/ \([^()]+\)$/, "")] : [];
  // A thread or a single message cannot be told from the text for sure: found by the search, not bound to a place.
  const one = !/Die Nachricht, um die es Alex geht:/.test(about) ? channels.filter((c) => names.includes(c.dm ? c.name : "#" + c.name)) : [];
  const where = line(buzz ? names[1] : (item ?? bare), 120);
  const ms = (t: number) => Math.round(t * 1000);
  return {
    chat: s.id, place: one.length === 1 ? `${one[0].community}|${one[0].id}|` : null, focus: null, where, area: one.length === 1 ? one[0].area : null,
    title: `${line(where, 60)}: ${line(QUICK.find(([re]) => re.test(asked[0]))?.[1] ?? asked[0], 60)}`, asked, at: ms(s.started_at), updatedAt: ms(raw.at(-1)?.timestamp ?? s.started_at),
  };
}

async function main() {
  const base = process.env.JEFF_URL ?? "http://127.0.0.1:4410";
  const lists: any[] = await fetch(base + "/api/buzz/channels").then((r) => r.json());
  const channels: Channel[] = lists.flatMap((x) => x.channels.map((c: any) => ({ ...c, community: x.community })));
  const db = new DatabaseSync(join(process.env.HERMES_ROOT ?? join(homedir(), ".hermes"), "state.db"), { readOnly: true });
  const rows = db.prepare("SELECT id, title, started_at FROM sessions WHERE title LIKE 'Jeff · %' ORDER BY started_at").all() as Row[];
  const msgs = db.prepare("SELECT role, content, timestamp, display_kind FROM messages WHERE session_id = ? ORDER BY id");
  const chats = rows.map((s) => askFrom(s, msgs.all(s.id) as Msg[], channels)).filter((c) => c !== null);
  db.close();
  console.log(`${rows.length} kleine Hermes-Sessions, davon ${chats.length} von Alex geführt (${chats.filter((c) => c.place).length} mit bekanntem Buzz-Ort), ${rows.length - chats.length} automatisch oder ohne Frage.`);
  for (const c of chats) console.log(`  ${new Date(c.at).toISOString().slice(0, 16)}  ${c.asked.length} Fragen  ${c.place ? "Ort" : "   "}  ${c.title}`);
  if (!process.argv.includes("--apply")) return console.log("Nur gelesen. Mit --apply übernimmt der Server sie.");
  const r = await fetch(base + "/api/ask/chats/backfill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chats }) });
  console.log(r.ok ? `Übernommen: ${((await r.json()) as any).added} neu.` : `Fehlgeschlagen: ${r.status} ${await r.text()}`);
  if (!r.ok) process.exitCode = 1;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
