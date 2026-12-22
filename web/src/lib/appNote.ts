// The app's hidden note after a message (server/hermes/note.ts NOTE_MARKER): the display note for Hermes, the
// project's context block (server/projects/page.ts) for Hermes and T3. Alex never sees it: every place that shows
// what was sent (transcripts, titles, previews, quotes, search) cuts it off here.
export const APP_NOTE = "\n\n[Jeff · App]\n";

/** The text without the app's note. Also the form a one-line preview gives it (whitespace folded to spaces). */
export function stripAppNote(text: string): string {
  const i = text.indexOf(APP_NOTE);
  const t = i >= 0 ? text.slice(0, i) : text;
  return t.replace(/\s+\[Jeff · App\](?:\s[\s\S]*)?$/, "");
}

/** The same inside raw JSON (an SSE line of T3's transcript): every string value loses its note. */
export const stripAppNoteJson = (line: string) => (line.includes("[Jeff · App]") ? line.replace(/\\n\\n\[Jeff · App\]\\n(?:[^"\\]|\\.)*/g, "") : line);
