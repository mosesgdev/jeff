// Fake backend (`node index.ts --fake`): no WhatsApp connection at all. Seeds a few sample chats and messages, and
// echoes sends, reactions, edits, deletes, seen and unread into the store and the SSE stream, so the predecessor's WhatsApp
// pane (and the automated tests) can be exercised end to end. Two fake-only routes drive it from outside:
//   POST /__fake/incoming { chat, text, fromMe?, author?, type?, id? }   a message arrives
//   POST /__fake/state    { state }                                      the connection state changes
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import type { MsgRow, Store } from "./db.ts";
import type { Hub } from "./events.ts";
import type { NameBook } from "./names.ts";
import { isGroup } from "./names.ts";
import { HttpError } from "./types.ts";
import type { Backend, Member, MsgRef, SendReq, WaState } from "./types.ts";

export const FAKE_ME = { id: "4369912345678@s.whatsapp.net", name: "Fake Me" };
export const FAKE = {
  anna: "4915112345678@s.whatsapp.net",
  ben: "4915198765432@s.whatsapp.net",
  chris: "4915100000003@s.whatsapp.net",
  clara: "4915111111111@s.whatsapp.net",
  group: "120363000000000001@g.us",
};

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(24)]);

const kindOf = (mimetype: string, asDocument?: boolean): string => {
  if (asDocument) return "document";
  if (mimetype.startsWith("image/")) return mimetype === "image/webp" ? "sticker" : "image";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype.startsWith("audio/")) return /ogg|opus/.test(mimetype) ? "ptt" : "audio";
  return "document";
};

export class FakeBackend implements Backend {
  readonly mode = "fake" as const;
  store: Store;
  names: NameBook;
  hub: Hub;
  current: WaState = "ready";
  timers: Set<ReturnType<typeof setTimeout>> = new Set();

  constructor(store: Store, names: NameBook, hub: Hub) {
    this.store = store;
    this.names = names;
    this.hub = hub;
  }

  state(): WaState {
    return this.current;
  }

  me(): { id: string; name: string } | null {
    return this.current === "needs_link" ? null : FAKE_ME;
  }

  async start(): Promise<void> {
    this.seed();
  }

