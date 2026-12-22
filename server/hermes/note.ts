// The hidden note Jeff adds to every turn the app submits. It tells the agent what this window can
// render and in which Bereich the session sits. The page strips it from shown messages (same marker).
import { config } from "../core/config.ts";

export const NOTE_MARKER = "\n\n[Jeff · App]\n";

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

export const stripNote = (text: string) => text.split(NOTE_MARKER)[0];

/** Adds the note to a prompt.submit frame once; every other frame passes unchanged. */
export function withNote(frame: string, area?: string): string {
  if (!frame.includes('"prompt.submit"')) return frame;
  try {
    const j = JSON.parse(frame);
    const text = j?.params?.text;
    if (j.method !== "prompt.submit" || typeof text !== "string" || text.includes(NOTE_MARKER) || text.trimStart().startsWith("/")) return frame;
    j.params.text = text + NOTE_MARKER + displayNote(area);
    return JSON.stringify(j);
  } catch {
    return frame;
  }
}
