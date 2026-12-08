// The hidden note Jeff adds to every turn the app submits. It tells the agent what this window can
// render and in which Bereich the session sits. The page strips it from shown messages (same marker).
import { homedir } from "node:os";
import { join } from "node:path";
import { config } from "../core/config.ts";
import { ARTIFACTS } from "./media.ts";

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
    `Dateien, die du für ${user} erzeugst (Dokument, Präsentation, Tabelle, Webseite, Bild, PDF), legst du in ${area ? join(ARTIFACTS, area.replace(/[^\w-]+/g, "_")) : join(homedir(), ".hermes/cache/artifacts")}/ ab und hängst je eine Zeile an: ::artifact{path="/absoluter/pfad" kind="document|presentation|spreadsheet|site|image|pdf|email" title="<Titel>" version="<v2, optional>"}; eine neue Fassung bekommt einen neuen Dateinamen und die nächste Version.`,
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
