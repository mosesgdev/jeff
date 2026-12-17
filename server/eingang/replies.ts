// Jeff's reply drafts, wired to the real sources (drafts.ts has the pure part). A background pass looks at what
// waits for Alex — Buzz DMs and mentions, mail from real people, WhatsApp chats — and asks for one draft per
// card that needs an answer and has none for its newest message. It runs on start, when a source changes and
// every two minutes, never while a list is served: the routes only read what is stored.
//
// Buzz and WhatsApp drafts are kept in data/eingang-drafts.json; mail reuses Jeff's mail draft (mail/jeff.ts,
// table jeff_note), so the Mail page and the Eingang show the same one. Each item carries `draft` (the text)
// and `reply` ({ key, state }); a change goes out live as eingang.draft (and wa.chats for WhatsApp).
// Nothing is ever sent: Jeff writes text, Alex steers it in the card, and sending stays off (PRODUCT.md §10).
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { onPublish, publish } from "../core/live.ts";
import { askJeff } from "../hermes/ask.ts";
import { allCommunities } from "../buzz/index.ts";
import type { Msg } from "../buzz/store.ts";
import { inboxSplit } from "../mail/needsYou.ts";
import { notesOf, readableBody, runJeff } from "../mail/jeff.ts";
import { threadMessages, type ThreadRow } from "../mail/store.ts";
import { agentMessages, decorateWaChats, republishWa, waChatsNow, type WaChat } from "../whatsapp/index.ts";
import { eingangItem } from "./state.ts";
import { ChatDrafts, DraftQueue, buzzNeedsReply, mailNeedsReply, waNeedsReply, type Reply } from "./drafts.ts";

/** Good enough for a short chat or mail reply in Alex's voice (checked on five real cards, 17 Dec: 6–11 s,
 *  about $0.002 a draft with Hermes' prompt cache warm), at a fraction of Jeff's own model. config.drafts.model
 *  overrides it. */
export const DRAFT_MODEL = "claude-haiku-5-5";
const model = () => config().drafts?.model ?? DRAFT_MODEL;
const on = () => config().drafts?.enabled !== false;

const store = new ChatDrafts();
const queue = new DraftQueue({
  parallel: 2,
  onChange: (key) => {
    publish({ t: "eingang.draft", key });
    if (key.startsWith("wa:")) republishWa();
  },
});

/** One card that may get a draft: its key, the stand it answers, the web item id, and how to make it. */
type Source = { key: string; stamp: string; item: string; has: () => boolean; make: () => Promise<void>; working?: () => boolean };

const user = () => config().user.name.split(/\s+/)[0] || "Alex";
const when = (s: number) => new Date(s * 1000).toLocaleString("de-DE", { timeZone: "Europe/Vienna", dateStyle: "short", timeStyle: "short" });

/** The task for a chat draft (Buzz or WhatsApp). Exported for the model check (scripts/draft-eval.ts). */
export function chatPrompt(o: { network: string; where: string; dm: boolean; area?: string | null }) {
  const name = user();
  return [
    `${o.dm ? `${o.network}-Direktnachricht von ${o.where}` : `${o.network}: ${name} wird in ${o.where} erwähnt`}${o.area ? ` (Bereich ${o.area})` : ""}.`,
    `Schreib ${name}s Antwort auf die letzte Nachricht im Verlauf, in seiner Stimme: Sprache und Du/Sie wie im Verlauf, kurz und konkret, wie man im Chat schreibt (meist ein bis drei Sätze), ohne Floskeln, ohne Grußformel, ohne Ausrufezeichen.`,
    `Was nur ${name} wissen kann (eine Zusage, eine Zahl, einen Termin), erfindest du nicht: schreib eine ehrliche Antwort und setz die Lücke in eckige Klammern, z. B. [Uhrzeit].`,
    "Gib nur den Text der Nachricht aus, ohne Anführungszeichen und ohne Erklärung. Du sendest nichts und nutzt keine Tools: Alex prüft den Entwurf und sendet selbst.",
  ].join("\n");
}

async function chatDraft(key: string, stamp: string, title: string, prompt: string, context: string) {
  const t0 = Date.now();
  const m = model();
  const r = await askJeff({ text: prompt, title, context, marker: "\n\n[Der Verlauf, neueste Nachricht zuletzt]\n", model: m });
  const ms = Date.now() - t0;
  store.put(key, stamp, r.text, { ms, model: m, chat: r.chat });
  console.log(`[drafts] ${key} ${ms} ms ${m}`);
}

