// "Jeff fragen": one turn with Jeff about something (a Buzz place or message, an Eingang item), and the way back to
// it. Which chat belongs where is kept in store.ts, what was said is read from Hermes. As long as nobody opens such a
// chat as a session, no list, count or push of Jeff's knows it.
import { HttpError, need, route } from "../core/http.ts";
import { onPublish } from "../core/live.ts";
import { askJeff, hermesChat } from "../hermes/ask.ts";
import { ownRows, ownText } from "../../web/src/lib/compaction.ts";
import { adoptAsk, alexWrote, markRead, markSeen, missingHistory, sessionList, turnReported, userTurn } from "../sessions/index.ts";
import { sentParts } from "../../web/src/lib/appNote.ts";
import { sessionKey } from "../sessions/types.ts";
import { addAsks, askList, askOf, asksAt, forgetAsk, noteAsk, type AskChat, type AskFocus, type AskMeta } from "./store.ts";

export type AskTurn = { q: string; a?: string };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");
/** Jeff's display directives ("::view{…}") are for his own chat, not for this small one. */
export const plainAnswer = (t: string) => t.replace(/^\s*::[a-z][\w-]*\{[^\n]*\}\s*$/gim, "").trim();

/** The conversation as the panel shows it: Alex's words without what the app put behind them, and Jeff's last word to each. */
export function askTurns(raw: any[]): AskTurn[] {
  const out: AskTurn[] = [];
  for (const m of ownRows(raw)) {
    if (m.display_kind) continue;
    if (m.role === "user") for (const p of sentParts(textOf(m.content))) {
      const q = userTurn(p).text;
      if (q) out.push({ q });
    }
    const last = out[out.length - 1];
    if (m.role !== "assistant" || !last) continue;
    const said = sentParts(ownText(textOf(m.content))).join("\n\n").trim();
    if (said) last.a = plainAnswer(said);
  }
  return out;
}

const GONE = "Hermes hat diesen Chat nicht mehr. Mit „Neu“ fängst du einen neuen an.";
const gone = (e: unknown) => missingHistory(e) || /session.not.found/i.test(String((e as Error)?.message ?? e));
/** Questions Jeff is answering right now, by chat. */
const open = new Map<string, string>();

const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
function focusOf(v: any): AskFocus | null {
  if (typeof v?.id !== "string" || !v.id) return null;
  return { id: v.id.slice(0, 200), root: typeof v.root === "string" ? v.root.slice(0, 200) : null, from: str(v.from, 120), text: str(v.text, 300), ...(v.jeff === true ? { jeff: true } : {}) };
}

async function ask(b: any) {
  const text = need(b.text, "text");
  const known = str(b.chat, 300);
  if (known && open.has(known)) throw new HttpError(409, "Jeff antwortet hier noch.");
  const title = str(b.title, 200) || "Eingang";
  const meta: AskMeta = { place: str(b.place, 400) || null, focus: focusOf(b.focus), where: str(b.where, 200) || title, area: str(b.area, 80) || null, label: str(b.label, 80) };
  let chat = known;
  let sid: string | null = null;
  try {
    const r = await askJeff({
      text, chat: known, title, context: typeof b.context === "string" ? b.context : "",
      // Jeff has the question: from here on the chat is found again, whatever happens to the page or the answer.
      onSent: (c) => {
        chat = c;
        open.set(c, text);
        noteAsk(c, text, meta);
        sid = sessionList().find((s) => s.id === sessionKey("hermes", c))?.id ?? null;
        if (sid) alexWrote(sid, true, text);
      },
    });
    return { chat: r.chat, text: plainAnswer(r.text) };
  } catch (e) {
    throw gone(e) ? new HttpError(410, GONE) : e;
  } finally {
    open.delete(chat);
    if (sid) void settle(sid);
  }
}

