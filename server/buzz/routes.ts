// /api/buzz/*: what the pages read and the few writes they may make (always on Alex's explicit click,
// always signed with Alex's own key; never as Jeff, see BuzzCommunity.asUser). Every list is built from the in-memory store, so reads never wait on the relay.
import { route, need, HttpError } from "../core/http.ts";
import { config } from "../core/config.ts";
import { allCommunities, buzzStatus, community, UnsupportedMedia, type BuzzFile } from "./index.ts";
import { findTool, forBuzz, isAV, MediaError, type Media } from "./transcode.ts";
import * as nip19 from "nostr-tools/nip19";
import { MEDIA_URL, buzzMediaRoutes } from "./media.ts";

/** A DM is named after the other people in it. */
const dmName = (c: ReturnType<typeof allCommunities>[number], members: string[]) =>
  members.filter((p) => p !== c.reader).map((p) => c.store.people.get(p)?.name ?? p.slice(0, 8)).join(", ");

/** A DM's face: the first other person in it who has a profile picture. */
const dmPicture = (c: ReturnType<typeof allCommunities>[number], members: string[]) =>
  members.filter((p) => p !== c.reader).map((p) => c.store.people.get(p)?.picture).find(Boolean);

const AV_EXT: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo",
  m4a: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg", oga: "audio/ogg", wav: "audio/wav", flac: "audio/flac", caf: "audio/x-caf",
};

