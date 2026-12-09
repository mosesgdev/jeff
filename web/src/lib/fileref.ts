// The line that tells Jeff where an uploaded file sits on mini1 (audio: that it should be transcribed).
// Shared by the page (web/src/lib/attach.ts) and the server (phone uploads, server/sessions/hermes.ts).
// The line is for the model only: splitFileRefs takes it back out of a message for the chat, so a bubble
// shows the file as a picture or a chip, never the path.

const AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|flac|caf|aiff?|webm)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

export function fileRef(a: { name: string; path?: string; size?: number }) {
  const mb = a.size ? ` · ${(a.size / 1048576).toFixed(a.size > 10485760 ? 0 : 1)} MB` : "";
  return AUDIO.test(a.name)
    ? `[Angehängte Audiodatei: ${a.name}${mb} → ${a.path} · bitte transkribieren und dann damit arbeiten]`
    : `[Angehängte Datei: ${a.name}${mb} → ${a.path}]`;
}

/** A file named by a fileRef line. `url` only for a file in Jeff's upload folder (served by /api/media). */
export type FileAtt = { name: string; path: string; size?: number; image: boolean; url?: string };

const REF = /^\s*\[Angehängte (?:Audio)?[Dd]atei: (.+?)(?: · (\d+(?:\.\d+)?) MB)? → (\/.+?)(?: · bitte transkribieren[^\]]*)?\]\s*$/;
/** Where /api/uploads puts files (server/hermes/media.ts UPLOADS), as it shows in a path. */
const UPLOADED = /\/\.hermes\/cache\/jeff-uploads\/[^/]+$/;
/** What the page or the server puts in when Alex sent files without words. */
const FILLERS = new Set(["(siehe Anhang)", "Schau dir die angehängten Dateien an."]);

export const uploadUrl = (path: string) => (UPLOADED.test(path) && !path.includes("/../") ? `/api/media?path=${encodeURIComponent(path)}` : undefined);
export const isImageName = (name: string) => IMAGE.test(name);

/** A message without its fileRef lines (wherever they stand), and the files they named. */
export function splitFileRefs(text: string): { text: string; files: FileAtt[] } {
  if (!text.includes("[Angehängte ")) return { text, files: [] };
  const files: FileAtt[] = [];
  const kept = text.split("\n").filter((line) => {
    const m = line.match(REF);
    if (!m) return true;
    const [, name, mb, path] = m;
    files.push({ name, path, ...(mb ? { size: Math.round(Number(mb) * 1048576) } : {}), image: IMAGE.test(name) || IMAGE.test(path), url: uploadUrl(path) });
    return false;
  });
  const rest = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: files.length && FILLERS.has(rest) ? "" : files.length ? rest : text, files };
}

/** A file size for a chip: "84 KB", "1,2 MB". */
export function sizeLabel(n?: number) {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1048576).toFixed(n >= 10 * 1048576 ? 0 : 1).replace(".", ",")} MB`;
}
