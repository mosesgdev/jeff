// Profile pictures of chats and contacts, fetched on demand and cached in avatars/: <jid>.img plus <jid>.json { at, none }.
// WhatsApp Web loads them the same way, so lookups run one at a time with a short gap, and "no picture / hidden by
// privacy" is remembered too, so it is not asked again soon. A stale entry is served while WhatsApp is asked again.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const AVATAR_TTL_MS = 3 * 86_400_000;
export const NONE_TTL_MS = 86_400_000;
const MAX_BYTES = 512 * 1024;
export const AVATAR_JID = /^[0-9A-Za-z.:_-]{3,80}@(s\.whatsapp\.net|g\.us|lid)$/;

export interface AvatarDeps {
  dir: string;
  /** The picture's URL from WhatsApp (preview size); undefined when there is none. */
  lookup: (jid: string) => Promise<string | undefined>;
  gapMs?: number;
}

/** image/* by magic number: WhatsApp serves JPEG, a test may serve PNG. */
export function sniffImage(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "image/webp";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  return "image/jpeg";
}

export class AvatarStore {
  dir: string;
  lookup: AvatarDeps["lookup"];
  gap: number;
  inflight: Map<string, Promise<Uint8Array | null>> = new Map();
  queue: Promise<unknown> = Promise.resolve();

  constructor(deps: AvatarDeps) {
    this.dir = deps.dir;
    this.lookup = deps.lookup;
    this.gap = deps.gapMs ?? 400;
  }

  private file(jid: string, ext: string): string {
    return join(this.dir, `${jid.replace(/[^0-9A-Za-z.@_-]/g, "_")}.${ext}`);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    const wait = () => new Promise((r) => setTimeout(r, this.gap));
    this.queue = run.then(wait, wait);
    return run;
  }

  private async cached(jid: string): Promise<{ fresh: boolean; bytes: Uint8Array | null } | undefined> {
    const meta = (await readFile(this.file(jid, "json"), "utf8").then(JSON.parse).catch(() => undefined)) as { at: number; none?: boolean } | undefined;
    if (!meta) return undefined;
    const fresh = Date.now() - meta.at < (meta.none ? NONE_TTL_MS : AVATAR_TTL_MS);
    if (meta.none) return { fresh, bytes: null };
    const bytes = await readFile(this.file(jid, "img")).catch(() => null);
    return bytes ? { fresh, bytes } : undefined;
  }

  private async refresh(jid: string, old: Uint8Array | null): Promise<Uint8Array | null> {
    let bytes: Uint8Array | null = null;
    try {
      const url = await this.lookup(jid);
      if (url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`picture download ${res.status}`);
        const b = new Uint8Array(await res.arrayBuffer());
        if (b.length > MAX_BYTES) throw new Error("picture too large");
        bytes = b;
      }
    } catch (e) {
      // "item-not-found" / "not-authorized": no picture or hidden from us. Anything else (offline): keep what we had.
      if (!/not-found|not-authorized|item-not-found|404|401/i.test(String((e as Error)?.message ?? e))) return old;
    }
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (bytes) await writeFile(this.file(jid, "img"), bytes);
    else await rm(this.file(jid, "img"), { force: true });
    await writeFile(this.file(jid, "json"), JSON.stringify({ at: Date.now(), none: !bytes }));
    return bytes;
  }

  /** The chat's picture bytes or null. */
  async get(jid: string): Promise<Uint8Array | null> {
    if (!AVATAR_JID.test(jid)) return null;
    const c = await this.cached(jid);
    if (c?.fresh) return c.bytes;
    let p = this.inflight.get(jid);
    if (!p) {
      p = this.serial(() => this.refresh(jid, c?.bytes ?? null))
        .catch(() => c?.bytes ?? null)
        .finally(() => this.inflight.delete(jid));
      this.inflight.set(jid, p);
    }
    return c ? c.bytes : await p;
  }
}