/* ---------- Buzz ---------- */

type BuzzEntry = ReturnType<ReturnType<typeof allCommunities>[number]["inbox"]>[number];
const buzzKey = (e: BuzzEntry) => (e.kind === "dm" ? `buzz:${e.community}:${e.ch}` : `buzz:${e.community}:${e.ch}:${e.msgs.at(-1)!.id}`);

function buzzSource(e: BuzzEntry): Source | null {
  if (!buzzNeedsReply(e)) return null;
  const c = allCommunities().find((x) => x.info.id === e.community);
  const last = e.msgs.at(-1)!;
  if (!c) return null;
  const key = buzzKey(e);
  const dm = e.kind === "dm";
  const area = e.area ? config().areas.find((a) => a.id === e.area)?.label : null;
  return {
    key,
    stamp: last.id,
    item: `buzz:${e.ch}:${last.id}`,
    has: () => store.fresh(key, last.id) != null,
    make: () => {
      // The conversation as Jeff reads it: a DM's last messages, a mention's thread (or what led up to it).
      let msgs: Msg[] = dm ? c.store.channelMessages(e.ch, 14) : last.root ? c.store.thread(last.root).slice(-14) : c.store.channelMessages(e.ch, 40).filter((m) => m.at <= last.at).slice(-6);
      if (!msgs.some((m) => m.id === last.id)) msgs = [...msgs, c.store.get(last.id)!].filter(Boolean);
      const ctx = msgs.map((m) => {
        const v = c.view(m);
        return `--- ${v.mine ? `${user()} (du schreibst für ihn)` : v.from} · ${when(m.at)}\n${m.text.trim().slice(0, 3000)}`;
      });
      const where = dm ? e.channel : `#${e.channel}`;
      return chatDraft(key, last.id, `Entwurf · Buzz · ${where}`, chatPrompt({ network: "Buzz", where, dm, area }), ctx.join("\n\n"));
    },
  };
}

const buzzEntries = () => allCommunities().flatMap((c) => c.inbox());

/* ---------- Mail (Jeff's own mail draft) ---------- */

function mailSource(t: ThreadRow): Source | null {
  if (!mailNeedsReply(t)) return null;
  const key = `mail:${t.box}:${t.id}`;
  const notes = () => notesOf(t.box, t.id);
  return {
    key,
    stamp: t.hist ?? "",
    item: key,
    has: () => {
      const d = notes().draft;
      return !!d && !d.stale;
    },
    working: () => notes().working.includes("draft"),
    make: async () => {
      // A mail whose text the copy does not have (only HTML or a picture): Jeff would only say so, not draft.
      const last = (threadMessages(t.box, t.id) as { id: string; is_me: number; body_text: string | null; has_html: number }[]).filter((m) => !m.is_me).at(-1);
      if (!last || !readableBody(t.box, last)) throw new Error("Die Mail hat keinen Text, den Jeff lesen kann");
      const t0 = Date.now();
      await runJeff("draft", { box: t.box, thread: t.id, model: model() });
      console.log(`[drafts] ${key} ${Date.now() - t0} ms ${model()}`);
    },
  };
}

const mailThreads = () => {
  const boxes = config().mail.mailboxes.map((b) => b.id);
  try {
    return inboxSplit(boxes).items;
  } catch {
    return []; // the mail copy is not open yet
  }
};

/* ---------- WhatsApp ---------- */

const waKey = (c: WaChat) => (c.group ? `wa:${c.id}:${c.mention!.id}` : `wa:${c.id}`);
const waStamp = (c: WaChat) => (c.group ? c.mention!.id : String(c.at));