export function buzzRoutes() {
  buzzMediaRoutes();

  // The user's face everywhere in Jeff: the profile picture of their own Buzz account (config user.buzz).
  // Right after a restart (every deploy) the pages reload before Buzz has loaded its profiles: the
  // answer waits for that (up to 20 s) instead of saying "none", which left the initial standing.
  // 404 only when there really is no picture; the pages then show the initial and try again later.
  route("GET", "/api/user/avatar", async (_req, res) => {
    let pk = config().user.buzz ?? "";
    if (pk.startsWith("npub1")) pk = nip19.decode(pk).data as string;
    const find = () => (pk ? allCommunities().map((c) => c.store.people.get(pk)?.picture).find(Boolean) : undefined);
    for (let t = 0; pk && !find() && allCommunities().some((c) => !c.loaded) && t < 40; t++) await new Promise((r) => setTimeout(r, 500));
    const pic = find();
    if (!pic) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return void res.end();
    }
    const to = MEDIA_URL.test(pic) ? `/api/buzz/media?${new URLSearchParams({ u: pic })}` : pic;
    if (!/^(\/api\/|https:\/\/|data:image\/)/.test(to)) throw new HttpError(404, "no picture");
    res.writeHead(302, { Location: to, "Cache-Control": "no-store" });
    res.end();
  });
  route("GET", "/api/buzz/status", () => buzzStatus());
  // What waits for Alex: his DMs and the channel messages that @-mention him (read with his own key).
  route("GET", "/api/buzz/inbox", () => allCommunities().flatMap((c) => c.inbox()));

  route("GET", "/api/buzz/channels", () =>
    allCommunities().map((c) => ({
      community: c.info.id,
      label: c.info.label,
      channels: [...c.store.channels.values()]
        .filter((ch) => ch.members.includes(c.reader) || !ch.priv)
        .map((ch) => ({ id: ch.id, name: ch.dm ? dmName(c, ch.members) || ch.name : ch.name, dm: ch.dm, picture: ch.dm ? dmPicture(c, ch.members) : undefined, priv: ch.priv, member: ch.members.includes(c.reader), unread: c.user ? c.store.unreadIn(ch.id, c.user) : 0, lastAt: c.store.newestAt(ch.id), area: config().areas.find((a) => a.buzz?.community === c.info.id && a.buzz.channel === ch.id)?.id ?? null }))
        .sort((a, b) => b.lastAt - a.lastAt),
    })),
  );

  route("GET", "/api/buzz/:community/channel/:channel", (req) => {
    const c = community(req.params.community);
    const ch = c.store.channels.get(req.params.channel);
    if (!ch) throw new HttpError(404, "unknown channel");
    const limit = Math.min(300, Number(req.query.get("limit") ?? 80));
    return {
      channel: ch,
      messages: c.store.channelMessages(ch.id, limit).map((m) => ({ ...c.view(m), replies: c.store.thread(m.id).length - 1 })),
      threads: c.store.threads(ch.id).slice(0, 50).map((t) => ({ ...t, root: c.view(t.root) })),
    };
  });

  route("GET", "/api/buzz/:community/thread/:root", (req) => {
    const c = community(req.params.community);
    const msgs = c.store.thread(req.params.root);
    if (!msgs.length) throw new HttpError(404, "unknown thread");
    return { channel: c.store.channels.get(msgs[0].ch), messages: msgs.map((m) => c.view(m)) };
  });

  route("POST", "/api/buzz/:community/more", async (req) => {
    const b = await req.body();
    return { added: await community(req.params.community).more(need(b.channel, "channel"), Number(b.before)) };
  });

  route("POST", "/api/buzz/:community/send", async (req) => {
    const b = await req.body();
    const c = community(req.params.community);
    const files = (Array.isArray(b.files) ? b.files : []).filter(
      (f: any): f is BuzzFile => f && MEDIA_URL.test(String(f.url)) && typeof f.type === "string" && Number.isFinite(f.size) && /^[0-9a-f]{64}$/.test(String(f.sha256)) && typeof f.name === "string",
    );
    const text = typeof b.text === "string" ? b.text : "";
    if (!text.trim() && !files.length) throw new HttpError(400, "text missing");
    const m = await c.send(need(b.channel, "channel"), text, typeof b.root === "string" ? b.root : undefined, files.map((f: BuzzFile) => ({ url: f.url, type: f.type, size: f.size, sha256: f.sha256, name: f.name.replace(/[\r\n]+/g, " ").slice(0, 120), dim: /^\d+x\d+$/.test(String(f.dim)) ? f.dim : undefined, blurhash: /^[\w#$%*+,\-.:;=?@[\]^{|}~]{6,100}$/.test(String(f.blurhash)) ? f.blurhash : undefined })));
    return c.view(m);
  });

  // A file for a message, uploaded to the relay as Alex: raw bytes in, what /send needs back.
  route("POST", "/api/buzz/:community/upload", async (req) => {
    const c = community(req.params.community);
    const max = 100 * 1024 * 1024;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const ch of req) {
      size += (ch as Buffer).length;
      if (size > max) throw new HttpError(413, "Datei zu groß (höchstens 100 MB)");
      chunks.push(ch as Buffer);
    }
    if (!size) throw new HttpError(400, "leere Datei");
    const name = (req.query.get("name") ?? "datei").replace(/[\r\n]+/g, " ").slice(0, 120) || "datei";
    // The body comes as application/octet-stream (the guard allows raw uploads only so); the real type rides along.
    const q = req.query.get("type") ?? "";
    const ext = name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? "";
    // A browser sometimes sends no type for .opus/.mkv/.caf; known video/audio endings still get checked.
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(q) && q !== "application/octet-stream" ? q : (AV_EXT[ext] ?? "application/octet-stream");
    // Buzz takes H.264 video and AAC audio only: anything else is converted first (transcode.ts).
    const prepare = async (m: Media, remux = false) => {
      try {
        return await forBuzz(m, { remux });
      } catch (e: any) {
        throw e instanceof MediaError ? new HttpError(422, e.message) : e;
      }
    };
    try {
      const m = await prepare({ data: Buffer.concat(chunks), type, name });
      try {
        return await c.upload(m.data, m.type, m.name);
      } catch (e) {
        if (!(e instanceof UnsupportedMedia) || !isAV(m.type)) throw e;
        if (!findTool("ffmpeg") || !findTool("ffprobe")) throw new HttpError(415, `${e.message} Jeff konnte sie nicht umwandeln: ffmpeg fehlt auf dem Server.`);
        // Codecs fit but Buzz still says no (e.g. a .mov container): once more, remuxed into .mp4.
        if (/\/mp4$/.test(m.type)) throw e;
        const r = await prepare(m, true);
        return await c.upload(r.data, r.type, r.name);
      }
    } catch (e: any) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, String(e?.message ?? e));
    }
  });

  // Read in Jeff = read in Buzz: a channel, a thread or one message, marked in Alex's read state.
  route("POST", "/api/buzz/:community/read", async (req) => {
    const b = await req.body();
    const str = (x: unknown) => (typeof x === "string" && x ? x : undefined);
    community(req.params.community).readPlace({ channel: str(b.channel), root: str(b.root), msg: str(b.msg) });
    return { ok: true };
  });

  route("POST", "/api/buzz/:community/edit", async (req) => {
    const b = await req.body();
    await community(req.params.community).edit(need(b.id, "id"), need(b.text, "text"));
    return { ok: true };
  });

  route("POST", "/api/buzz/:community/delete", async (req) => {
    const b = await req.body();
    await community(req.params.community).remove(need(b.id, "id"));
    return { ok: true };
  });

  route("POST", "/api/buzz/:community/react", async (req) => {
    const b = await req.body();
    await community(req.params.community).react(need(b.target, "target"), need(b.emoji, "emoji"));
    return { ok: true };
  });

  route("POST", "/api/buzz/:community/follow", async (req) => {
    const b = await req.body();
    return community(req.params.community).follow(need(b.id, "id"), b.on !== false);
  });

  route("GET", "/api/buzz/:community/link/:id", (req) => ({ link: community(req.params.community).link(req.params.id) }));

  route("GET", "/api/buzz/:community/people", (req) => {
    const c = community(req.params.community);
    return Object.fromEntries([...c.store.people].map(([pk, p]) => [pk, p]));
  });
}
