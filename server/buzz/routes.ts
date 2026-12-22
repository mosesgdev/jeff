// /api/buzz/*: what the pages read and the few writes they may make (always on Alex's explicit click,
// always signed with Alex's own key; never as Jeff, see BuzzCommunity.asUser). Every list is built from the in-memory store, so reads never wait on the relay.
import { withBuzzDraft } from "../eingang/replies.ts";
import { route, need, HttpError } from "../core/http.ts";
import { config } from "../core/config.ts";
import { preview } from "./preview.ts";
import { allCommunities, buzzStatus, community, UnsupportedMedia, type BuzzFile } from "./index.ts";
import { BUZZ_MAX_BYTES, findTool, isAV, MediaError, prepareFile, type MediaFile } from "./transcode.ts";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** Hard cap for a video Jeff takes in (it gets made smaller before it goes to Buzz). */
const MAX_VIDEO = 4 * 1024 * 1024 * 1024;

/** A request body into `file`, chunk by chunk (never all in memory). 413 once it passes `max`. */
export async function saveBody(body: AsyncIterable<Buffer>, file: string, max: number, tooBig: string): Promise<number> {
  const out = createWriteStream(file);
  let size = 0;
  try {
    for await (const ch of body) {
      size += ch.length;
      if (size > max) throw new HttpError(413, tooBig);
      if (!out.write(ch)) await once(out, "drain");
    }
  } finally {
    out.end();
    await finished(out).catch(() => {});
  }
  return size;
}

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

  // A link's preview card (title, site, picture), read on the server under Buzz's rules (preview.ts).
  route("GET", "/api/buzz/preview", async (req) => ({ preview: await preview(need(req.query.get("u"), "u")) }));
  // What waits for Alex: his DMs and the channel messages that @-mention him (read with his own key).
  // Each entry that needs an answer carries Jeff's reply draft (`draft`, `reply`; server/eingang/replies.ts).
  route("GET", "/api/buzz/inbox", () => allCommunities().flatMap((c) => c.inbox().map(withBuzzDraft)));

  route("GET", "/api/buzz/:community/emoji", (req) => ({ emoji: community(req.params.community).emoji() }));

  // Buzz's Activity (activity.ts): DMs, mentions, followed threads and reactions to Alex's messages, newest first.
  route("GET", "/api/buzz/activity", () => ({ items: allCommunities().flatMap((c) => c.activity()).sort((a, b) => b.at - a.at).slice(0, 300) }));

  route("GET", "/api/buzz/channels", () =>
    allCommunities().map((c) => {
      // Buzz's "needs you" (channels/conversation-rows.ts NEEDS_YOU): unread and a DM, a mention of Alex or a reply
      // in a thread he follows; plain channel backlog is not. Used for "N weitere ungelesen" at a card's edge.
      const waits = new Set<string>();
      if (c.user) {
        const { mentions, threads } = c.store.inboxFor(c.user, Math.floor(Date.now() / 1000) - 14 * 86_400);
        for (const m of [...mentions, ...threads]) waits.add(m.ch);
      }
      return {
      community: c.info.id,
      label: c.info.label,
      channels: [...c.store.channels.values()]
        .filter((ch) => ch.members.includes(c.reader) || !ch.priv)
        .map((ch) => {
          const unread = c.user ? c.store.unreadIn(ch.id, c.user) : 0;
          return { id: ch.id, name: ch.dm ? dmName(c, ch.members) || ch.name : ch.name, dm: ch.dm, picture: ch.dm ? dmPicture(c, ch.members) : undefined, priv: ch.priv, member: ch.members.includes(c.reader), archived: ch.archived || undefined, role: ch.roles?.[c.reader], about: ch.about, members: ch.members, unread, needs: unread > 0 && (ch.dm || waits.has(ch.id)), lastAt: c.store.newestAt(ch.id), area: config().areas.find((a) => a.buzz?.community === c.info.id && a.buzz.channel === ch.id)?.id ?? null };
        })
        .sort((a, b) => b.lastAt - a.lastAt),
      };
    }),
  );

  route("GET", "/api/buzz/:community/channel/:channel", (req) => {
    const c = community(req.params.community);
    const ch = c.store.channels.get(req.params.channel);
    if (!ch) throw new HttpError(404, "unknown channel");
    // Buzz loads history a page at a time as the reader scrolls up (relay/window.ts): the client asks for more.
    const limit = Math.max(1, Math.min(2000, Number(req.query.get("limit") ?? 80)));
    const lines = c.store.replyLines(ch.id, c.user);
    const list = c.store.channelMessages(ch.id, limit);
    // Buzz's "New messages" line (ChannelTimeline newMessageBoundaryId): before the first message someone else
    // wrote that Alex has not read; the client keeps it for the visit, so marking read does not move it.
    const newFrom = c.user ? (list.find((m) => m.pubkey !== c.user && !c.store.isRead(m))?.id ?? null) : null;
    return {
      channel: ch,
      newFrom,
      pins: c.pins ? (c.store.pins.get(ch.id)?.length ?? 0) : null,
      total: c.store.channelMessages(ch.id, Number.MAX_SAFE_INTEGER).length,
      messages: list.map((m) => {
        const l = lines.get(m.id);
        return { ...c.view(m), replies: l?.replies ?? 0, ...(l ? { repliers: l.repliers, replierCount: l.people.size, threadUnread: l.unread || undefined } : {}) };
      }),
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

  const keys = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 64) : undefined);
  route("POST", "/api/buzz/:community/send", async (req) => {
    const b = await req.body();
    const c = community(req.params.community);
    const files = (Array.isArray(b.files) ? b.files : []).filter(
      (f: any): f is BuzzFile => f && MEDIA_URL.test(String(f.url)) && typeof f.type === "string" && Number.isFinite(f.size) && /^[0-9a-f]{64}$/.test(String(f.sha256)) && typeof f.name === "string",
    );
    const text = typeof b.text === "string" ? b.text : "";
    if (!text.trim() && !files.length) throw new HttpError(400, "text missing");
    const m = await c.send(need(b.channel, "channel"), text, typeof b.root === "string" ? b.root : undefined, files.map((f: BuzzFile) => ({ url: f.url, type: f.type, size: f.size, sha256: f.sha256, name: f.name.replace(/[\r\n]+/g, " ").slice(0, 120), dim: /^\d+x\d+$/.test(String(f.dim)) ? f.dim : undefined, blurhash: /^[\w#$%*+,\-.:;=?@[\]^{|}~]{6,100}$/.test(String(f.blurhash)) ? f.blurhash : undefined })), b.broadcast === true, { mentions: keys(b.mentions), quiet: keys(b.quiet), add: keys(b.add) });
    return c.view(m);
  });

  // A file for a message, uploaded to the relay as Alex: raw bytes in, what /send needs back. The body is
  // streamed into a temp file (a video may be gigabytes); a video over Buzz's limit is made smaller first.
  route("POST", "/api/buzz/:community/upload", async (req) => {
    const c = community(req.params.community);
    const name = (req.query.get("name") ?? "datei").replace(/[\r\n]+/g, " ").slice(0, 120) || "datei";
    // The body comes as application/octet-stream (the guard allows raw uploads only so); the real type rides along.
    const q = req.query.get("type") ?? "";
    const ext = name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? "";
    // A browser sometimes sends no type for .opus/.mkv/.caf; known video/audio endings still get checked.
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(q) && q !== "application/octet-stream" ? q : (AV_EXT[ext] ?? "application/octet-stream");
    const video = /^video\//i.test(type);
    const dir = await mkdtemp(join(tmpdir(), "jeff-buzz-upload-"));
    try {
      const src = join(dir, "in");
      const size = await saveBody(req, src, video ? MAX_VIDEO : BUZZ_MAX_BYTES, video ? "Video zu groß (höchstens 4 GB)" : "Datei zu groß (höchstens 100 MB)");
      if (!size) throw new HttpError(400, "leere Datei");
      // Buzz takes H.264 video and AAC audio only, up to 100 MiB: anything else is converted first (transcode.ts).
      const prepare = async (m: MediaFile, remux = false) => {
        try {
          return await prepareFile(m, dir, { remux });
        } catch (e: any) {
          throw e instanceof MediaError ? new HttpError(422, e.message) : e;
        }
      };
      const send = async (m: MediaFile) => c.upload(await readFile(m.path), m.type, m.name);
      const m = await prepare({ path: src, type, name });
      try {
        return await send(m);
      } catch (e) {
        if (!(e instanceof UnsupportedMedia) || !isAV(m.type)) throw e;
        if (!findTool("ffmpeg") || !findTool("ffprobe")) throw new HttpError(415, `${e.message} Jeff konnte sie nicht umwandeln: ffmpeg fehlt auf dem Server.`);
        // Codecs fit but Buzz still says no (e.g. a .mov container): once more, remuxed into .mp4.
        if (/\/mp4$/.test(m.type)) throw e;
        return await send(await prepare(m, true));
      }
    } catch (e: any) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, String(e?.message ?? e));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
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

  // Alex types (Buzz typing indicator, kind 20002): scope only, never text; throttled on the server.
  route("POST", "/api/buzz/:community/typing", async (req) => {
    const b = await req.body();
    await community(req.params.community).typing(need(b.channel, "channel"), typeof b.root === "string" && b.root ? b.root : null);
    return { ok: true };
  });

  // Alex's "Als ungelesen markieren" (Jeff only; Buzz keeps message marks on the device too).
  route("POST", "/api/buzz/:community/unread", async (req) => {
    const b = await req.body();
    community(req.params.community).markUnread(need(b.id, "id"));
    return { ok: true };
  });

  // Search as Buzz (⌘K): its operators, Jeff's messages and the relay's NIP-50 search. A read only.
  route("GET", "/api/buzz/:community/search", async (req) => {
    const c = community(req.params.community);
    const r = await c.search((req.query.get("q") ?? "").slice(0, 500), req.query.get("in") || undefined);
    return {
      ambiguous: r.ambiguous ?? null,
      messages: r.messages.map((m) => {
        const ch = c.store.channels.get(m.ch);
        return { ...c.view(m), chName: ch ? (ch.dm ? dmName(c, ch.members) || ch.name : ch.name) : "", chDm: !!ch?.dm };
      }),
    };
  });

  // Merken (Buzz Saved, kind 30300): Alex's own encrypted item, only on his click.
  route("POST", "/api/buzz/:community/save", async (req) => {
    const b = await req.body();
    const opts = {
      ...(b.notBefore === null ? { notBefore: null } : typeof b.notBefore === "number" && Number.isSafeInteger(b.notBefore) && b.notBefore > 0 ? { notBefore: b.notBefore } : {}),
      ...(typeof b.note === "string" ? { note: b.note.slice(0, 4096) } : {}),
      ...(typeof b.label === "string" ? { label: b.label } : {}),
      ...(b.unread === true ? { unread: true } : {}),
    };
    await community(req.params.community).save(need(b.id, "id"), b.on !== false, opts);
    return { ok: true };
  });

  // Gespeichert (Buzz's Saved page): Alex's items, and changes to one of them, only on his click.
  route("GET", "/api/buzz/saved", () => ({ items: allCommunities().flatMap((c) => c.savedItems().map((x) => ({ ...x, community: c.info.id }))) }));
  route("POST", "/api/buzz/:community/saved/change", async (req) => {
    const b = await req.body();
    const status = b.status === "pending" || b.status === "done" || b.status === "cancelled" ? b.status : undefined;
    const notBefore = b.notBefore === null ? null : typeof b.notBefore === "number" && Number.isSafeInteger(b.notBefore) && b.notBefore > 0 ? b.notBefore : undefined;
    const label = b.label === null ? null : typeof b.label === "string" ? b.label : undefined;
    const note = typeof b.note === "string" ? b.note.slice(0, 4096) : undefined;
    await community(req.params.community).savedChange(need(b.id, "id"), { ...(status ? { status } : {}), ...(notBefore !== undefined ? { notBefore } : {}), ...(label !== undefined ? { label } : {}), ...(note !== undefined ? { note } : {}) });
    return { ok: true };
  });
  route("POST", "/api/buzz/:community/saved/delete", async (req) => {
    const b = await req.body();
    const ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown): x is string => typeof x === "string").slice(0, 500) : [];
    return community(req.params.community).savedDelete(ids);
  });

  // Pins (Buzz NIP-PM): the command as Alex on his click, the list as the relay signed it.
  route("POST", "/api/buzz/:community/pin", async (req) => {
    const b = await req.body();
    await community(req.params.community).pin(need(b.id, "id"), b.on !== false);
    return { ok: true };
  });
  route("GET", "/api/buzz/:community/pins/:channel", async (req) => {
    const c = community(req.params.community);
    return { messages: (await c.pinnedIn(req.params.channel)).map((m) => c.view(m)) };
  });

  // Channels and DMs as Buzz writes them (server/buzz/channels.ts): every command as Alex, on his click only.
  route("POST", "/api/buzz/:community/channels", async (req) => {
    const b = await req.body();
    return { id: await community(req.params.community).createChannel({ name: String(b.name ?? ""), about: typeof b.about === "string" ? b.about : "", priv: b.priv === true }) };
  });
  route("POST", "/api/buzz/:community/channel/:channel/:action", async (req) => {
    const a = req.params.action;
    if (a !== "join" && a !== "leave" && a !== "archive" && a !== "unarchive") throw new HttpError(404, "not found");
    await community(req.params.community).lifecycle(a, req.params.channel);
    return { ok: true };
  });
  route("GET", "/api/buzz/:community/details/:channel", (req) => community(req.params.community).details(req.params.channel));
  route("POST", "/api/buzz/:community/details/:channel", async (req) => {
    const b = await req.body();
    await community(req.params.community).editDetails(req.params.channel, { name: String(b.name ?? ""), about: String(b.about ?? "") });
    return { ok: true };
  });
  route("POST", "/api/buzz/:community/dm", async (req) => {
    const b = await req.body();
    return { id: await community(req.params.community).openDm(Array.isArray(b.people) ? b.people.map(String) : []) };
  });
  route("GET", "/api/buzz/:community/open-channels", (req) => ({ channels: community(req.params.community).openChannels() }));
  route("GET", "/api/buzz/:community/directory", async (req) => ({ people: await community(req.params.community).people(req.query.get("q") ?? "") }));

  // Canvas (Buzz canvas-panel.tsx, CanvasEditor.tsx, CanvasHistory.tsx): read, versions, and saving or restoring
  // as Alex, only on his click.
  route("GET", "/api/buzz/:community/canvas/:channel", async (req) => ({ canvas: await community(req.params.community).canvas(req.params.channel) }));
  route("GET", "/api/buzz/:community/canvas-history/:channel", async (req) => ({ versions: await community(req.params.community).canvasHistory(req.params.channel) }));
  route("POST", "/api/buzz/:community/status", async (req) => {
    const b = await req.body();
    if (typeof b.text !== "string" || typeof b.emoji !== "string") throw new HttpError(400, "text and emoji expected");
    return community(req.params.community).setStatus(b.text, b.emoji, typeof b.expiresAt === "number" ? b.expiresAt : null);
  });
  route("POST", "/api/buzz/:community/canvas/:channel", async (req) => {
    const b = await req.body();
    if (typeof b.content !== "string") throw new HttpError(400, "content missing");
    const expected = typeof b.expected === "string" && /^[0-9a-f]{64}$/.test(b.expected) ? b.expected : null;
    const from = typeof b.restoreFrom === "string" && /^[0-9a-f]{64}$/.test(b.restoreFrom) ? b.restoreFrom : undefined;
    return community(req.params.community).canvasSave(req.params.channel, b.content, expected, from);
  });

  // Forward (Buzz forwarded-message.ts) as Alex, on his click in the forward dialog.
  route("POST", "/api/buzz/:community/forward", async (req) => {
    const b = await req.body();
    const c = community(req.params.community);
    return c.view(await c.forward(need(b.id, "id"), need(b.target, "target"), typeof b.note === "string" ? b.note : ""));
  });

  route("POST", "/api/buzz/:community/follow", async (req) => {
    const b = await req.body();
    return community(req.params.community).follow(need(b.id, "id"), b.on !== false);
  });

  // Alex's sidebar order, shared with Buzz Desktop (sidebar/sync.ts). Read freely; every write is one
  // request from one click of Alex's and goes out under his own key.
  route("GET", "/api/buzz/:community/sidebar", (req) => {
    const c = community(req.params.community);
    if (!c.sidebar) return { prefs: null, error: "Ohne deinen eigenen Buzz-Schlüssel kann Jeff die Ordnung aus Buzz nicht lesen.", writable: false, pending: false, loaded: true, cardOrder: [] };
    return { ...c.sidebar.state, cardOrder: c.sidebar.cardOrder() };
  });
  route("POST", "/api/buzz/:community/sidebar", async (req) => {
    const c = community(req.params.community);
    const s = c.sidebar;
    if (!s) throw new HttpError(409, "Ohne deinen eigenen Buzz-Schlüssel ändert Jeff die Ordnung nicht.");
    const b = await req.body();
    const str = (x: unknown, what: string) => (typeof x === "string" && x.trim() ? x : (() => { throw new HttpError(400, `${what} fehlt`); })());
    try {
      switch (b.op) {
        case "move":
          await s.move(str(b.channelId, "channelId"), { sectionId: typeof b.sectionId === "string" ? b.sectionId : undefined, createSection: b.createSection && typeof b.createSection === "object" ? { id: str(b.createSection.id, "id"), name: str(b.createSection.name, "name"), ...(typeof b.createSection.icon === "string" ? { icon: b.createSection.icon } : {}) } : undefined, starred: typeof b.starred === "boolean" ? b.starred : undefined });
          break;
        case "adoptStars":
          await s.adoptStars((Array.isArray(b.channelIds) ? b.channelIds : []).filter((x: unknown): x is string => typeof x === "string").slice(0, 200));
          break;
        case "create":
          await s.createSection({ id: str(b.id, "id"), name: str(b.name, "name"), ...(typeof b.icon === "string" && b.icon ? { icon: b.icon } : {}), ...(b.position === "first" ? { position: "first" as const } : {}) });
          break;
        case "remove":
          await s.removeSection(str(b.sectionId, "sectionId"));
          break;
        case "rename":
          await s.renameSection({ sectionId: str(b.sectionId, "sectionId"), ...(typeof b.name === "string" ? { name: b.name } : {}), ...(b.icon === null || typeof b.icon === "string" ? { icon: b.icon || null } : {}), ...(typeof b.expectedName === "string" ? { expectedName: b.expectedName } : {}) });
          break;
        case "order":
          await s.order((Array.isArray(b.keys) ? b.keys : []).filter((x: unknown): x is string => typeof x === "string"));
          break;
        case "mute":
          await s.mute(str(b.channelId, "channelId"), b.muted === true);
          break;
        case "sort":
          await s.sort(str(b.group, "group"), b.mode === "recent" ? "recent" : "alpha");
          break;
        case "filter":
          await s.filter(str(b.group, "group"), b.mode === "unreads" || b.mode === "active" ? b.mode : "all", typeof b.activeWindowSeconds === "number" ? b.activeWindowSeconds : b.activeWindowSeconds === null ? null : undefined);
          break;
        default:
          throw new HttpError(400, "unknown op");
      }
    } catch (e: any) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(409, String(e?.message ?? e));
    }
    return { ...s.state, cardOrder: s.cardOrder() };
  });

  route("GET", "/api/buzz/:community/link/:id", (req) => ({ link: community(req.params.community).link(req.params.id) }));

  route("GET", "/api/buzz/:community/people", (req) => {
    const c = community(req.params.community);
    return Object.fromEntries([...c.store.people.keys()].map((pk) => [pk, c.store.personView(pk)]));
  });
}
