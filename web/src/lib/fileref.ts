// The line that tells Jeff where an uploaded file sits on mini1 (audio: that it should be transcribed).
// Shared by the page (web/src/lib/attach.ts) and the server (phone uploads, server/sessions/hermes.ts).

const AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|flac|caf|aiff?|webm)$/i;

export function fileRef(a: { name: string; path?: string; size?: number }) {
  const mb = a.size ? ` · ${(a.size / 1048576).toFixed(a.size > 10485760 ? 0 : 1)} MB` : "";
  return AUDIO.test(a.name)
    ? `[Angehängte Audiodatei: ${a.name}${mb} → ${a.path} · bitte transkribieren und dann damit arbeiten]`
    : `[Angehängte Datei: ${a.name}${mb} → ${a.path}]`;
}
