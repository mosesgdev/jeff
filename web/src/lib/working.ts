// What Jeff (or T3) is doing right now, as one short German line for the status pill above the composer:
// "Lese Mails", "Suche im Code", "Fasse zusammen". `status` is Hermes' live status (a tool name, "denkt nach",
// "schreibt") or a T3 tool name. The iPhone keeps the same table (ios/Jeff/Design/Working.swift).
const WORDS: [RegExp, string][] = [
  [/^(schreibt)$/i, "Fasse zusammen"],
  [/^(denkt nach)?$/i, "Denkt nach"],
  [/gmail|mail/i, "Lese Mails"],
  [/buzz/i, "Lese Buzz"],
  [/whatsapp|^wa_/i, "Lese WhatsApp"],
  [/calendar|gcal|kalender/i, "Schaue in den Kalender"],
  [/multica|ticket|issue/i, "Lese Tickets"],
  [/^(search_files|grep|glob|rg|suche)$/i, "Suche im Code"],
  [/^(read_file|read|notebookread)$/i, "Lese Dateien"],
  [/^(write_file|write|patch|edit|multiedit|notebookedit|apply_patch|datei)$/i, "Schreibe Code"],
  [/^(terminal|bash|shell|process_manage|execute_code|exec_command|befehl)$/i, "Arbeite im Terminal"],
  [/^(web_search|websearch|websuche)$/i, "Suche im Web"],
  [/^(web_extract|webfetch)$|^browser/i, "Lese eine Webseite"],
  [/^vision/i, "Sehe mir ein Bild an"],
  [/^skill/i, "Lese Skills"],
  [/^(delegate_task|task|agent|subagent)$/i, "Gebe an einen Subagent"],
  [/^session_search$/i, "Suche in Sessions"],
  [/^memory$/i, "Schaue ins Gedächtnis"],
  [/^(todo|todowrite|plan)$/i, "Plane die Schritte"],
  [/^clarify$/i, "Formuliere eine Frage"],
];

export function activityWord(status: string | null | undefined): string {
  const s = (status ?? "").trim();
  // Hermes' own sentences ("lädt Anhang 1 von 3") stay as they are, first letter up.
  if (/\s/.test(s) && !/^(denkt nach)$/i.test(s)) return s.charAt(0).toUpperCase() + s.slice(1);
  const name = s.startsWith("mcp__") ? (s.split("__").pop() ?? s) : s;
  for (const [re, w] of WORDS) if (re.test(name) || re.test(s)) return w;
  return "Arbeite";
}
