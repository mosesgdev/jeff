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

/** The page's own Hermes line (bridge.ts) asks the session registry for a due context by the stored session id. */
let due: ((native: string, text: string) => string | null) | null = null;
export const onContextDue = (fn: (native: string, text: string) => string | null) => void (due = fn);
export const contextDue = (native: string, text: string) => due?.(native, text) ?? null;