/** The chat is a session too: its answer came in front of Alex, in the panel, so it is no news there. */
async function settle(id: string) {
  const s = sessionList().find((x) => x.id === id);
  if (!s) return;
  await turnReported(s, false).catch(() => {});
  const now = sessionList().find((x) => x.id === id);
  if (now?.state === "replied") markSeen(id), markRead(id, now.stateAt ?? now.updatedAt);
}

async function history(chat: string): Promise<{ turns: AskTurn[]; busy: boolean; gone?: string }> {
  let r: Awaited<ReturnType<typeof hermesChat>>;
  try {
    r = await hermesChat(chat);
  } catch (e) {
    if (gone(e)) return { turns: [], busy: false, gone: GONE };
    throw new HttpError(503, "Der Verlauf lässt sich gerade nicht laden.");
  }
  const turns = askTurns(r.messages);
  const q = open.get(chat);
  // Just asked: Hermes stores the question a moment later.
  if (q && (turns.at(-1)?.q !== q.trim() || turns.at(-1)?.a !== undefined)) turns.push({ q: q.trim() });
  return { turns, busy: !!q || r.running };
}

/** Jeff's last word in a chat, for an agent that asks for its state. */
export const lastWord = async (chat: string) => (await history(chat).catch(() => null))?.turns.at(-1)?.a ?? null;

const isSession = () => new Set(sessionList().map((s) => s.id));
const known = (chat: string) => {
  const c = askOf(chat);
  if (!c) throw new HttpError(404, "Diesen Chat kennt Jeff nicht.");
  return c;
};

export function askRoutes() {
  // "Aus Jeff löschen" on an opened one means the chat, not only its row.
  onPublish((e) => void (e.t === "session.removed" && String(e.id).startsWith("hermes~") && forgetAsk(String(e.id).slice(7))));

  route("POST", "/api/ask", async (req) => ask(await req.body()));

  /** `place`: the chats of a Buzz place (the panel). Without it: every chat that is not a session yet, for the Mac launcher's search. */
  route("GET", "/api/ask/chats", (req) => {
    const place = req.query.get("place");
    if (place !== null) return { chats: asksAt(place).map(({ asked: _, ...c }) => c) };
    const ids = isSession();
    return { chats: askList().filter((c) => !ids.has(sessionKey("hermes", c.chat))).slice(0, 500).map((c) => ({ id: sessionKey("hermes", c.chat), harness: "hermes", area: c.area, title: c.title, state: "replied", updatedAt: c.updatedAt, seenAt: c.updatedAt, text: [c.where, c.focus?.from ?? "", c.focus?.text ?? "", ...c.asked].filter(Boolean).join("\n") })) };
  });

  route("GET", "/api/ask/chats/:chat", (req) => history(known(req.params.chat).chat));

  /** Alex opens it as a session: from here on it is one like any other (lists, Eingang, pushes), already read. */
  route("POST", "/api/ask/chats/:chat/open", async (req) => {
    const c = known(req.params.chat);
    try {
      return await adoptAsk(c.chat, { title: c.title, area: c.area, at: c.at, busy: open.has(c.chat) });
    } catch (e) {
      throw gone(e) ? new HttpError(410, "Hermes hat diesen Chat nicht mehr.") : e;
    }
  });

  /** The write step of scripts/backfill-asks.ts. */
  route("POST", "/api/ask/chats/backfill", async (req) => {
    const b = await req.body();
    if (!Array.isArray(b.chats)) throw new HttpError(400, "chats");
    const ok = (b.chats as AskChat[]).filter((c) => typeof c?.chat === "string" && c.chat && typeof c.title === "string" && typeof c.where === "string" && Array.isArray(c.asked) && typeof c.at === "number" && typeof c.updatedAt === "number");
    return { added: addAsks(ok.map((c) => ({ chat: c.chat, place: typeof c.place === "string" ? c.place : null, focus: focusOf(c.focus), where: c.where, area: typeof c.area === "string" ? c.area : null, title: c.title, asked: c.asked.map((x) => str(x, 300)), at: c.at, updatedAt: c.updatedAt }))), known: ok.length };
  });
}