function waSource(c: WaChat): Source | null {
  if (!waNeedsReply(c)) return null;
  const key = waKey(c);
  const stamp = waStamp(c);
  return {
    key,
    stamp,
    item: c.group ? `wa:${c.id}:m${c.mention!.id}` : `wa:${c.id}:${c.at}`,
    has: () => store.fresh(key, stamp) != null,
    make: async () => {
      const d = await agentMessages(c.id, 16);
      const msgs: { at: number; fromMe: boolean; body: string; author: string | null }[] = d.messages ?? [];
      const ctx = msgs
        .filter((m) => m.body?.trim())
        .map((m) => `--- ${m.fromMe ? `${user()} (du schreibst für ihn)` : (m.author ?? c.name)} · ${when(m.at > 1e12 ? m.at / 1000 : m.at)}\n${m.body.trim().slice(0, 3000)}`);
      if (!ctx.length) throw new Error("Im Chat steht kein Text, auf den Jeff antworten könnte");
      return chatDraft(key, stamp, `Entwurf · WhatsApp · ${c.name}`, chatPrompt({ network: "WhatsApp", where: c.name, dm: !c.group }), ctx.join("\n\n"));
    },
  };
}

/* ---------- the pass ---------- */

function sources(): Source[] {
  const out: (Source | null)[] = [];
  for (const e of buzzEntries()) out.push(buzzSource(e));
  for (const t of mailThreads()) out.push(mailSource(t));
  for (const c of waChatsNow()) out.push(waSource(c));
  return out.filter((s): s is Source => !!s);
}

const want = (s: Source, force = false) => queue.want({ key: s.key, stamp: s.stamp, run: s.make }, s.has() || !!s.working?.(), force);

/** Asks for every missing draft. Cards Alex already put away or moved to later get none. */
export function draftPass() {
  if (!on()) return;
  for (const s of sources()) {
    const st = eingangItem(s.item);
    if (st?.done || (st?.later && st.later > Date.now())) continue;
    want(s);
  }
}

function replyOf(s: Source | null): Reply | undefined {
  if (!s || !on()) return undefined;
  const st = s.working?.() ? "working" : queue.state(s.key, s.stamp, s.has());
  // "none": the card needs an answer but has no draft and none coming (put away, or the pass has not reached it
  // yet); Alex can ask for one ("Entwurf schreiben"), like after a failure.
  return { key: s.key, state: st ?? "none", ...(st === "failed" ? { error: queue.error(s.key) } : {}) };
}

/** A Buzz inbox entry with Jeff's draft (for /api/buzz/inbox). */
export function withBuzzDraft(e: BuzzEntry) {
  const s = buzzSource(e);
  const reply = replyOf(s);
  if (!reply) return e;
  return { ...e, reply, ...(reply.state === "ready" ? { draft: store.fresh(s!.key, s!.stamp)! } : {}) };
}

/** A mail Eingang thread with Jeff's mail draft (for /api/mail/eingang). */
export function withMailDraft<T extends ThreadRow>(t: T) {
  const s = mailSource(t);
  const reply = replyOf(s);
  if (!reply) return t;
  return { ...t, reply, ...(reply.state === "ready" ? { draft: notesOf(t.box, t.id).draft!.text } : {}) };
}

function withWaDraft(c: WaChat): WaChat {
  const s = waSource(c);
  const reply = replyOf(s);
  if (!reply) return c;
  return { ...c, reply, ...(reply.state === "ready" ? { draft: store.fresh(s!.key, s!.stamp)! } : {}) } as WaChat;
}

let started = false;
export function startDrafts() {
  if (started) return;
  started = true;
  decorateWaChats(withWaDraft);
  let t: ReturnType<typeof setTimeout> | null = null;
  const soon = (ms = 1000) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      try {
        draftPass();
      } catch (e: any) {
        console.warn(`[drafts] pass: ${e?.message ?? e}`);
      }
    }, ms);
  };
  const WAKE = new Set(["buzz.status", "buzz.msg", "buzz.read", "buzz.channels", "mail.changed", "wa.chats", "eingang.changed"]);
  onPublish((ev) => WAKE.has(ev.t) && soon());
  soon(20_000); // after Buzz, mail and WhatsApp have loaded
  setInterval(() => soon(0), 120_000).unref();
}

export function draftRoutes() {
  /** "Entwurf schreiben" (or "Steuern" on a card without one): makes the card's draft now, also after a failure. */
  route("POST", "/api/eingang/draft", async (req) => {
    const b = await req.body();
    const key = need(b.key, "key");
    if (!on()) throw new HttpError(409, "Entwürfe sind ausgeschaltet");
    const s = sources().find((x) => x.key === key);
    if (!s) throw new HttpError(404, "Diese Karte braucht keinen Entwurf mehr");
    want(s, true);
    return { reply: replyOf(s) };
  });
}