  async stop(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private row(chat: string, id: string, at: number, o: Partial<MsgRow> & { from?: string | null }): MsgRow {
    const fromMe = !!o.from_me;
    return {
      chat,
      id,
      at,
      from_me: fromMe ? 1 : 0,
      sender: fromMe ? FAKE_ME.id : (o.from ?? chat),
      sender_raw: isGroup(chat) && !fromMe ? (o.from ?? null) : null,
      type: o.type ?? "chat",
      body: o.body ?? "",
      has_media: o.has_media ?? 0,
      mimetype: o.mimetype ?? null,
      filename: o.filename ?? null,
      size: o.size ?? null,
      quoted_id: o.quoted_id ?? null,
      quoted_body: o.quoted_body ?? null,
      quoted_sender: o.quoted_sender ?? null,
      ack: fromMe ? (o.ack ?? 3) : null,
      edited: 0,
    };
  }

  private put(m: MsgRow): void {
    this.store.touchChat(m.chat, isGroup(m.chat), m.at);
    this.store.insertMessage(m);
  }

  private seed(): void {
    const { store, names } = this;
    names.setSaved(FAKE.anna, "Anna Beispiel");
    names.setSaved(FAKE.ben, "Ben Test");
    names.setPush(FAKE.chris, "Chris");
    names.setSaved(FAKE.clara, "Clara Kontakt");
    names.setSubject(FAKE.group, "Projekt Jeff");
    names.pair("98765432101234@lid", FAKE.ben);
    if (store.chat(FAKE.anna)) return; // seeded before (same fixed ids anyway)
    const now = Date.now();
    const min = 60_000;

    store.tx(() => {
      // Anna: pinned, two unread
      this.put(this.row(FAKE.anna, "FAKEA1", now - 120 * min, { body: "Hallo! Hast du kurz Zeit?" }));
      this.put(this.row(FAKE.anna, "FAKEA2", now - 110 * min, { from_me: 1, body: "Klar, was gibt's?", ack: 3 }));
      this.put(this.row(FAKE.anna, "FAKEA3", now - 5 * min, { body: "Das *Angebot* ist fertig" }));
      this.put(this.row(FAKE.anna, "FAKEA4", now - 3 * min, { body: "Kannst du bis morgen antworten?", quoted_id: "FAKEA2", quoted_body: "Klar, was gibt's?", quoted_sender: "me" }));
      store.setChat(FAKE.anna, { unread: 2, pinned: true });

      // Ben: a photo, a voice note and a document, all read
      this.put(this.row(FAKE.ben, "FAKEB1", now - 300 * min, { type: "image", body: "Foto von der Baustelle", has_media: 1, mimetype: "image/png", size: PNG.length }));
      this.put(this.row(FAKE.ben, "FAKEB2", now - 299 * min, { type: "ptt", has_media: 1, mimetype: "audio/ogg; codecs=opus", size: OGG.length }));
      this.put(this.row(FAKE.ben, "FAKEB3", now - 298 * min, { type: "document", body: "Hier der Plan", has_media: 1, mimetype: "application/pdf", filename: "plan.pdf", size: PDF.length }));
      this.put(this.row(FAKE.ben, "FAKEB4", now - 290 * min, { from_me: 1, body: "Danke!", ack: 2 }));

      // Group: a thread with a reaction, marked unread
      this.put(this.row(FAKE.group, "FAKEG1", now - 60 * min, { from: FAKE.anna, body: "Meeting um 10?" }));
      this.put(this.row(FAKE.group, "FAKEG2", now - 58 * min, { from: FAKE.chris, body: "passt" }));
      this.put(this.row(FAKE.group, "FAKEG3", now - 57 * min, { from_me: 1, body: "Bin dabei", ack: 3 }));
      store.setReaction(FAKE.group, "FAKEG2", FAKE.ben, "👍", now - 56 * min);
      store.setReaction(FAKE.group, "FAKEG2", "me", "👍", now - 55 * min);
      store.setChat(FAKE.group, { marked_unread: true });
    });
  }

  async send(req: SendReq): Promise<{ id: string; at: number }> {
    const at = Date.now();
    const id = "FAKE" + randomBytes(6).toString("hex").toUpperCase();
    const media = req.media;
    const type = media ? kindOf(media.mimetype, media.asDocument) : "chat";
    this.put(
      this.row(req.chat, id, at, {
        from_me: 1,
        ack: 1,
        type,
        body: req.text,
        has_media: media ? 1 : 0,
        mimetype: media?.mimetype ?? null,
        filename: media ? (media.filename ?? null) : null,
        size: media?.data?.length ?? (media?.path ? statSync(media.path).size : null),
        quoted_id: req.quoted?.ref.id ?? null,
        quoted_body: req.quoted?.body ?? null,
        quoted_sender: req.quoted ? (req.quoted.ref.fromMe ? "me" : (req.quoted.ref.participant ?? req.quoted.ref.chat)) : null,
      }),
    );
    this.store.setChat(req.chat, { unread: 0, marked_unread: false });
    this.hub.emit({ type: "chat", id: req.chat, msg: id });
    // the way a real send settles: delivered, then read
    for (const [ack, ms] of [[2, 40], [3, 80]] as const) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        if (this.store.setAck(req.chat, id, ack)) this.hub.emit({ type: "ack", chat: req.chat, id, ack });
      }, ms);
      t.unref();
      this.timers.add(t);
    }
    return { id, at };
  }

  async react(): Promise<void> {}
  async edit(): Promise<void> {}
  async revoke(): Promise<void> {}
  async markRead(): Promise<void> {}
  async markUnread(): Promise<void> {}
  async refresh(): Promise<void> {}

  async members(chat: string): Promise<Member[]> {
    if (chat !== FAKE.group) return [];
    return [
      { id: FAKE.anna, name: this.names.name(FAKE.anna), phone: "4915112345678", admin: true },
      { id: FAKE.ben, name: this.names.name(FAKE.ben), phone: "4915198765432", admin: false },
      { id: FAKE.chris, name: this.names.name(FAKE.chris), phone: "4915100000003", admin: false },
      { id: FAKE_ME.id, name: FAKE_ME.name, phone: "4369912345678", admin: false },
    ];
  }

  async avatarUrl(jid: string): Promise<string | undefined> {
    return jid === FAKE.anna ? `data:image/png;base64,${PNG.toString("base64")}` : undefined;
  }

  async downloadMedia(m: MsgRef): Promise<Uint8Array> {
    const row = this.store.message(m.chat, m.id);
    if (!row?.has_media) throw new Error("no media");
    if (row.type === "image" || row.type === "sticker") return PNG;
    if (row.type === "ptt" || row.type === "audio") return OGG;
    return PDF;
  }

  // ---- fake-only controls

  /** POST /__fake/incoming */
  incoming(b: Record<string, unknown>): { id: string; chat: string } {
    const chat = String(b.chat ?? FAKE.anna);
    const at = Date.now();
    const id = b.id ? String(b.id) : "FAKE" + randomBytes(6).toString("hex").toUpperCase();
    const fromMe = b.fromMe === true;
    const from = b.author ? String(b.author) : isGroup(chat) ? FAKE.anna : chat;
    this.put(this.row(chat, id, at, { from_me: fromMe ? 1 : 0, from, body: String(b.text ?? ""), type: b.type ? String(b.type) : "chat" }));
    if (fromMe) this.store.setChat(chat, { unread: 0, marked_unread: false });
    else this.store.bumpUnread(chat);
    this.hub.emit({ type: "chat", id: chat, msg: id });
    return { id, chat };
  }

  /** POST /__fake/state */
  setState(state: string): void {
    const ok: WaState[] = ["ready", "starting", "needs_link", "disconnected", "down"];
    if (!ok.includes(state as WaState)) throw new HttpError(400, "state: one of " + ok.join(", "));
    this.current = state as WaState;
    this.hub.emit({ type: "state", state: this.current });
  }
}
