// The app's hidden note after a message (server/hermes/note.ts NOTE_MARKER): the display note for Hermes, the
// project's context block (server/projects/page.ts) for Hermes and T3. Alex never sees it: every place that shows
// what was sent (transcripts, titles, previews, quotes, search) cuts it off here.
export const APP_NOTE = "\n\n[Jeff · App]\n";

/** What a "Jeff fragen" chat (server/hermes/ask.ts) is about, behind Alex's question: for Jeff, never shown. */
export const ASK_NOTE = "\n\n[Jeff · Ding im Eingang]\n";
const question = (t: string) => t.split(ASK_NOTE)[0];

/** Where the app's blocks end, line by line (server/hermes/note.ts, projects/page.ts, projects/coordinatorText.ts). */
const NOTE_END = /^Diese Notiz kommt von der App, nicht von .*$/m;
const BLOCK_START = /^\[(?:Projektkontext|Koordinator)\b/;
const BLOCK_END = /^Dieser Block .*von der Jeff-App.*$/m;
const after = (t: string, end: RegExp) => {
  const m = end.exec(t);
  return m ? t.slice(m.index + m[0].length).trimStart() : "";
};

/** Alex's messages in one stored turn. Hermes joins what he sends while a turn runs into one turn, each message with
 *  the app's note behind it: cutting at the first note lost every message after the first (26 Dec). */
export function sentParts(raw: string): string[] {
  const [first, ...rest] = raw.split(APP_NOTE);
  const out = [question(first)];
  for (const seg of rest) {
    // A message steered into a running turn has a block without the display note before it.
    let t = BLOCK_START.test(seg) ? seg : after(seg, NOTE_END);
    while (BLOCK_START.test(t)) t = after(t, BLOCK_END);
    if (t.trim()) out.push(question(t));
  }
  return out;
}

/** The text without the app's note. Also the form a one-line preview gives it (whitespace folded to spaces). */
export function stripAppNote(text: string): string {
  return question(text.split(APP_NOTE)[0]).replace(/\s+\[Jeff · (?:App|Ding im Eingang)\](?:\s[\s\S]*)?$/, "");
}

/** The same inside raw JSON (an SSE line of T3's transcript): every string value loses its note. */
export const stripAppNoteJson = (line: string) => (line.includes("[Jeff · App]") ? line.replace(/\\n\\n\[Jeff · App\]\\n(?:[^"\\]|\\.)*/g, "") : line);
