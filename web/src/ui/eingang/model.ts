// The Eingang's data model (features.redesign). One shape for everything that waits for Alex, whatever
// layer it comes from. Nothing here names a vendor or a harness: an item has a kind (what Alex does with
// it), a layer key for its logo, an area and a place inside it. Adapters below build items from what the
// Jeff server already has (mail needs-you, Buzz threads, sessions). Only real data: nothing is made up.
import type { MailThread } from "../../lib/mail.ts";
import type { Reminder } from "../../lib/reminders.ts";
import type { Session } from "../../lib/sessions.ts";
import type { WaChat, WaOutItem } from "../../lib/whatsapp.ts";
import type { BuzzInboxEntry } from "../../lib/buzz.ts";
import type { LearnedDay, LearnedFact, OpsProposal } from "../../lib/ops.ts";
import { cleanPreview } from "../../lib/preview.ts";
import type { Reply } from "../../lib/drafts.ts";
import { deFormat } from "../../lib/dates.ts";

export type Kind = "mail" | "chat" | "update" | "ticket" | "decision" | "meeting" | "thread" | "event" | "note";

export interface Msg {
  author: string;
  at: string;
  text: string;
  /** The message is Alex's own. */
  mine?: boolean;
}

export type Body =
  | { k: "mail"; to: string; /** The address a reply goes to. */ addr?: string; subject: string; text: string; history: Msg[] }
  | { k: "chat"; channel: string; network: string; history: Msg[]; draft?: string; bullets?: string[]; /** A direct chat (no #channel). */ dm?: boolean }
  | { k: "update"; top: string; groups: [string, [string, string][]][]; channel?: string; network: string }
  | { k: "ticket"; key: string; name: string; rows: [string, string, string][]; comment?: string; note?: string }
  | { k: "decision"; context: string; question: string; note?: string; options: { label: string; detail?: string; recommended?: boolean; value?: string }[]; answer?: "approval" | "question" | "choice" | "proposal" | "wa-send"; /** answer "proposal": the proposal's file in /ops. */ proposal?: string; /** answer "wa-send": the outbox id and the file that goes along. */ outbox?: string; file?: { name: string; size: number; kind: string } }
  | { k: "meeting"; event: string; when: string; people: string[]; via?: string; from?: string; groups: [string, string[]][] }
  | { k: "thread"; channel: string; network: string; history: Msg[] }
  | { k: "event"; event: string; when: string; rows: [string, string, string][]; note?: string }
  | { k: "learned"; facts: LearnedFact[] }
  | { k: "note"; text: string };

export interface Item {
  id: string;
  kind: Kind;
  title: string;
  /** Key into the logo table (logos.ts): the layer underneath. */
  logo: string;
  area?: string;
  /** The place inside the area: a person, a channel, a calendar. */
  where?: string;
  /** Who this is for, for "Nach Personen". `self` = only for Alex. */
  person: string;
  self?: boolean;
  since: number;
  /** Label of the main action ("Senden", "In Buzz posten", "Änderungen anwenden" …). */
  action: string;
  /** The main action sends something in Alex's name (held 8 s, undo). */
  sends: boolean;
  /** The main action only opens the item where it lives (no prepared action yet); it stays open here. */
  opens?: boolean;
  body: Body;
  /** A session behind the item (opens with "Session öffnen"). */
  session?: string;
  /** Where "Original" / "In … öffnen" goes. */
  open?: Open;
  /** Jeff already did it on his own (the "Jeff hat … allein erledigt" list). */
  auto?: { outcome: string; at: string };
  /** The card waits for Alex's answer: where Jeff's reply draft stands (the text is in the body). */
  reply?: Reply;
}

export type Open =
  | { to: "mail"; box: string; id?: string; thread?: string }
  | { to: "buzz"; c: string; ch: string; root?: string; id?: string }
  | { to: "chat"; wa: string; id?: string }
  | { to: "calendar" }
  | { to: "session"; id: string }
  | { to: "url"; url: string };

export const WORDS = ["Null", "Ein", "Zwei", "Drei", "Vier", "Fünf", "Sechs", "Sieben", "Acht", "Neun", "Zehn", "Elf", "Zwölf"];

