// The hidden note Jeff adds to every turn the app submits. It tells the agent what this window can
// render and in which Bereich the session sits. The page strips it from shown messages (same marker).
import { config } from "../core/config.ts";
import { ARTIFACT_DIR } from "./publish.ts";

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
    `Soll ${user} etwas zum Ansehen bekommen (Dokument, Angebot, Präsentation, Tabelle, Seite, Übersicht), mach daraus ein Claude-Artefakt: schreib eine eigenständige HTML-Datei (alles inline, mit <title>, Dateiname nur aus Buchstaben, Ziffern, - _ .) nach ${ARTIFACT_DIR}/, veröffentliche sie mit dem Tool jeff_publish_artifact (für eine neue Fassung mit url = Link des Artefakts) und setz darunter ::artifact{url="<Link>" title="<Titel>" kind="document|presentation|spreadsheet|site|dashboard" updated="<updated aus der Antwort>"}. Keine selbst gehosteten HTML-Dateien.`,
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
