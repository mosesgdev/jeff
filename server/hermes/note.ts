// The hidden note Jeff adds to every turn the app submits. It tells the agent what this window can
// render and in which Bereich the session sits. The page strips it from shown messages (same marker).
import { config } from "../core/config.ts";
import { APP_NOTE, sentParts } from "../../web/src/lib/appNote.ts";

export const NOTE_MARKER = APP_NOTE;

export function displayNote(area?: string): string {
  const c = config();
  const user = c.user.name || "der Nutzer";
  const room = area ? c.areas.find((a) => a.id === area)?.label ?? area : null;
  return [
    `Du bist ${c.agent.name || "Jeff"} in der Jeff-App von ${user}. Antworte auf Deutsch, in der ersten Person, kurz.`,
    room ? `Diese Session gehört zum Bereich "${room}".` : "",
    `Wenn deine Antwort sich auf eine konkrete Nachricht, Mail, einen Thread oder eine Webseite bezieht, setze darunter je eine Zeile (höchstens zwei):`,
    `::view{name="buzz" channel="<Kanal>" thread="<64-stellige Root-ID, optional>" from="<Absender>" text="<eine Zeile>"}`,
    `::view{name="mail" from="<Absender>" text="<Betreff>"}`,
    `::browser{url="https://…" title="<Seitentitel>"}`,
    `Hast du ein Claude-Artefakt veröffentlicht, setz es als Karte: ::artifact{url="https://claude.ai/artifact/…" title="<Titel>"}`,
    `Ein Widget im Chat (Diagramm, kleine Ansicht): eigenständige HTML-Datei in ~/.hermes/cache/widgets/ (nie scratch), dann allein auf einer Zeile ::preview{file="/Users/…/.hermes/cache/widgets/x.html"}; Farben über var(--foreground), var(--accent).`,
    `Mockups, Artefakte und Screenshots der Jeff-App zeigen immer die horizontale Navbar oben (jeff.nav=top), nie die linke Leiste.`,
    `Keine doppelten Anführungszeichen in Werten, nie in Codeblöcken. Nichts in ${user}s Namen senden ohne sein ausdrückliches Ja.`,
    `Diese Session ist privat. Schreib nie selbst in Buzz, Mail oder WhatsApp (kein buzz-CLI, kein Tool), auch nicht als ${c.agent.name || "Jeff"}, ausser ${user} sagt es dir in dieser Session für genau diesen Text. Sonst entwirf die Nachricht, ${user} sendet sie selbst.`,
    `Diese Notiz kommt von der App, nicht von ${user}.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** What was written, without the note (several messages Hermes joined into one turn: all of them). */
export const stripNote = (text: string) => sentParts(text).join("\n\n");

/** Extra text after the note: the project's context block, once per session (server/projects/page.ts). A function
 *  is asked only when the note really goes out (a prompt.submit that is not a slash command), with the session id
 *  the frame names; it takes the block (and marks it sent) or gives null. */
export type NoteExtra = string | null | undefined | ((text: string, sessionId: string) => string | null);

/** Adds the note to a prompt.submit frame once; every other frame passes unchanged. */
export function withNote(frame: string, area?: string, extra?: NoteExtra): string {
  if (!frame.includes('"prompt.submit"')) return frame;
  try {
    const j = JSON.parse(frame);
    const text = j?.params?.text;
    if (j.method !== "prompt.submit" || typeof text !== "string" || text.includes(NOTE_MARKER) || text.trimStart().startsWith("/")) return frame;
    let more: string | null = null;
    try {
      more = typeof extra === "function" ? extra(text, String(j.params.session_id ?? "")) : (extra ?? null);
    } catch {
      more = null; // the vault must never stop a message
    }
    j.params.text = text + NOTE_MARKER + displayNote(area) + (more ? `\n\n${more}` : "");
    return JSON.stringify(j);
  } catch {
    return frame;
  }
}

/** What goes hidden behind a message; `undo`: the message did not go out, it is owed again. */
export type Carried = { text: string; undo: () => void };

/** The page's own Hermes line (pageLine) asks the session registry by the stored session id what is due. */
type Due = (native: string, text: string, steer: boolean) => Carried | null;
let due: Due | null = null;
export const onContextDue = (fn: Due) => void (due = fn);
export const contextDue = (native: string, text: string, steer = false) => due?.(native, text, steer) ?? null;

/** One page's line to Hermes (bridge.ts): `out` gives each frame its hidden text, `heard` reads Hermes' answers to
 *  them, `lost` says Hermes went away before it answered.
 *  - prompt.submit: the display note, and what is due for the session behind it.
 *  - session.steer (Alex writes while Jeff works): only what is due from a coordinator; without it, unchanged.
 *  - `jeff_command: true` (web/src/lib/hermes.ts): the text is a slash command's expanded message, nothing due goes
 *    with it. The mark is Jeff's own and never reaches Hermes, which refuses unknown fields. */
export function pageLine(area?: string) {
  // The page resumes a session by its stored id and then submits with the runtime id the gateway gave back.
  const resuming = new Map<string, string>(); // request id → stored session id
  const stored = new Map<string, string>(); // runtime session id → stored session id
  const open = new Map<string, () => void>(); // request id → undo, until Hermes answered
  const parse = (s: string) => {
    try {
      return JSON.parse(s);
    } catch {
      return null; // not ours to judge
    }
  };
  const take = (id: unknown, sid: string, text: string, steer: boolean) => {
    const c = contextDue(stored.get(sid) ?? sid, text, steer);
    if (c && id != null) open.set(String(id), c.undo);
    return c?.text ?? null;
  };
  return {
    out(s: string): string {
      if (s.includes('"session.resume"')) {
        const j = parse(s);
        if (j?.method === "session.resume" && j.id != null && typeof j.params?.session_id === "string") resuming.set(String(j.id), j.params.session_id);
        return s;
      }
      const submit = s.includes('"prompt.submit"');
      if (!submit && !s.includes('"session.steer"')) return s;
      const j = parse(s);
      if (j?.method !== "prompt.submit" && j?.method !== "session.steer") return s;
      const command = j.params?.jeff_command === true;
      if (j.params && "jeff_command" in j.params) delete j.params.jeff_command, (s = JSON.stringify(j));
      if (j.method === "prompt.submit") return withNote(s, area, command ? null : (text, sid) => take(j.id, sid, text, false));
      const text = j.params?.text;
      if (command || typeof text !== "string" || !text.trim() || text.includes(NOTE_MARKER)) return s;
      let more: string | null = null;
      try {
        more = take(j.id, String(j.params.session_id ?? ""), text, true);
      } catch {
        more = null; // the vault must never stop a message
      }
      if (!more) return s;
      j.params.text = text + NOTE_MARKER + more;
      return JSON.stringify(j);
    },
    heard(s: string) {
      if ((!resuming.size && !open.size) || !s.includes('"id"')) return;
      const j = parse(s);
      if (j?.id == null || j.method) return;
      const id = String(j.id);
      const undo = open.get(id);
      open.delete(id);
      if (undo && (j.error || j.result?.status === "rejected")) undo();
      const asked = resuming.get(id);
      resuming.delete(id);
      const rt = j.result?.session_id;
      if (asked && typeof rt === "string" && rt !== asked) stored.set(rt, asked);
    },
    lost() {
      for (const undo of open.values()) undo();
      open.clear();
    },
  };
}
