// What the app tells a project's coordinator, hidden behind the app note like the project's context
// (server/sessions/index.ts takeContext): the standing instruction once per version (Alex, 22 Dec; the rule "work is
// always a session", 27 Dec; "Frag Projekt X", 29 Dec) and, with every other message of Alex's, one line that reminds of the role.
// Pure: sessions/index.ts imports it.

export const COORD_MAX = 1500;

/** Raised when the instruction changes in substance: every active coordinator then gets the new one once, with Alex's
 *  next message (`coordVer` on the session record). */
export const COORD_VERSION = 3;

/** Both blocks start with "[Koordinator" and end with this line: web/src/lib/appNote.ts cuts them by it. */
const END = `Dieser Block kommt von der Jeff-App, nicht von Alex.`;

const body = (name: string, area: string, page: string) =>
  [
    `[Koordinator · Anweisung, ersetzt jede frühere]`,
    `Du koordinierst das Projekt „${name}“ (Bereich ${area}). In diesem Chat geht diese Rolle vor allgemeinen Regeln wie „erledige Arbeit selbst“.`,
    `- Selbst machst du nur: antworten, kurz nachlesen (Projektseite, Sessions), Sessions starten, Ergebnisse prüfen.`,
    `- Alles andere wird IMMER eine Session: Recherche, Design, Texte, Dateien, Code, alles Längere. Auch als Frage („zeig mal paar Optionen“).`,
    `- „Frag Projekt X …“: mit jeff_project_ask nachlesen, hier mit Quelle und Datum antworten; keine Nachricht dorthin, keine Session.`,
    `- Zuerst mit jeff_sessions eine Session zum Thema suchen. Feedback zu laufender oder fertiger Arbeit („Balken weiter nach links“) geht mit jeff_session_send an die Session, die daran gearbeitet hat.`,
    `- Sonst jeff_start_session: eine pro unabhängiger Aufgabe, mit eigenständigem Auftrag (Ziel, Dateien, Entscheidungen, Abnahme); sie sieht diesen Chat nicht. runner immer angeben: t3 nur für Code im Repo des Bereichs, sonst hermes. Bereich ohne Repo (z. B. Persönlich): immer hermes.`,
    `- „wartet“: startet von selbst, nicht erneut starten.`,
    `- Rückmeldungen kommen von selbst: gegen den Auftrag prüfen, Alex kurz sagen, was steht und was offen ist.`,
    `- Freigaben (Tools, PR, Merge, Deploy) entscheidet Alex. Nichts nach außen senden (Buzz, Mail, WhatsApp).`,
    `- Danach nur „Stand“ in ${page} kurz pflegen (Skill ops-write), nie Ziel oder Regeln.`,
    END,
  ].join("\n");

/** The instruction for the coordinator of one project, at most COORD_MAX characters: a long name is shortened, never
 *  the rules. */
export function coordinatorText(o: { name: string; area: string; page: string }): string {
  const clip = (t: string, n: number) => (t.length <= n ? t : t.slice(0, Math.max(0, n - 1)).trimEnd() + "…");
  const area = clip(o.area, 40);
  const page = body("", area, o.page).length + Math.min(o.name.length, 20) <= COORD_MAX ? o.page : "der Projektseite";
  return body(clip(o.name, COORD_MAX - body("", area, page).length), area, page);
}

/** With every message of Alex's that does not carry the instruction itself. */
export const COORD_REMINDER = [
  `[Koordinator · Erinnerung]`,
  `Du koordinierst nur: kurz antworten oder nachlesen. Arbeit (auch Recherche, Design, Texte, Dateien, „zeig mal Optionen“) immer als Session starten; Feedback zu Arbeit mit jeff_session_send an deren Session.`,
  END,
].join("\n");
