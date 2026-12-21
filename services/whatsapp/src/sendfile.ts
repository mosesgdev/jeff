// Files sent by path (POST /send with media.path, GET /file-info): only regular files whose real path lies under one
// of the directories in WA_SEND_DIRS (default ~/.hermes/cache, where Jeff's uploads and Hermes' own files live), so a
// caller holding the token still cannot mail out the session keys in WA_DATA or anything else on the disk.
// The type comes from the file name when the caller names none; anything that is not a picture or a video goes as a
// document with its own file name (a .bat arrives as "CannGo-Update.bat", never as a renamed blob).
import { realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname, isAbsolute, sep } from "node:path";
import { HttpError } from "./types.ts";

export const MAX_SEND = 2 * 1024 * 1024 * 1024; // WhatsApp's own limit for documents

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  zip: "application/zip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  gz: "application/gzip",
  tar: "application/x-tar",
  apk: "application/vnd.android.package-archive",
  ics: "text/calendar",
  vcf: "text/vcard",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
};

/** MIME type by file name; unknown endings (.bat, .exe, .ps1 …) are application/octet-stream. */
export const mimeOf = (name: string): string => MIME[extname(name).slice(1).toLowerCase()] ?? "application/octet-stream";

/** What WhatsApp shows: pictures (except GIF/HEIC, which WhatsApp does not show inline) and MP4/QuickTime videos
 *  inline, everything else as a document. */
export const kindOf = (mimetype: string): "image" | "video" | "document" =>
  /^image\/(jpeg|png|webp)$/.test(mimetype) ? "image" : /^video\/(mp4|quicktime|3gpp)$/.test(mimetype) ? "video" : "document";

export interface LocalFile {
  /** The real path (symlinks resolved). */
  path: string;
  name: string;
  size: number;
  mimetype: string;
  kind: "image" | "video" | "document";
}

const real = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/** A file under one of `dirs`, checked on its real path. 400 for a bad path, 403 outside the dirs, 404 missing. */
export async function localFile(path: string, dirs: string[]): Promise<LocalFile> {
  if (!path || !isAbsolute(path) || path.includes("\0")) throw new HttpError(400, "path: an absolute file path");
  const p = real(path);
  if (!p) throw new HttpError(404, `file not found: ${path}`);
  const roots = dirs.map(real).filter((d): d is string => !!d);
  if (!roots.some((d) => p.startsWith(d.endsWith(sep) ? d : d + sep))) throw new HttpError(403, `path is outside the allowed directories (${dirs.join(", ") || "none"})`);
  const st = await stat(p);
  if (!st.isFile()) throw new HttpError(400, "path is not a regular file");
  if (!st.size) throw new HttpError(400, "file is empty");
  if (st.size > MAX_SEND) throw new HttpError(413, "file is over 2 GB");
  const name = basename(p);
  const mimetype = mimeOf(name);
  return { path: p, name, size: st.size, mimetype, kind: kindOf(mimetype) };
}
