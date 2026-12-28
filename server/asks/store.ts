// The "Jeff fragen" chats Alex leads (the Buzz panel, Steuern and Fokus in the Eingang): which Hermes session belongs
// to which place, and the words it is found by. data/asks.json, so a reload, a deploy or a restart loses none of them
// (Alex, 28 Dec: "Wo ist meine session die ich im buzz thread hatte?"). The conversation itself stays in Hermes only.
// They are no sessions of Jeff's: no list, no count, no push knows them until Alex opens one as a session
// (server/asks/index.ts). Automatic drafts and mail summaries never come in here.
import { JsonFile } from "../core/state.ts";

/** The one message a chat is about, enough to show it again when the page does not have it loaded. */
export type AskFocus = { id: string; root: string | null; from: string; text: string; jeff?: boolean };
export type AskChat = {
  /** Hermes' stored session id. */
  chat: string;
  /** `<community>|<channel>|<thread root or "">`; null: no place to come back to (Eingang, an old chat). */
  place: string | null;
  focus: AskFocus | null;
  /** The person or channel ("Rafael", "Thread in #dev") or the Eingang item's title. */
  where: string;
  area: string | null;
  title: string;
  /** Alex's questions, shortened: only what the search looks through. */
  asked: string[];
  at: number;
  updatedAt: number;
};
export type AskMeta = { place?: string | null; focus?: AskFocus | null; where: string; area?: string | null; /** a quick question's name, for the title */ label?: string };

const file = new JsonFile<{ chats: Record<string, AskChat> }>("asks.json", { chats: {} });
const all = () => Object.values(file.value.chats).sort((a, b) => b.updatedAt - a.updatedAt);

const line = (t: string, n: number) => {
  const x = t.replace(/\s+/g, " ").trim();
  return x.length <= n ? x : x.slice(0, n).replace(/\s+\S*$/, "") + " …";
};
export const askTitle = (where: string, q: string) => `${line(where, 60)}: ${line(q, 60)}`;

/** Alex asked something in `chat`: a new one is taken in, a known one moves up. Written at once. */
export function noteAsk(chat: string, q: string, m: AskMeta, at = Date.now()): AskChat {
  file.update((v) => {
    const c = (v.chats[chat] ??= { chat, place: m.place ?? null, focus: m.focus ?? null, where: line(m.where, 120), area: m.area ?? null, title: askTitle(m.where, m.label || q), asked: [], at, updatedAt: at });
    c.asked = [...c.asked, line(q, 300)].slice(-50);
    c.updatedAt = Math.max(at, c.updatedAt);
  });
  file.flush();
  return file.value.chats[chat];
}

/** Old chats made findable once (scripts/backfill-asks.ts): a known one stays as it is. */
export function addAsks(list: AskChat[]) {
  const fresh = list.filter((c) => !file.value.chats[c.chat]);
  if (fresh.length) (file.update((v) => fresh.forEach((c) => (v.chats[c.chat] = c))), file.flush());
  return fresh.length;
}

export const askOf = (chat: string): AskChat | undefined => (Object.hasOwn(file.value.chats, chat) ? file.value.chats[chat] : undefined);
export const askList = all;
/** The chats of one place, newest first. */
export const asksAt = (place: string) => all().filter((c) => c.place === place);

export function forgetAsk(chat: string) {
  if (!askOf(chat)) return;
  file.update((v) => delete v.chats[chat]);
  file.flush();
}

const fold = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
/** Every word must be in the person or channel, the message it is about, the title or one of Alex's questions. */
export function findAsks(q: string): AskChat[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return all().filter((c) => {
    const t = fold([c.title, c.where, c.focus?.from ?? "", c.focus?.text ?? "", ...c.asked].join("\n"));
    return words.every((w) => t.includes(w));
  });
}
