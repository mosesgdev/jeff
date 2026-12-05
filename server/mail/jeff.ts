// Jeff in mail: a short summary of a thread and a reply draft. Both are text Jeff writes on the
// server's Hermes gateway client; Jeff never sends. A draft only fills Alex's composer, and only
// Alex's click sends it (after the page's 8 s hold).
//
// Results are kept per thread in the local copy (table jeff_note), with the thread's historyId at
// the time, so every device sees the same summary and draft, and a newer mail marks them as old.
// Changes go out on the live stream as mail.jeff.
import { HttpError } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { askJeff } from "../hermes/ask.ts";
import { config } from "../core/config.ts";
import { mailDb } from "./db.ts";
import { threadMessages, threadRow } from "./store.ts";
import { areaOf } from "./areas.ts";
import { mailbox } from "./transport.ts";

export type Kind = "summary" | "draft";
export type Note = { kind: Kind; text: string; hist: string; at: string; stale: boolean };

const noDirectives = (s: string) => s.replace(/^\s*::[a-z][\w-]*\{[^\n]*\}\s*$/gim, "").trim();
const working = new Map<string, Kind[]>();
const key = (box: string, thread: string) => `${box}:${thread}`;

export function notesOf(box: string, thread: string) {
  const hist = threadRow(box, thread)?.hist ?? "";
  const rows = mailDb().prepare("select kind, text, hist, at from jeff_note where box=? and thread=?").all(box, thread) as { kind: Kind; text: string; hist: string; at: string }[];
  const out: Partial<Record<Kind, Note>> = {};
  for (const r of rows) out[r.kind] = { ...r, text: noDirectives(r.text), stale: !!hist && r.hist !== hist };
  return { ...out, working: working.get(key(box, thread)) ?? [] };
}

/** The thread as Jeff reads it: newest messages last, long bodies cut. */
function threadText(box: string, thread: string) {
  const msgs = threadMessages(box, thread).slice(-10) as any[];
  const parts = msgs.map((m) => {
    const who = m.is_me ? `Alex (${m.from_addr})` : `${m.from_name || m.from_addr} <${m.from_addr}>`;
    const when = new Date(m.at).toLocaleString("de-DE", { timeZone: "Europe/Vienna" });
    const body = String(m.body_text ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 5000);
    const files = (m.attachments ?? []).map((a: any) => a.name).filter(Boolean);
    return `--- Von: ${who} · ${when}\nAn: ${m.to_addrs}${m.cc_addrs ? `\nCc: ${m.cc_addrs}` : ""}${files.length ? `\nAnhänge: ${files.join(", ")}` : ""}\n\n${body}`;
  });
  let text = parts.join("\n\n");
  if (text.length > 24_000) text = "[ältere Teile gekürzt]\n" + text.slice(-24_000);
  return text;
}

function prompt(kind: Kind, o: { box: string; thread: string; hint?: string; mode?: string }) {
  const t = threadRow(o.box, o.thread)!;
  const area = areaOf(o.box, o.thread, t.last_addr);
  const areaLabel = config().areas.find((a) => a.id === area)?.label ?? area;
  const head = `Mail-Thread im Postfach ${mailbox(o.box).email}${areaLabel ? ` (Bereich ${areaLabel})` : ""}, Betreff „${t.subject}“.`;
  if (kind === "summary")
    return `${head}\nFass diesen Thread für Alex kurz zusammen, auf Deutsch: höchstens drei knappe Stichpunkte, worum es geht und was zuletzt passiert ist, dann eine Zeile „Für dich:“ mit dem, was Alex tun oder entscheiden muss (oder „nichts zu tun“). Keine Einleitung, keine Rückfragen, nutze keine Tools.`;
  return [
    head,
    `Schreib Alex' ${o.mode === "all" ? "Antwort an alle" : "Antwort"} auf die letzte Mail in diesem Thread, in seiner Stimme: Sprache und Du/Sie wie im Verlauf, kurz und konkret, keine Floskeln. Unterschreib so, wie Alex im Verlauf unterschreibt, sonst mit „Alexander“.`,
    o.hint?.trim() ? `Alex' Vorgabe für die Antwort: ${o.hint.trim()}` : "",
    "Gib nur den Text der Mail aus, ohne Betreff, ohne zitierten Verlauf und ohne Erklärung. Du sendest nichts und nutzt keine Tools: Alex prüft den Entwurf und sendet selbst.",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function runJeff(kind: Kind, o: { box: string; thread: string; hint?: string; mode?: string }) {
  const t = threadRow(o.box, o.thread);
  if (!t) throw new HttpError(404, "unknown thread");
  const k = key(o.box, o.thread);
  const now = working.get(k) ?? [];
  if (now.includes(kind)) throw new HttpError(409, "Jeff ist schon dran");
  working.set(k, [...now, kind]);
  publish({ t: "mail.jeff", box: o.box, thread: o.thread });
  try {
    const r = await askJeff({ text: prompt(kind, o), title: `Mail · ${t.subject || "ohne Betreff"}`, context: threadText(o.box, o.thread), marker: "\n\n[Der Mail-Thread]\n" });
    // Jeff's display directives ("::view{…}") are for his chat, not for a mail or a summary.
    const text = r.text.replace(/^```[a-z]*\n?|\n?```$/g, "").trim();
    const clean = noDirectives(text);
    if (!clean) throw new Error("Jeff hat nichts geschrieben");
    mailDb()
      .prepare("insert into jeff_note(box,thread,kind,hist,text,chat,at) values(?,?,?,?,?,?,?) on conflict(box,thread,kind) do update set hist=excluded.hist, text=excluded.text, chat=excluded.chat, at=excluded.at")
      .run(o.box, o.thread, kind, t.hist ?? "", clean, r.chat, new Date().toISOString());
    return notesOf(o.box, o.thread);
  } finally {
    working.set(k, (working.get(k) ?? []).filter((x) => x !== kind));
    publish({ t: "mail.jeff", box: o.box, thread: o.thread });
  }
}

export function dropNote(box: string, thread: string, kind: Kind) {
  mailDb().prepare("delete from jeff_note where box=? and thread=? and kind=?").run(box, thread, kind);
  publish({ t: "mail.jeff", box, thread });
}