const WEEKDAY = new Intl.DateTimeFormat("de-DE", { weekday: "short" });
const dayKey = (d: Date) => d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
const hhmm = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  if (dayKey(d) === dayKey(today)) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return "Gestern";
  return WEEKDAY.format(d).replace(".", "");
};
export const clock = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** How long something has waited, the way the mockup says it ("seit 3 Tagen", "seit gestern", "seit 08:55"). */
export function age(since: number): { text: string; old: boolean } {
  const d = (Date.now() - since) / 86_400_000;
  if (d >= 2) return { text: `seit ${Math.floor(d)} Tagen`, old: d >= 3 };
  const s = new Date(since);
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (s.toDateString() === y.toDateString() || d >= 1) return { text: "seit gestern", old: false };
  if (s.getHours() < 9) return { text: "seit heute früh", old: false };
  return { text: `seit ${hhmm(since)}`, old: false };
}

/* ---------- logos ---------- */
export const logoForHarness = (h: string) => (h.startsWith("t3") ? "t3" : "jeff");

/* ---------- adapters ---------- */
// Which mail needs Alex is decided once, on the server (server/mail/needsYou.ts): real person, inbox,
// not mine, not a Gmail category, not machine-written. These adapters only shape what comes back.

/** Mail snippets can carry HTML entities ("&agrave;"): shown as the characters they stand for. */
const plain = (s: string) => (/&[#\w]+;/.test(s) ? (new DOMParser().parseFromString(s, "text/html").documentElement.textContent ?? s) : s);

/** One mail thread that needs Alex, with Jeff's reply draft once it is there (server/eingang/replies.ts). Sending
 *  stays off, so the action opens the mail. */
export function fromMail(t: MailThread, area?: string): Item {
  const since = t.last_at || Date.now();
  return {
    id: `mail:${t.box}:${t.id}`,
    kind: "mail",
    title: t.subject || "(ohne Betreff)",
    logo: "gmail",
    area,
    where: t.last_from,
    person: t.last_from,
    since,
    action: "Original öffnen",
    sends: false,
    opens: true,
    body: { k: "mail", to: t.last_from, addr: t.last_addr, subject: /^(re|aw):/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, text: t.draft ?? "", history: [{ author: t.last_from, at: hhmm(since), text: plain(t.snippet) }] },
    open: { to: "mail", box: t.box, thread: t.id },
    reply: t.reply,
  };
}

/** A session that waits for Alex: a question or an approval. */
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + " …" : t);

export function fromSession(s: Session): Item | null {
  if (s.archived) return null;
  // A worker's answer or failure goes to the session that started it (its orchestrator reports to Alex);
  // only a decision it waits for is Alex's own.
  if (s.parent && !s.branch && s.state !== "waiting") return null;
  // A side question (/btw) never needs Alex: he asked it beside a session and reads it there.
  if (s.side) return null;
  // A session is in the Eingang only while it needs Alex: an answer handed back to him, a question or
  // approval, or a failure. Its card always shows the current state (the server reconciles sessions with
  // what Hermes stored, server/sessions/index.ts reconcileSessions); once Alex replies it leaves.
  const t3 = s.harness.startsWith("t3");
  const who = t3 ? "T3" : "Jeff";
  // The card's title is the session's own; what happened ("Antwort von Jeff", "Hängt fest", …) is said once, in its
  // context line and the list row's line under the title (`where`), as on the iPhone (DESIGN.md §9 "Eingang-Karte").
  const ctxOf = (event: string) => (t3 ? `T3 Code · ${event}` : event);
  const pickFrom = (a: NonNullable<Session["ask"]>) => a.options.map((o) => ({ label: o.label, detail: o.description, recommended: /\(recommended\)|\(empfohlen\)/i.test(o.label), value: o.reply ?? o.label }));
  // An answer that ends in a question with options: the card asks it, a pick answers in place.
  if (s.state === "replied" && s.ask?.options.length && !s.ask.groups)
    return {
      id: "ses:" + s.id + ":r" + (s.stateAt ?? s.updatedAt),
      kind: "decision",
      title: s.title,
      logo: logoForHarness(s.harness),
      area: s.area ?? undefined,
      where: `${who} fragt`,
      person: "Nur für dich",
      self: true,
      since: s.updatedAt,
      action: "Antworten",
      sends: false,
      opens: false,
      session: s.id,
      body: { k: "decision", context: ctxOf(`${who} fragt`), question: s.ask.question, note: s.note ?? undefined, options: pickFrom(s.ask), answer: "choice" },
      open: { to: "session", id: s.id },
    };
  if (s.state === "replied")
    return {
      // Keyed on when this answer came in, not on the last change: a move or a preview update must not
      // turn it into a new item and lose what Alex did with it.
      id: "ses:" + s.id + ":r" + (s.stateAt ?? s.updatedAt),
      kind: "decision",
      title: s.title,
      logo: logoForHarness(s.harness),
      area: s.area ?? undefined,
      where: `Antwort von ${who}`,
      person: "Nur für dich",
      self: true,
      since: s.updatedAt,
      action: "Session öffnen",
      sends: false,
      opens: true,
      session: s.id,
      body: { k: "decision", context: ctxOf(`Antwort von ${who}`), question: (s.answer?.trim() || cleanPreview(s.preview)) || `${who} hat geantwortet.`, note: s.note ?? undefined, options: [], answer: "question" },
      open: { to: "session", id: s.id },
    };
  // Stuck: Alex has to look (retry, rephrase or close). Only fresh failures; old ones are history.
  if (s.state === "failed" && !s.closedAt && Date.now() - (s.stateAt ?? s.updatedAt) < 2 * 86_400_000)
    return {
      id: "ses:" + s.id + ":f" + (s.stateAt ?? s.updatedAt),
      kind: "decision",
      title: s.title,
      logo: logoForHarness(s.harness),
      area: s.area ?? undefined,
      where: "Hängt fest",
      person: "Nur für dich",
      self: true,
      since: s.updatedAt,
      action: "Session öffnen",
      sends: false,
      opens: true,
      session: s.id,
      body: { k: "decision", context: ctxOf("Hängt fest"), question: clip(cleanPreview(s.preview), 320) || `${who} ist nicht weitergekommen.`, note: s.note ?? undefined, options: [], answer: "question" },
      open: { to: "session", id: s.id },
    };
  // Running, done or closed: nothing for Alex to do, so no card (the Eingang is an inbox, not a status board).
  if (s.state !== "waiting") return null;
  const approval = (s.preview ?? "").startsWith("Freigabe:");
  // A secret is typed only into the session's own card, so this card just opens the session.
  const secret = (s.preview ?? "").startsWith("Braucht ein Secret:");
  // T3 asks with choices: the card is that question, its choices answer it right here.
  const ask = !approval && s.ask?.question ? s.ask : null;
  const question = ask?.question || cleanPreview(s.preview) || "Die Session wartet auf dich.";
  const ctx = ctxOf(secret ? "Braucht ein Secret" : "Wartet auf deine Entscheidung");
  return {
    id: "ses:" + s.id + (s.stateAt ? ":w" + s.stateAt : ""),
    kind: "decision",
    title: s.title,
    logo: logoForHarness(s.harness),
    area: s.area ?? undefined,
    where: secret ? "Braucht ein Secret" : approval ? "Wartet auf deine Freigabe" : "Wartet auf deine Entscheidung",
    person: "Nur für dich",
    self: true,
    since: s.updatedAt,
    action: approval || (ask?.options.length && !ask.groups) ? "Entscheiden" : "Session öffnen",
    sends: false,
    opens: !approval && !(ask?.options.length && !ask.groups),
    session: s.id,
    body: approval
      ? { k: "decision", context: ctxOf("Wartet auf deine Freigabe"), question, options: [{ label: "Erlauben", detail: "Die Session macht weiter.", value: "once" }, { label: "Ablehnen", detail: "Die Session bekommt ein Nein und fragt neu.", value: "deny" }], answer: "approval" }
      : ask?.options.length && !ask.groups
        ? { k: "decision", context: ctx, question, note: s.note ?? undefined, options: pickFrom(ask), answer: "choice" }
        : { k: "decision", context: ctx, question, note: s.note ?? undefined, options: [], answer: "question" },
    open: { to: "session", id: s.id },
  };
}

/* ---------- outcome lines ---------- */
export type DoneKind = "act" | "done";
export interface Outcome {
  icon: "reply" | "check" | "ticket" | "branch" | "doc" | "play" | "calck";
  pre: string;
  target?: string;
  post?: string;
  at: string;
  /** What the target link opens: the place, or the session that was started. */
  link?: "place" | "session";
}

/** What putting it away without acting is called, per kind. */
export const shelf = (it: Item) => (it.kind === "decision" ? "Ohne Entscheidung abgelegt" : it.kind === "update" ? "Ohne Senden abgelegt" : it.sends ? "Ohne Antwort abgelegt" : it.kind === "ticket" ? "Ohne Änderung abgelegt" : "Abgelegt");
export const shelfTip = (it: Item, opt: number | null) => (it.kind === "decision" ? (opt == null ? "Ablegen, ohne zu entscheiden" : "Mit dieser Auswahl entscheiden") : it.sends ? "Ablegen, ohne zu senden" : it.kind === "ticket" ? "Ablegen, ohne zu ändern" : "Ablegen");

export interface Done {
  kind: DoneKind;
  at: string;
  /** Sending is off in this version: the text was not sent. */
  held?: boolean;
  decided?: string;
  session?: string;
}

export function outcome(it: Item, d: Done): Outcome {
  const at = d.at;
  if (d.session) return { icon: "play", pre: "Session ", target: it.title.replace(/ (ist|wartet|braucht).*$/, ""), post: " gestartet", at, link: "session" };
  if (d.kind === "done") return { icon: "check", pre: shelf(it), at };
  if (d.held) return { icon: "reply", pre: "Nicht gesendet, Senden ist hier noch aus", at };
  const b = it.body;
  if (b.k === "update") return b.channel ? { icon: "reply", pre: "Update in ", target: b.channel, post: " gepostet", at, link: "place" } : { icon: "reply", pre: "Update an ", target: it.where, post: " gesendet", at, link: "place" };
  if (b.k === "mail") return { icon: "reply", pre: "Geantwortet an ", target: b.to, at, link: "place" };
  if (b.k === "chat") return (it.sends && b.network === "WhatsApp") || b.dm ? { icon: "reply", pre: "Geantwortet an ", target: b.channel, at, link: "place" } : { icon: "reply", pre: "In ", target: b.channel, post: " gepostet", at, link: "place" };
  if (b.k === "ticket") return { icon: "ticket", pre: "", target: b.key || "Ticket", post: " geändert", at, link: "place" };
  if (b.k === "decision") return { icon: "branch", pre: "Entschieden: " + (d.decided ?? ""), at };
  if (b.k === "meeting") return { icon: "doc", pre: "Vorbereitung gesichert", at };
  if (b.k === "event") return { icon: "calck", pre: "Zugesagt", at };
  return { icon: "check", pre: "Erledigt", at };
}
export const outcomeText = (o: Outcome) => `${o.pre}${o.target ?? ""}${o.post ?? ""} · ${o.at}`;

/** The status line on a done card's draft ("Gesendet um 18:02", "Entschieden: Migrieren" …). */
export function doneStatus(it: Item, d: Done): string {
  if (d.kind === "done") return shelf(it);
  if (d.held) return "Nicht gesendet";
  if (it.body.k === "decision") return "Entschieden: " + (d.decided ?? "");
  if (it.body.k === "update" && it.body.channel) return "Gepostet um " + d.at;
  if (it.sends) return "Gesendet um " + d.at;
  return ((({ ticket: "Angewendet um ", meeting: "In Notizen gesichert um ", thread: "Durchgearbeitet um ", event: "Zugesagt um " }) as Record<string, string>)[it.body.k] ?? "Erledigt um ") + d.at;
}

export function toastText(it: Item, kind: DoneKind | "later", opt: number | null): string {
  if (kind === "later") return "Auf später gelegt.";
  if (kind === "done") return shelf(it) + ".";
  if (it.sends) return "Wird in 8 s gesendet.";
  if (it.body.k === "decision" && it.body.answer === "wa-send") return opt === 1 ? "Verworfen, nichts gesendet." : "Wird in 8 s gesendet.";
  if (it.body.k === "decision") return "Entschieden: " + (it.body.options[opt ?? 0]?.label ?? "") + ".";
  return ({ ticket: "Änderungen angewendet.", meeting: "Vorbereitung gesichert.", event: "Zugesagt." } as Record<string, string>)[it.body.k] ?? "Erledigt.";
}

/** A reminder that fell due: the message comes back until Alex marks it done. Its id carries the due
 *  time, so setting a new reminder on the same message brings it back again. */
export function fromReminder(r: Reminder): Item {
  const network = r.source === "buzz" ? "Buzz" : "WhatsApp";
  return {
    id: `remind:${r.id}:${r.due}`,
    kind: "chat",
    title: r.who === r.where || !r.where ? `Erinnerung: Nachricht von ${r.who}` : `Erinnerung: ${r.who} in ${r.where}`,
    logo: r.source === "buzz" ? "buzz" : "wa",
    where: r.where,
    person: r.who,
    since: r.due,
    action: `In ${network} öffnen`,
    sends: false,
    opens: true,
    body: { k: "chat", channel: r.where, network, history: [{ author: r.who, at: hhmm(r.set), text: r.text }] },
    open: r.source === "buzz" ? { to: "buzz", c: r.c ?? "", ch: r.ch, root: r.root, id: r.msg } : { to: "chat", wa: r.ch, id: r.msg },
  };
}

/** A WhatsApp chat that waits for Alex (WhatsApp's own unread state): a direct chat with unread messages,
 *  or a group where an unread message @-mentions him (other group chatter is not for the Eingang). A new
 *  message gives a new id, so a chat that was marked done comes back when it moves on. */
export function fromWaChat(c: WaChat): Item | null {
  if (c.group) {
    const m = c.mention;
    if (!m) return null;
    const who = m.author ?? c.name;
    return {
      id: `wa:${c.id}:m${m.id}`,
      kind: "chat",
      title: `${who} erwähnt dich in ${c.name}`,
      logo: "wa",
      where: c.name,
      person: who,
      since: m.at,
      action: "In WhatsApp öffnen",
      sends: false,
      opens: true,
      body: { k: "chat", channel: c.name, network: "WhatsApp", history: [{ author: who, at: hhmm(m.at), text: m.body }], draft: c.draft },
      open: { to: "chat", wa: c.id, id: m.id },
      reply: c.reply,
    };
  }
  const text = c.last?.body?.trim() || (c.last ? "Anhang" : "");
  return {
    id: `wa:${c.id}:${c.at}`,
    kind: "chat",
    title: c.unread > 1 ? `${c.unread} Nachrichten von ${c.name}` : `Nachricht von ${c.name}`,
    logo: "wa",
    where: c.name,
    person: c.name,
    since: c.at,
    action: "In WhatsApp öffnen",
    sends: false,
    opens: true,
    body: { k: "chat", channel: c.name, network: "WhatsApp", history: text ? [{ author: c.last?.fromMe ? "Du" : c.name, at: hhmm(c.at), text, mine: c.last?.fromMe }] : [], draft: c.draft },
    open: { to: "chat", wa: c.id },
    reply: c.reply,
  };
}

/** A Buzz DM or an @-mention that waits for Alex (server/buzz BuzzStore.inboxFor). The id carries the
 *  newest message, so a DM that was marked done comes back when someone writes again. */
export function fromBuzz(e: BuzzInboxEntry): Item | null {
  const last = e.msgs.at(-1);
  if (!last) return null;
  const since = last.at * 1000;
  const dm = e.kind === "dm";
  return {
    id: `buzz:${e.ch}:${last.id}`,
    kind: "chat",
    title: dm ? (e.count > 1 ? `${e.count} Nachrichten von ${e.channel}` : `Nachricht von ${e.channel}`) : e.kind === "thread" ? `${last.from} antwortet im Thread in #${e.channel}` : `${last.from} erwähnt dich in #${e.channel}`,
    logo: "buzz",
    area: e.area ?? undefined,
    where: dm ? e.channel : `#${e.channel}`,
    person: last.from,
    since,
    action: "In Buzz öffnen",
    sends: false,
    opens: true,
    body: { k: "chat", channel: dm ? e.channel : `#${e.channel}`, network: "Buzz", dm, history: e.msgs.map((m) => ({ author: m.mine ? "Du" : m.from, at: hhmm(m.at * 1000), text: m.text, mine: m.mine })), draft: e.draft },
    open: { to: "buzz", c: e.community, ch: e.ch, root: last.root ?? undefined, id: last.id },
    reply: e.reply,
  };
}

/* ---------- /ops: what the agents learned ---------- */
const WRITERS: Record<string, string> = { jeff: "Jeff", hermes: "Jeff", t3: "T3", "claude-code": "Claude Code", codex: "Codex", worker: "Worker", alex: "Du" };
export const writerName = (w: string) => WRITERS[w] ?? (w || "Ein Agent");

/** One day's new facts in /ops: a digest to look at and put away, never a to-do. A fact filed later the
 *  same day gives a new id, so the card comes back with it. */
export function fromLearned(d: LearnedDay): Item {
  const n = d.facts.length;
  const areas = new Set(d.facts.map((f) => f.area));
  const day = new Date(d.at);
  const today = day.toDateString() === new Date().toDateString();
  return {
    id: `ops:learned:${d.day}:${n}`,
    kind: "note",
    title: `${today ? "Heute" : deFormat(day, { weekday: "long" })} gemerkt: ${n === 1 ? "ein Fakt" : `${(WORDS[n] ?? String(n)).toLowerCase()} Fakten`}`,
    logo: "jeff",
    area: areas.size === 1 ? ([...areas][0] ?? undefined) : undefined,
    where: "/ops",
    person: "Nur für dich",
    self: true,
    since: d.at,
    action: "Gesehen",
    sends: false,
    body: { k: "learned", facts: d.facts },
  };
}

/** A proposal an agent may not apply by itself (a rule page, someone else's context): Alex decides. */
export function fromProposal(p: OpsProposal): Item {
  return {
    id: `ops:proposal:${p.path}`,
    kind: "decision",
    title: `Vorschlag für /ops: ${p.title}`,
    logo: "jeff",
    area: p.area ?? undefined,
    where: "/ops",
    person: "Nur für dich",
    self: true,
    since: p.at,
    action: "Entscheiden",
    sends: false,
    body: {
      k: "decision",
      context: `/ops · ${p.bereich} · Vorschlag von ${writerName(p.writer)}`,
      question: p.text || p.description || p.title,
      note: p.source ? `Quelle: ${p.source}` : undefined,
      options: [{ label: "Übernehmen", detail: "Der Vorschlag wird ein Fakt im Gedächtnis des Bereichs.", value: "accept" }, { label: "Verwerfen", detail: "Der Vorschlag wird entfernt.", value: "drop" }],
      answer: "proposal",
      proposal: p.path,
    },
  };
}

/** A WhatsApp message an agent prepared (jeff_whatsapp_send): nothing leaves before Alex taps Senden here (held 8 s
 *  with Rückgängig); Verwerfen drops it. The agent hears the result in its session. */
export function fromWaOutbox(o: WaOutItem): Item {
  return {
    id: `wa:send:${o.id}`,
    kind: "decision",
    title: `WhatsApp an ${o.chatName} senden?`,
    logo: "wa",
    where: o.chatName,
    person: o.chatName,
    since: o.at,
    action: "Senden",
    sends: false,
    body: {
      k: "decision",
      context: `WhatsApp · an ${o.chatName} · vorbereitet von ${o.agent}`,
      question: o.text,
      note: o.reason,
      options: [{ label: "Senden", value: "send" }, { label: "Verwerfen", value: "drop" }],
      answer: "wa-send",
      outbox: o.id,
      file: o.file ? { name: o.file.name, size: o.file.size, kind: o.file.kind } : undefined,
    },
    open: { to: "chat", wa: o.chat },
  };
}
