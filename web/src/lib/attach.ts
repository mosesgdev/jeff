// Files Alex attaches, pastes or drops. Small pictures go inline (data URL, straight to Hermes); everything
// else, any size, streams to mini1 first (/api/uploads) and Jeff gets its path there.
import { mediaUrl, type Attachment } from "./hermes.ts";
import { STILL_NAME } from "./liveShare.ts";

/** At most so many in one message. */
export const MAX_FILES = 20;
/** Attached and not sent yet, by session: they stay while Alex looks at another view (until the window reloads). */
export const keptFiles = new Map<string, Attachment[]>();

export const INLINE_BYTES = 15 * 1024 * 1024;

export const readFile = (f: File) =>
  new Promise<Attachment>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok({ name: f.name || "datei", url: String(r.result), image: /^image\//.test(f.type), size: f.size });
    r.onerror = () => bad(r.error);
    r.readAsDataURL(f);
  });

export async function upload(f: Blob, name: string): Promise<Attachment> {
  const r = await fetch(`/api/uploads?name=${encodeURIComponent(name || "datei")}`, { method: "POST", body: f, headers: { "Content-Type": "application/octet-stream" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.path) throw new Error(d.error ?? `Upload von ${name} ging nicht (HTTP ${r.status})`);
  return { name: name || "datei", url: mediaUrl(d.path), image: false, path: d.path, size: d.size };
}

/** Inline for a small picture, uploaded otherwise. */
export const attach = (f: File, inlineImages = true) => (inlineImages && /^image\//.test(f.type) && f.size <= INLINE_BYTES ? readFile(f) : upload(f, f.name));

/** GPT Live's still of the shared screen as an attachment: inline (Jeff sees it at once) or uploaded (a session's first
 *  message). Null when it does not work: the question goes out without it. */
export async function stillAttachment(still: Blob | null, how: "inline" | "upload"): Promise<Attachment | null> {
  if (!still) return null;
  const a = how === "inline" ? readFile(new File([still], STILL_NAME, { type: still.type })) : upload(still, STILL_NAME);
  return a.then((x) => ({ ...x, optional: true })).catch(() => null);
}

export { fileRef } from "./fileref.ts";

/** Drops files already in the list (same name and size) and repeats within the batch. */
export function fresh(files: File[], have: { name: string; size?: number }[]) {
  const seen = new Set<string>();
  return files.filter((f) => {
    const k = `${f.name}:${f.size}`;
    if (seen.has(k) || have.some((a) => a.name === f.name && (a.size == null || a.size === f.size))) return false;
    seen.add(k);
    return true;
  });
}
