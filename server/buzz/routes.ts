// /api/buzz/*: what the pages read and the few writes they may make (always as Jeff, always on an
// explicit click). Every list is built from the in-memory store, so reads never wait on the relay.
import { route, need, HttpError } from "../core/http.ts";
import { config } from "../core/config.ts";
import { allCommunities, buzzStatus, community } from "./index.ts";
import { buzzMediaRoutes } from "./media.ts";

/** A DM is named after the other people in it. */
const dmName = (c: ReturnType<typeof allCommunities>[number], members: string[]) =>
  members.filter((p) => p !== c.me).map((p) => c.store.people.get(p)?.name ?? p.slice(0, 8)).join(", ");

/** A DM's face: the first other person in it who has a profile picture. */
const dmPicture = (c: ReturnType<typeof allCommunities>[number], members: string[]) =>
  members.filter((p) => p !== c.me).map((p) => c.store.people.get(p)?.picture).find(Boolean);

export function buzzRoutes() {
  buzzMediaRoutes();
  route("GET", "/api/buzz/status", () => buzzStatus());

  route("GET", "/api/buzz/channels", () =>
    allCommunities().map((c) => ({
      community: c.info.id,
      label: c.info.label,
      channels: [...c.store.channels.values()]
        .filter((ch) => ch.members.includes(c.me) || !ch.priv)
        .map((ch) => ({ id: ch.id, name: ch.dm ? dmName(c, ch.members) || ch.name : ch.name, dm: ch.dm, picture: ch.dm ? dmPicture(c, ch.members) : undefined, priv: ch.priv, member: ch.members.includes(c.me), lastAt: c.store.newestAt(ch.id), area: config().areas.find((a) => a.buzz?.community === c.info.id && a.buzz.channel === ch.id)?.id ?? null }))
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
    const m = await c.send(need(b.channel, "channel"), need(b.text, "text"), typeof b.root === "string" ? b.root : undefined);
    return c.view(m);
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

  route("GET", "/api/buzz/:community/people", (req) => {
    const c = community(req.params.community);
    return Object.fromEntries([...c.store.people].map(([pk, p]) => [pk, p]));
  });
}
